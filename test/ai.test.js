import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { createServer } from 'node:http';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const root = mkdtempSync(join(tmpdir(), 'cmdomen-ai-'));
process.env.XDG_CONFIG_HOME = root;
process.env.CMDOMEN_AI_KEY = 'fixture-secret';
const { saveConfig } = await import('../lib/config.js');
const { complete, stream, explainError, suggestCommand, listModels, testConnection, parseCommand, getApiKey, setApiKey, cliEventText, sseText, claudeEventText, codexEventText, cliCommand, CLI_BACKENDS, AI_BACKENDS, AUTO_ORDER, effectiveAI, parseWindowsShim, windowsLaunch } = await import('../lib/ai.js');
after(() => rmSync(root, { recursive: true, force: true }));

test('command parsing strips fences, falls back to the first line and rejects multiline/control commands', () => {
  assert.deepEqual(parseCommand('```json\n{"command":"ls -lh","explanation":"List sizes"}\n```'), { command: 'ls -lh', explanation: 'List sizes' });
  assert.equal(parseCommand('```sh\nls -lh\necho ignored\n```').command, 'ls -lh');
  for (const answer of ['', 'null', '{"command":"a\\nb"}', '{"command":"\\u001b]52"}', '{}']) assert.throws(() => parseCommand(answer), /one shell command/);
  assert.equal(cliEventText({ type: 'text', part: { text: 'hello' } }), 'hello');
  assert.equal(cliEventText({ type: 'step_start' }), '');
  assert.equal(sseText({ type: 'response.output_text.delta', delta: 'a' }, 'responses'), 'a');
  assert.equal(sseText({ choices: [{ delta: { content: 'b' } }] }, 'chat'), 'b');
});

test('CLI presets parse Claude Code and Codex events and replace stale default commands', () => {
  const state = {};
  assert.equal(claudeEventText({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'O' } } }, state), 'O');
  assert.equal(claudeEventText({ type: 'assistant', message: { content: [{ type: 'text', text: 'OK' }] } }, state), '');
  assert.equal(claudeEventText({ type: 'result', result: 'OK' }, state), '');
  assert.equal(claudeEventText({ type: 'result', result: 'OK' }, {}), 'OK');
  assert.equal(codexEventText({ type: 'item.completed', item: { type: 'agent_message', text: 'hi' } }), 'hi');
  assert.equal(codexEventText({ type: 'error', message: 'Reconnecting' }), '');
  assert.equal(cliCommand({ backend: 'claude-code', cliCommand: 'opencode-agentrouter' }), 'claude');
  assert.equal(cliCommand({ backend: 'claude-code', cliCommand: '/opt/claude' }), '/opt/claude');
  assert.deepEqual(CLI_BACKENDS['claude-code'].args('haiku', 'p').slice(-4), ['--model', 'haiku', '--', 'p']);
  assert.equal(CLI_BACKENDS.codex.args('', 'p').includes('read-only'), true);
  assert.ok(CLI_BACKENDS['claude-code'].models.includes('opus'));
});

test('Windows npm cmd shims resolve to the bundled Node interpreter without shell parsing', () => {
  const shim = `@SETLOCAL\nIF EXIST "%~dp0\\node.exe" (\n  "%~dp0\\node.exe" "%~dp0\\node_modules\\fixture\\bin\\cli.js" %*\n) ELSE (\n  SET "_prog=node"\n  "%_prog%" "%~dp0\\node_modules\\fixture\\bin\\cli.js" %*\n)`;
  const parsed = parseWindowsShim(shim, 'C:\\Users\\Akash\\AppData\\Roaming\\npm\\fixture.cmd');
  assert.deepEqual(parsed, { interpreter: 'node', target: 'C:\\Users\\Akash\\AppData\\Roaming\\npm\\node_modules\\fixture\\bin\\cli.js' });
  const launch = windowsLaunch('C:\\Users\\Akash\\AppData\\Roaming\\npm\\fixture.cmd', ['--prompt', 'line\nwith text'], { text: shim, env: { PATH: 'x' }, platform: 'win32' });
  assert.equal(launch.file, process.execPath); assert.deepEqual(launch.args, [parsed.target, '--prompt', 'line\nwith text']); assert.equal(launch.env.ELECTRON_RUN_AS_NODE, '1');
  assert.throws(() => windowsLaunch('C:\\fixture.cmd', [], { text: '@echo off', env: {}, platform: 'win32' }), /not supported/);
});

