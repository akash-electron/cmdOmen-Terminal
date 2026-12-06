import { spawn } from 'node:child_process';
import { mkdtemp, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import electron from 'electron';

const temp = '/private/var/folders/r6/59zpr27x6zl9v5g750hc314m0000gn/T/opencode';
const directory = await mkdtemp(join(temp, 'cmdomen-smoke-'));
await mkdir(join(directory, 'config'), { recursive: true });
const env = { ...process.env, CMDOMEN_SMOKE_DIR: directory, XDG_CONFIG_HOME: join(directory, 'config') };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(electron, [fileURLToPath(new URL('./smoke-runner.mjs', import.meta.url))], { env, stdio: 'inherit' });
const timer = setTimeout(() => { console.error('FAIL: Electron app did not finish the smoke checks within 90 seconds'); child.kill('SIGTERM'); process.exitCode = 1; }, 90000);
const code = await new Promise((resolve) => child.once('exit', resolve));
clearTimeout(timer);
process.exitCode = code || process.exitCode || 0;
console.log(`Smoke artifacts: ${directory}`);
