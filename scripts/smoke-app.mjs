import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import electron from 'electron';
import { setTimeout as delay } from 'node:timers/promises';

const temp = '/private/var/folders/r6/59zpr27x6zl9v5g750hc314m0000gn/T/opencode';
const directory = await mkdtemp(join(temp, 'cmdomen-smoke-'));
await mkdir(join(directory, 'config'), { recursive: true });
// A local SSE fixture verifies the real main-process AI bridge without sending
// commands or private project context to a provider during unattended checks.
const server = createServer(async (request, response) => {
  let body = ''; for await (const chunk of request) body += chunk;
  if (request.method === 'GET' && request.url.endsWith('/models')) {
    response.writeHead(200, { 'Content-Type': 'application/json' });
    return response.end(JSON.stringify({ data: [{ id: 'local-fixture' }, { id: 'fixture/second' }] }));
  }
  const input = JSON.parse(body || '{}');
  if (JSON.stringify(input).includes('smoke-slow')) await delay(2500);
  const system = input.messages?.find((message) => message.role === 'system')?.content || '';
  const text = system.includes('Return ONLY JSON')
    ? JSON.stringify({ steps: [{ command: 'echo plan-ok', explanation: 'Print a harmless check' }, { command: 'sudo echo never-run', explanation: 'Verify destructive-command review' }] })
    : 'Try this command:\n```sh\necho assistant-ok\n```\n<img src=x onerror=alert(1)> stays plain text.';
  response.writeHead(200, { 'Content-Type': 'text/event-stream' });
  for (const part of text.match(/.{1,24}/gs)) { response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: part } }] })}\n\n`); await delay(15); }
  response.end('data: [DONE]\n\n');
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
await mkdir(join(directory, 'config/cmdomen'), { recursive: true });
await writeFile(join(directory, 'config/cmdomen/config.json'), JSON.stringify({ ai: { backend: 'openai', baseURL: `http://127.0.0.1:${server.address().port}/v1`, model: 'local-fixture' } }));
const env = { ...process.env, CMDOMEN_SMOKE_DIR: directory, XDG_CONFIG_HOME: join(directory, 'config'), CMDOMEN_AI_KEY: 'cmdomen-smoke-fixture' };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(electron, [fileURLToPath(new URL('./smoke-runner.mjs', import.meta.url))], { env, stdio: 'inherit' });
const timer = setTimeout(() => { console.error('FAIL: Electron app did not finish the smoke checks within 120 seconds'); child.kill('SIGTERM'); process.exitCode = 1; }, 120000);
const code = await new Promise((resolve) => child.once('exit', resolve));
clearTimeout(timer);
server.close();
process.exitCode = code || process.exitCode || 0;
console.log(`Smoke artifacts: ${directory}`);
