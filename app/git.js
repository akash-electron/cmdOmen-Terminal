import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec = promisify(execFile);

export function parseGitStatus(output) {
  const result = { branch: '', ahead: 0, behind: 0, changed: 0, repository: true };
  for (const line of output.split('\n')) {
    if (line.startsWith('# branch.head ')) result.branch = line.slice(14, 214);
    else if (line.startsWith('# branch.ab ')) {
      const match = /^# branch\.ab \+(\d+) -(\d+)$/.exec(line);
      if (match) { result.ahead = Number(match[1]); result.behind = Number(match[2]); }
    } else if (/^[12u?] /.test(line)) result.changed++;
  }
  return result;
}

export async function gitStatus(cwd) {
  try {
    const { stdout } = await exec(process.platform === 'win32' ? 'git' : '/usr/bin/git', ['--no-optional-locks', '-C', cwd, 'status', '--porcelain=v2', '--branch', '--untracked-files=normal'], {
      env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' }, timeout: 3000, maxBuffer: 2 * 1024 * 1024, ...(process.platform === 'win32' ? { windowsHide: true } : {}),
    });
    return parseGitStatus(stdout);
  } catch { return { repository: false, branch: '', ahead: 0, behind: 0, changed: 0 }; }
}
