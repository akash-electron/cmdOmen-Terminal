import test from 'node:test';
import assert from 'node:assert/strict';
import { parseOsc, createOscScanner } from '../app/protocol.js';
import { createFlowControl } from '../app/flow.js';
import { text, integer, paneId, webURL, settingsPatch, chatMessages } from '../app/validation.js';
import { serializeSession, paneLeaves, splitPane, removePane } from '../app/session-state.js';
import { shellCommand, shellQuote, shellEnvironment, nodeWrapper, parseFileReference, splitEditor } from '../app/platform.js';
import { parseGitStatus } from '../app/git.js';
import { renderIcon } from '../scripts/icon-png.mjs';
import { inflateSync } from 'node:zlib';

test('app OSC parser validates every protocol payload and UTF-8', () => {
  for (const type of ['prompt', 'paste']) {
    assert.deepEqual(parseOsc(`${type}=on`), { type, value: true });
    assert.deepEqual(parseOsc(`${type}=off`), { type, value: false });
  }
  assert.equal(parseOsc('clear=output').type, 'clear');
  assert.equal(parseOsc('cwd=~/hello').value, '~/hello');
  assert.equal(parseOsc('path=/a b').value, '/a b');
  assert.equal(parseOsc('branch=feature/a').value, 'feature/a');
  assert.deepEqual(parseOsc('ai=done'), { type: 'ai', value: null });
  for (const type of ['cmd', 'ai']) assert.equal(parseOsc(`${type}=${Buffer.from('echo नमस्ते').toString('base64')}`).value, 'echo नमस्ते');
  assert.deepEqual(parseOsc('exit=255|1234'), { type: 'exit', code: 255, duration: 1234 });
  assert.deepEqual(parseOsc('hint=history|2|3|local project').value, { source: 'history', index: 2, total: 3, detail: 'local project' });
  assert.equal(parseOsc('hint=').value, null);
  for (const value of [null, 'prompt=yes', 'path=relative', 'branch=$oops', 'exit=256|1', 'exit=0|9999999999999', 'cmd=@@==', 'cmd=/w==', 'cmd=AA==', 'ai=', 'hint=h|3|2|x', 'hint=h|0|1|x', 'cwd=\x1b[31m', `cwd=${'x'.repeat(121)}`, 'unknown=test', `cmd=${'x'.repeat(33000)}`]) assert.equal(parseOsc(value), null, String(value).slice(0, 80));
});

test('app OSC list payload round-trips a directory listing card', () => {
  const listing = {
    dir: '/Users/akash/project',
    cols: 3,
    rows: 2,
    items: [{ n: 'src', t: 'd' }, { n: 'README.md', t: 'f', s: 1024 }, { n: 'build.sh', t: 'x', s: 12 }, { n: 'link', t: 'l' }],
  };
  const wrap = (value) => `list=${Buffer.from(JSON.stringify(value), 'utf8').toString('base64')}`;
  assert.deepEqual(parseOsc(wrap(listing)), { type: 'list', value: listing });
  assert.deepEqual(parseOsc(wrap({ ...listing, dir: 'C:\\Users\\Akash', items: [] })).value.dir, 'C:\\Users\\Akash');
  assert.deepEqual(parseOsc(wrap({ ...listing, dir: '\\\\server\\share', cols: 1, rows: 200 })).value.rows, 200);
  assert.deepEqual(parseOsc(wrap({ ...listing, dir: '/नमस्ते', items: [{ n: 'नमस्ते.txt', t: 'f', s: 0 }] })).value.items[0].n, 'नमस्ते.txt');

  const bad = [
    { ...listing, items: [{ n: 'a', t: 'q' }] },
    { ...listing, items: [{ n: 'a/b', t: 'f' }] },
    { ...listing, items: [{ n: '', t: 'f' }] },
    { ...listing, items: [{ n: 'x'.repeat(256), t: 'f' }] },
    { ...listing, items: [{ n: 'a', t: 'f', s: -1 }] },
    { ...listing, items: [{ n: 'a', t: 'f', s: 1.5 }] },
    { ...listing, items: 'nope' },
    { ...listing, items: Array.from({ length: 401 }, (_, i) => ({ n: `f${i}`, t: 'f' })) },
    { ...listing, rows: 0 },
    { ...listing, rows: 201 },
    { ...listing, cols: 0 },
    { ...listing, cols: 41 },
    { ...listing, cols: '3' },
    { ...listing, dir: 'relative/dir' },
    { ...listing, dir: '' },
    { ...listing, dir: `/${'x'.repeat(4096)}` },
    { ...listing, dir: '/tmp/\x07bell' },
    null,
  ];
  for (const value of bad) assert.equal(parseOsc(wrap(value)), null, JSON.stringify(value).slice(0, 80));
  assert.equal(parseOsc(`list=${Buffer.from('{oops', 'utf8').toString('base64')}`), null);
  assert.equal(parseOsc('list=not base64!'), null);
  assert.equal(parseOsc('list='), null);
  assert.equal(parseOsc(`list=${'A'.repeat(32004)}`), null);
  assert.equal(parseOsc(`list=${'A'.repeat(32000)}`), null);
});