test('auto backend resolves to an installed CLI or the configured API, and explicit backends pass through', async () => {
  assert.equal(AI_BACKENDS[0], 'auto');
  assert.ok(AUTO_ORDER.every((id) => Object.hasOwn(CLI_BACKENDS, id)));
  const explicit = { backend: 'claude-code', cliCommand: 'claude' };
  assert.equal(await effectiveAI(explicit), explicit);
  try {
    const resolved = await effectiveAI({ backend: 'auto', cliCommand: 'stale', baseURL: 'http://127.0.0.1:9/v1' });
    assert.ok(AUTO_ORDER.includes(resolved.backend) ? resolved.cliCommand === '' : resolved.backend === 'openai');
  } catch (error) { assert.match(error.message, /No AI CLI found/); }
  const cancelled = AbortSignal.abort();
  await assert.rejects(effectiveAI({ backend: 'auto' }, cancelled));
});

test('OpenAI chat and responses SSE stream across split reads, with headers, models and bounded error context', async (t) => {
  const calls = [];
  const server = createServer(async (req, res) => {
    let input = '';
    for await (const chunk of req) input += chunk;
    calls.push({ path: req.url, headers: req.headers, body: input ? JSON.parse(input) : null });
    if (req.url.endsWith('/models')) { res.end(JSON.stringify({ data: [{ id: 'fixture' }] })); return; }
    res.setHeader('Content-Type', 'text/event-stream');
    const responses = req.url.endsWith('/responses');
    const chunks = ['Hello ', '世界'];
    for (const text of chunks) {
      const event = responses ? { type: 'response.output_text.delta', delta: text } : { choices: [{ delta: { content: text } }] };
      const data = Buffer.from(`data: ${JSON.stringify(event)}\r\n\r\n`);
      res.write(data.subarray(0, data.length - 1));
      await new Promise((resolve) => setImmediate(resolve));
      res.write(data.subarray(-1));
    }
    res.end('data: [DONE]\n\n');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const baseURL = `http://127.0.0.1:${server.address().port}/v1`;
  for (const api of ['chat', 'responses']) {
    saveConfig({ ai: { backend: 'openai', baseURL, model: 'fixture', api, headers: { 'X-Project': 'fixture' } } });
    const chunks = [];
    for await (const text of stream({ system: 'Be helpful', messages: [{ role: 'user', content: 'hello' }] })) chunks.push(text);
    assert.equal(chunks.join(''), 'Hello 世界');
    assert.equal(calls.at(-1).headers.authorization, 'Bearer fixture-secret');
    assert.equal(calls.at(-1).headers['x-project'], 'fixture');
    assert.equal(calls.at(-1).body.stream, true);
    assert.deepEqual(await listModels(), ['fixture']);
  }
  let explanation = '';
  for await (const text of explainError({ command: 'false', exitCode: 1, cwd: root, output: 'x'.repeat(9000) })) explanation += text;
  assert.equal(explanation, 'Hello 世界');
  const context = JSON.parse(calls.at(-1).body.input[0].content);
  assert.equal(context.output.length, 6000);
  assert.equal(await getApiKey(), 'fixture-secret');
  assert.equal((await testConnection()).ok, true);
});

test('HTTP errors redact provider bodies and timeouts/aborts are readable', async (t) => {
  const server = createServer((req, res) => {
    if (req.url.includes('slow')) return;
    res.writeHead(401).end('fixture-secret echoed by provider');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const baseURL = `http://127.0.0.1:${server.address().port}`;
  saveConfig({ ai: { backend: 'openai', baseURL, model: 'fixture', timeoutMs: 1000 } });
  await assert.rejects(complete({ messages: [] }), (error) => /HTTP 401.*invalid key/.test(error.message) && !error.message.includes('fixture-secret'));
  saveConfig({ ai: { baseURL: `${baseURL}/slow`, timeoutMs: 30 } });
  await assert.rejects(complete({ messages: [] }), /timed out/);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(complete({ messages: [], signal: controller.signal }), /cancelled/);
});

test('CLI backend resolves a fake executable on login PATH, uses argv and JSON events, and cancels children', async () => {
  const tools = join(root, 'bin');
  mkdirSync(tools);
  const fake = join(tools, 'opencode-agentrouter-fixture');
  const argvFile = join(root, 'argv.json');
  const pidFile = join(root, 'cli-pid');
  writeFileSync(fake, `#!${process.execPath}\nimport fs from 'node:fs';
    fs.writeFileSync(process.env.CMDOMEN_TEST_ARGV, JSON.stringify(process.argv.slice(2)));
    fs.writeFileSync(process.env.CMDOMEN_TEST_PID, String(process.pid));
    if (process.argv.includes('models')) console.log('fixture/model');
    else if (process.env.CMDOMEN_TEST_SLOW === '1') setInterval(() => {}, 1000);
    else console.log(JSON.stringify({type:'text',part:{text:JSON.stringify({command:'ls -lh',explanation:'List sizes'})}}));\n`);
  chmodSync(fake, 0o700);
  process.env.PATH = `${tools}:${process.env.PATH}`;
  process.env.CMDOMEN_TEST_ARGV = argvFile;
  process.env.CMDOMEN_TEST_PID = pidFile;
  saveConfig({ ai: { backend: 'opencode-agentrouter', cliCommand: 'opencode-agentrouter-fixture', cliArgs: ['--log-level', 'error'], cliModel: 'fixture/model', timeoutMs: 5000 } });
  const suggestion = await suggestCommand({ request: 'list files; $(touch SHOULD_NOT_RUN)', cwd: root });
  assert.equal(suggestion.command, 'ls -lh');
  const args = JSON.parse(readFileSync(argvFile, 'utf8'));
  assert.deepEqual(args.slice(0, 7), ['--log-level', 'error', 'run', '--format', 'json', '--model', 'fixture/model']);
  assert.match(args.at(-1), /\$\(touch SHOULD_NOT_RUN\)/);
  assert.deepEqual(await listModels(), ['fixture/model']);
  assert.ok((await listModels(undefined, 'claude-code')).includes('sonnet'));
  await assert.rejects(listModels(undefined, 'nope'), /Unknown AI backend/);
  process.env.CMDOMEN_TEST_SLOW = '1';
  unlinkSync(pidFile);
  const controller = new AbortController();
  const pending = complete({ messages: [], signal: controller.signal });
  const cancelled = assert.rejects(pending, /cancelled/);
  for (let i = 0; i < 200 && !existsSync(pidFile); i++) await delay(10);
  assert.ok(existsSync(pidFile), 'fake CLI started before cancellation');
  const pid = Number(readFileSync(pidFile, 'utf8'));
  controller.abort();
  await cancelled;
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  saveConfig({ ai: { timeoutMs: 100 } });
  await assert.rejects(complete({ messages: [] }), /timed out/);
  delete process.env.CMDOMEN_TEST_SLOW;
  saveConfig({ ai: { cliCommand: 'cmdomen-nonexistent-ai-fixture', timeoutMs: 5000 } });
  await assert.rejects(complete({ messages: [] }), /not found in PATH/);
});

test('Keychain writes send escaped keys only over stdin, never through process arguments', { skip: process.platform !== 'darwin' }, async () => {
  const tools = join(root, 'keychain-bin');
  mkdirSync(tools);
  const fake = join(tools, 'security');
  const argsFile = join(root, 'security-args');
  const inputFile = join(root, 'security-input');
  writeFileSync(fake, `#!${process.execPath}\nimport fs from 'node:fs';
    fs.writeFileSync(process.env.CMDOMEN_TEST_SECURITY_ARGS, JSON.stringify(process.argv.slice(2)));
    let data=''; for await (const chunk of process.stdin) data+=chunk;
    fs.writeFileSync(process.env.CMDOMEN_TEST_SECURITY_INPUT,data);\n`);
  chmodSync(fake, 0o700);
  process.env.PATH = `${tools}:${process.env.PATH}`;
  process.env.CMDOMEN_TEST_SECURITY_ARGS = argsFile;
  process.env.CMDOMEN_TEST_SECURITY_INPUT = inputFile;
  await setApiKey('fixture"key\\value');
  assert.deepEqual(JSON.parse(readFileSync(argsFile, 'utf8')), ['-i']);
  assert.equal(readFileSync(inputFile, 'utf8'), 'add-generic-password -U -s cmdOmen -a ai-api-key -w "fixture\\"key\\\\value"\n');
  await assert.rejects(setApiKey('bad\nkey'), /one line/);
});