test('app OSC scanner survives every split, BEL, unrelated output and oversized data', () => {
  const sequence = 'hi\x1b]6977;prompt=on\x1b\\more\x1b]6977;exit=0|5\x07';
  for (let i = 0; i <= sequence.length; i++) {
    const result = [];
    const scan = createOscScanner((value) => result.push(value));
    scan(sequence.slice(0, i)); scan(sequence.slice(i));
    assert.deepEqual(result, [{ type: 'prompt', value: true }, { type: 'exit', code: 0, duration: 5 }]);
  }
  const result = [];
  const scan = createOscScanner((value) => result.push(value));
  scan(`\x1b]6977;${'x'.repeat(1000000)}`); scan('plain text'); scan('\x1b]6977;prompt=on\x1b\\');
  assert.equal(result.length, 1);
});

test('app PTY credit pauses above 512 KiB and resumes below 128 KiB only on real acks', () => {
  const calls = [];
  const flow = createFlowControl(() => calls.push('pause'), () => calls.push('resume'));
  const a = flow.issue(400000), b = flow.issue(200000), c = flow.issue(20000);
  assert.equal(flow.paused, true);
  assert.equal(flow.acknowledge(100), false);
  flow.acknowledge(a);
  assert.equal(flow.paused, true);
  flow.acknowledge(b);
  assert.equal(flow.paused, false);
  assert.equal(flow.acknowledge(b), false);
  flow.acknowledge(c);
  assert.equal(flow.bytes, 0);
  assert.deepEqual(calls, ['pause', 'resume']);
});

test('app IPC boundaries reject wrong owners, controls, unsafe URLs and settings keys', () => {
  assert.equal(text('hi', 'text'), 'hi');
  assert.equal(text('a\nb', 'text', 20, { multiline: true }), 'a\nb');
  for (const value of ['\x1b[31m', '\0', '', 1, 'x'.repeat(5000)]) assert.throws(() => text(value, 'text'));
  assert.equal(integer(2, 'size', 1, 10), 2);
  for (const value of [NaN, 1.5, 0, '2']) assert.throws(() => integer(value, 'size', 1, 10));
  const target = { owner: 1 };
  assert.equal(paneId('pane', new Map([['pane', target]]), 1), target);
  assert.throws(() => paneId('pane', new Map([['pane', target]]), 2));
  assert.equal(webURL('https://example.com'), 'https://example.com/');
  for (const value of ['file:///etc/passwd', 'javascript:alert(1)', 'https://user:secret@example.com']) assert.throws(() => webURL(value));
  const patch = { appearance: { fontSize: 14, ligatures: true, theme: 'paper' }, ai: { backend: 'openai', baseURL: 'https://example.com/v1' } };
  assert.deepEqual(settingsPatch(patch), patch);
  for (const value of [null, [], { __proto__: { x: 1 }, bad: {} }, { ai: { apiKey: 'secret' } }, { appearance: { fontSize: 1000 } }, { appearance: { fontSize: 12.5 } }, { terminal: { copyOnSelect: 'yes' } }, { ai: { baseURL: 'file:///a' } }, JSON.parse('{"__proto__":{}}')]) assert.throws(() => settingsPatch(value));
  assert.deepEqual(chatMessages([{ role: 'user', content: 'hello' }]), [{ role: 'user', content: 'hello' }]);
  for (const value of [[], [{ role: 'system', content: 'oops' }], [{ role: 'user', content: '\x1b' }]]) assert.throws(() => chatMessages(value));
});

test('app session serialization saves layout and cwd without command output or process state', () => {
  const a = { type: 'pane', id: 'one', cwd: '/tmp', pid: 99, output: 'secret' };
  const b = { type: 'pane', id: 'two', cwd: '/Users/test' };
  const layout = splitPane(a, 'one', b, 'horizontal');
  assert.equal(paneLeaves(layout).length, 2);
  assert.deepEqual(removePane(layout, 'two'), a);
  assert.equal(removePane(a, 'one'), null);
  const saved = serializeSession({ tabs: [{ id: 'tab', title: 'hello\0world', layout }], active: 'tab' });
  assert.equal(saved.tabs[0].title, 'helloworld');
  assert.equal(saved.tabs[0].layout.first.pid, undefined);
  assert.deepEqual(serializeSession(saved), saved);
  assert.equal(serializeSession({ tabs: [{ id: 'a', layout: { type: 'pane', id: 'x', cwd: 'relative' } }] }).tabs.length, 0);
  const duplicate = { ...layout, second: a, ratio: 100 };
  assert.equal(paneLeaves(serializeSession({ tabs: [{ id: 'a', layout: duplicate }] }).tabs[0].layout).length, 1);
  assert.deepEqual(serializeSession(null), { version: 1, tabs: [], active: null });
});

test('app shell environment preserves ZDOTDIR provenance and scopes Electron node mode to wrapper', () => {
  const options = { shellDir: '/shell', cli: '/bin/cmdomen.js', wrapper: '/wrapper', version: '1' };
  const env = shellEnvironment({ PATH: '/usr/bin', ZDOTDIR: '', ELECTRON_RUN_AS_NODE: '1', TERM_PROGRAM: 'Apple_Terminal' }, options);
  assert.equal(env.CMDOMEN_BOOT_HAS_ZDOTDIR, '1');
  assert.equal(env.CMDOMEN_BOOT_ZDOTDIR, '');
  assert.equal(env.ELECTRON_RUN_AS_NODE, undefined);
  assert.equal(env.SHELL_SESSIONS_DISABLE, '1');
  assert.equal(env.ZDOTDIR, '/shell');
  assert.equal(shellEnvironment({}, options).CMDOMEN_BOOT_HAS_ZDOTDIR, '0');
  assert.equal(shellEnvironment({}, options).LANG, 'en_US.UTF-8');
  assert.equal(shellQuote("a'b"), "'a'\\''b'");
  assert.equal(nodeWrapper('/path with spaces/Electron'), '#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec \'/path with spaces/Electron\' "$@"\n');
});

test('Windows shell launch, environment, wrapper and quoting stay PowerShell-safe', () => {
  assert.deepEqual(shellCommand({ platform: 'darwin', shellDir: '/shell' }), ['/bin/zsh', ['-l', '-i']]);
  assert.deepEqual(shellCommand({ platform: 'win32', shellDir: "C:\\cmdomen\\shell", pwsh: true }), ['pwsh.exe', ['-NoLogo', '-NoExit', '-ExecutionPolicy', 'Bypass', '-Command', ". 'C:\\cmdomen\\shell\\integration.ps1'"]]);
  assert.equal(shellCommand({ platform: 'win32', shellDir: "C:\\a'b" })[1].at(-1), ". 'C:\\a''b\\integration.ps1'");
  assert.equal(shellQuote("a'b", 'win32'), "'a''b'");
  assert.equal(nodeWrapper('C:\\Program Files\\Electron.exe', 'win32'), '@echo off\r\nset ELECTRON_RUN_AS_NODE=1\r\n"C:\\Program Files\\Electron.exe" %*\r\n');
  const env = shellEnvironment({ ZDOTDIR: 'ignored', CMDOMEN_BOOT_TUI: 'bad' }, { platform: 'win32', shellDir: 'C:\\shell', cli: 'C:\\cli', wrapper: 'C:\\node.cmd', version: '1' });
  assert.equal(env.CMDOMEN_SESSION, '1'); assert.equal(env.CMDOMEN_CLI, 'C:\\cli'); assert.equal(env.CMDOMEN_NODE, 'C:\\node.cmd');
  assert.equal(env.ZDOTDIR, undefined); assert.equal(env.CMDOMEN_BOOT_TUI, undefined); assert.equal(env.CMDOMEN_BOOT_ZDOTDIR, undefined);
});

test('Windows absolute paths are accepted by session and OSC validation', () => {
  const saved = serializeSession({ tabs: [{ id: 'win', layout: { type: 'pane', id: 'pane', cwd: 'C:\\Users\\Akash\\project' } }] });
  assert.equal(saved.tabs[0].layout.cwd, 'C:\\Users\\Akash\\project');
  assert.equal(serializeSession({ tabs: [{ id: 'unc', layout: { type: 'pane', id: 'pane', cwd: '\\\\server\\share\\project' } }] }).tabs.length, 1);
  assert.equal(parseOsc('path=C:\\Users\\Akash\\project').value, 'C:\\Users\\Akash\\project');
  assert.equal(parseOsc('path=\\\\server\\share\\project').value, '\\\\server\\share\\project');
  assert.equal(parseOsc(`path=${'C'.repeat(4097)}`), null);
});

test('app file references and editor arguments are parsed without evaluating shell syntax', () => {
  assert.deepEqual(parseFileReference('src/app.js:42:7'), { path: 'src/app.js', line: 42, column: 7 });
  assert.deepEqual(parseFileReference('/a b.js'), { path: '/a b.js', line: 1, column: 1 });
  for (const value of ['-bad', 'https://example.com', '\0', '']) assert.equal(parseFileReference(value), null);
  assert.deepEqual(splitEditor('"/path with spaces/code" --wait'), ['/path with spaces/code', '--wait']);
  assert.deepEqual(splitEditor('code $(touch /tmp/nope)'), ['code', '$(touch', '/tmp/nope)']);
  assert.equal(splitEditor(''), null);
});

test('app Git parser counts porcelain v2 changes and ahead/behind', () => {
  assert.deepEqual(parseGitStatus('# branch.head main\n# branch.ab +2 -3\n1 .M file\n2 R. rename\nu conflict\n? new'), { repository: true, branch: 'main', ahead: 2, behind: 3, changed: 4 });
});

test('app icon renders a deterministic RGBA PNG with transparent rounded corners and teal glyph', () => {
  const png = renderIcon(32);
  assert.deepEqual(png.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  assert.equal(png.readUInt32BE(16), 32); assert.equal(png.readUInt32BE(20), 32);
  const length = png.readUInt32BE(33);
  const pixels = inflateSync(png.subarray(41, 41 + length));
  assert.equal(pixels[4], 0);
  const center = 16 * 129 + 1 + 16 * 4;
  assert.equal(pixels[center + 3], 255); assert.ok(pixels[center + 1] > pixels[center]);
  assert.deepEqual(renderIcon(32), png);
});
