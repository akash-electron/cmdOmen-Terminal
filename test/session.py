"""Integration checks against a real terminal and an isolated zsh profile."""

import errno
import fcntl
import os
from pathlib import Path
import pty
import pwd
import re
import select
import signal
import shutil
import struct
import json
import subprocess
import sys
import tempfile
import termios
import time


BIN = Path(sys.argv[1]).resolve() if len(sys.argv) == 2 else Path(__file__).resolve().parents[1] / "bin" / "cmdomen.js"
PROMPT = rb"\x1b\[\?2004h"
RIGHT = b"\x1b[C"
NEXT = b"\x1b/"
GHOST = rb"\x1b\[0;38;5;[0-9]+;48;5;[0-9]+m"
STYLE = rb"\x1b\[[0-9;]+m"
SIDEBAR = rb"(?:(?:[^\x1b\r\n]|" + STYLE + rb"){0,96}?\xe2\x94\x82)?"
CLEAR_ROW = rb"\x1b\[2K" + SIDEBAR + rb"(?: |" + STYLE + rb")*"
RIGHT_SIDEBAR = rb"\xe2\x94\x82(?:" + STYLE + rb")*  "


class Terminal:
    def __init__(self, home, cwd, *args, dotdir=None, apple_terminal=False, extra_env=None):
        self.plain = "--plain" in args
        env = {**os.environ, "HOME": str(home), "TERM": "xterm-256color"}
        for key in ("CMDOMEN_SESSION", "CMDOMEN_NATIVE_PROMPT", "CMDOMEN_SUGGEST_STYLE", "COLORTERM", "NO_COLOR", "TERM_PROGRAM", "ZDOTDIR"):
            env.pop(key, None)
        if dotdir is not None:
            env["ZDOTDIR"] = str(dotdir)
        if apple_terminal:
            env["TERM_PROGRAM"] = "Apple_Terminal"
            env["TERM_SESSION_ID"] = "cmdomen-fixture"
            env["COLORTERM"] = "truecolor"
        if extra_env is not None:
            env.update(extra_env)
        self.pid, self.fd = pty.fork()
        if self.pid == 0:
            os.chdir(cwd)
            os.execvpe("node", ["node", str(BIN), *args], env)
        self.resize(32, 180)
        self.pending = b""
        self.exited = False

    def __enter__(self):
        return self

    def __exit__(self, *_):
        if self.fd is not None:
            os.close(self.fd)
        if not self.exited:
            try:
                os.kill(self.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            os.waitpid(self.pid, 0)

    def send(self, data):
        # A shell that echoes too much or stops consuming input must fail the
        # test, rather than blocking the harness forever in os.write().
        deadline = time.monotonic() + 5
        os.set_blocking(self.fd, False)
        try:
            while data:
                remaining = deadline - time.monotonic()
                assert remaining > 0, f"PTY input stalled; received {self.pending[-1500:]!r}"
                readable, writable, _ = select.select([self.fd], [self.fd], [], remaining)
                if readable:
                    self.read(0)
                if writable:
                    try:
                        data = data[os.write(self.fd, data):]
                    except BlockingIOError:
                        pass
        finally:
            os.set_blocking(self.fd, True)

    def resize(self, rows, cols):
        fcntl.ioctl(self.fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))

    def read(self, seconds):
        if not select.select([self.fd], [], [], max(0, seconds))[0]:
            return False
        try:
            chunk = os.read(self.fd, 65536)
        except OSError as err:
            if err.errno != errno.EIO:
                raise
            return False
        self.pending += chunk
        return bool(chunk)

    def expect(self, pattern, timeout=4):
        deadline = time.monotonic() + timeout
        while True:
            match = re.search(pattern, self.pending)
            if match:
                before = self.pending[:match.start()]
                self.pending = self.pending[match.end():]
                return before
            remaining = deadline - time.monotonic()
            if remaining <= 0 or not self.read(remaining):
                raise AssertionError(f"Expected {pattern!r}; received {self.pending[-1500:]!r}")

    def expect_frame_updates(self, *patterns, timeout=4):
        # An OSC hint and the shell's glyphs can land in separate frames.
        deadline = time.monotonic() + timeout
        while patterns:
            matches = [re.search(pattern, self.pending) for pattern in patterns]
            if all(matches):
                end = max(match.end() for match in matches)
                matched, self.pending = self.pending[:end], self.pending[end:]
                return matched
            remaining = deadline - time.monotonic()
            if remaining <= 0 or not self.read(remaining):
                missing = [pattern for pattern, match in zip(patterns, matches) if not match]
                raise AssertionError(f"Missing frame updates {missing!r}; received {self.pending[-1500:]!r}")

    def command(self, command, result=None):
        self.send(command + b"\r")
        if result is not None:
            self.expect(rb"\r\n" + re.escape(result) + rb"\r\n")
        return self.expect(PROMPT)

    def exit(self, code=0):
        self.send(f"exit {code}\r".encode())
        deadline = time.monotonic() + 4
        while time.monotonic() < deadline and self.read(deadline - time.monotonic()):
            pass
        assert self.wait_for_exit() == code

    def wait_for_exit(self):
        deadline = time.monotonic() + 2
        while time.monotonic() < deadline:
            pid, status = os.waitpid(self.pid, os.WNOHANG)
            if pid:
                self.exited = True
                return os.waitstatus_to_exitcode(status)
            time.sleep(0.02)
        raise AssertionError("CmdOmen did not exit")

    def disconnect(self):
        os.close(self.fd)
        self.fd = None
        return self.wait_for_exit()


def private_session(home, here, history):
    before = history.read_bytes()
    with Terminal(home, here, "--plain", "--private") as shell:
        shell.expect_frame_updates(PROMPT, rb"Disk [0-9.]+ [GM]iB free", rb"CPU [0-9]+%")
        shell.command(b"echo persisted-" + RIGHT, b"persisted-")

        shell.command(b"echo omen-command", b"omen-command")
        shell.send(b"echo om")
        shell.expect(rb"\x1b\[90mcho omen-command")
        shell.send(b"\x07\r")  # Ctrl+G dismisses rather than accepting.
        shell.expect(rb"\r\nom\r\n")
        shell.expect(PROMPT)

        shell.send(b"echo ome")
        shell.expect(rb"\x1b\[90mcho om")
        shell.send(RIGHT)
        # The suggestion itself is never executed by the acceptance key.
        while shell.read(0.12):
            pass
        assert b"\r\nomen-command\r\n" not in shell.pending
        shell.send(b"\r")
        shell.expect(rb"\r\nomen-command\r\n")
        shell.expect(PROMPT)

        assert b"CPU " not in shell.command(b"omen-stats off")
        shell.command(b"omen-stats", b"Live stats are off. Use omen-stats on or off.")
        shell.send(b"omen-stats on\r")
        shell.expect_frame_updates(PROMPT, rb"Disk [0-9.]+ [GM]iB free")

        shell.send(b"/bin/sh -c 'echo interrupt-ready; exec sleep 10'\r")
        shell.expect(rb"\r\ninterrupt-ready\r\n")
        shell.send(b"\x03")
        shell.expect(PROMPT)
        shell.exit(7)
    assert history.read_bytes() == before
    print("ok: live metrics, suggestion keys, interrupt, exit code, and private history")


def private_package_history(home, cwd):
    for mode in ((), ("--plain",)):
        with Terminal(home, cwd, "--private", "--no-stats", *mode, apple_terminal=True) as shell:
            shell.expect(PROMPT)
            shell.send(b"echo private-package-check\r")
            shell.expect(rb"private-package-check")
            shell.exit()
        package_shell = BIN.parent.parent / "shell"
        assert not (package_shell / ".zsh_history").exists()
        assert not (package_shell / ".zsh_sessions").exists()
    print("ok: private shells never write history or Apple Terminal sessions into the package")


def regular_session(home, first, dotdir):
    with Terminal(home, first, "--plain", "--no-stats", dotdir=dotdir, apple_terminal=True) as shell:
        shell.expect(rb"fixture % ")
        output = shell.expect(PROMPT)
        assert b"fixture-right" in output and b"CPU " not in output, output

        shell.send(b"echo persisted-")
        shell.expect(rb"\x1b\[90mcho persisted-needle")
        shell.send(RIGHT + b"\r")
        shell.expect(rb"\r\npersisted-needle\r\n")
        shell.expect(PROMPT)

        shell.command(b"echo pick-from-a", b"pick-from-a")
        shell.command(b"cd ../second")
        shell.command(b"echo pick-from-b", b"pick-from-b")
        shell.command(b"cd ../first")
        shell.send(b"echo pick-" + RIGHT + b"\r")
        shell.expect(rb"\r\npick-from-a\r\n")
        shell.expect(PROMPT)
        shell.exit()
    assert not (home / "own profile" / ".zsh_sessions").exists()
    print("ok: custom ZDOTDIR, saved history with 10,000 entries, and Git project ranking")


def workspace_session(home, cwd):
    with Terminal(home, cwd, "--private", apple_terminal=True) as shell:
        shell.expect(rb"\x1b\[\?1049h")
        shell.expect(rb"CmdOmen")
        username = re.sub(r"[^a-zA-Z0-9_.-]", "_", pwd.getpwuid(os.geteuid()).pw_name)[:24]
        shell.expect(re.escape(f"@{username}".encode()))
        shell.expect_frame_updates(RIGHT_SIDEBAR + rb"Git & Stats", RIGHT_SIDEBAR + rb"Git work",
                                   RIGHT_SIDEBAR + rb"Disk [0-9.]+ [GM]iB free", rb"Ready for input")
        shell.send(b"stty size\r")
        shell.expect(CLEAR_ROW + rb"28 122")

        shell.send(b"echo workspace-done\r")
        shell.expect(CLEAR_ROW + rb"workspace-done")
        shell.send(b"echo workspace-")
        shell.expect_frame_updates(rb"workspace-" + GHOST + rb"done", rb"Project history")
        shell.send(RIGHT + b"\r")
        shell.expect(CLEAR_ROW + rb"workspace-done")

        for prefix, tail, description in (
            (b"git stat", b"us", b"Show working tree changes"),
            (b"gh pr li", b"st", b"List pull requests"),
            (b"ls -l", b"a", b"List files and hidden entries"),
            (b"journalctl -n ", b"50", b"Read the last 50 system log"),
        ):
            shell.send(prefix)
            shell.expect_frame_updates(re.escape(prefix) + GHOST + re.escape(tail), re.escape(description))
            shell.send(b"\x15")  # Clear without executing a catalog command.
            shell.expect(rb"Try cd, git, or gh")

        shell.send(b"cd ")
        shell.expect_frame_updates(rb"cd " + GHOST + rb"alpha", rb"Folder 1/3")
        shell.send(NEXT)
        shell.expect_frame_updates(rb"cd " + GHOST + re.escape(b"release\\ notes\\;2026"), rb"Folder 2/3")
        shell.send(NEXT)
        shell.expect_frame_updates(rb"cd " + GHOST + rb"\.\.", rb"Go up one directory")
        shell.send(b".")
        shell.expect(rb"cd \." + GHOST + rb"\.")
        shell.send(b"\x15cd alpha/ne")
        shell.expect(rb"cd alpha/ne" + GHOST + rb"sted")
        shell.send(b"\x15cd ./READ")
        shell.expect(rb"cd \./READ +\x1b\[[0-9;]+m")  # A file is not a cd candidate.
        shell.send(b"\x15cd ~/de")
        shell.expect(rb"cd ~/de" + GHOST + rb"velopment")
        shell.send(b"\x15cd " + str(cwd / "alp").encode())
        shell.expect(rb"/alp" + GHOST + rb"ha")
        shell.send(b"\x15cd \"release n")
        shell.expect(rb'cd "release n' + GHOST + rb'otes;2026"')
        shell.send(RIGHT)
        shell.expect_frame_updates(rb'cd "release notes;2026"', rb"Try cd, git, or gh")  # Not executed.
        shell.send(b"\rpwd\r")
        shell.expect(CLEAR_ROW + re.escape(str(cwd / "release notes;2026").encode()))
        shell.send(b"cd .")
        shell.expect(rb"cd \." + GHOST + rb"\.")
        shell.send(RIGHT + b"\r")

        shell.send(b"\x1d")
        shell.expect_frame_updates(rb"Command palette", rb"Hide live stats")
        shell.send(b"\x1b[B\r")
        shell.expect(RIGHT_SIDEBAR + rb"Live stats hidden")

        # A resize changes the visible workspace and the inner terminal size.
        shell.resize(20, 96)
        shell.expect_frame_updates(rb"CmdOmen", rb"Ready for input +\|.*Git work")
        shell.send(b"stty size\r")
        shell.expect(CLEAR_ROW + rb"16 71")

        shell.send(b'/bin/sh -c \'printf "\\033[?1049hAPP-PANE"; read answer; printf "\\033[?1049l"\'\r')
        child_frame = shell.expect(CLEAR_ROW + rb"APP-PANE")
        assert b"\x1b[?1049h" not in child_frame and b"\x1b[?1049l" not in child_frame
        shell.send(b"\r")
        shell.expect(rb"Ready for input")

        shell.send(b"\x04")  # Empty-prompt Ctrl+D must not return to the host shell.
        retained = shell.expect(rb"Type exit to close this tab, or choose Exit CmdOmen")
        assert b"\x1b[?1049l" not in retained

        shell.resize(12, 76)
        shell.expect(rb"CmdOmen")
        shell.send(b"stty size\r")
        shell.expect(CLEAR_ROW + rb"8 56")

        shell.resize(20, 96)
        shell.expect(rb"CmdOmen")

        shell.send(b"seq 10001 14000\r")
        shell.expect(CLEAR_ROW + rb"14000")
        shell.send(b"\x1b[5;2~")
        shell.expect(rb"15 lines back")
        shell.send(b"\x1b[6;2~")
        shell.expect(rb"Ctrl\+\]\x1b\[[0-9;]+m Commands")

        shell.send(b"/bin/sh -c 'echo workspace-interrupt; exec sleep 10'\r")
        shell.expect(CLEAR_ROW + rb"workspace-interrupt")
        shell.send(b"\x03")
        shell.expect(rb"Ready for input")

        shell.send(b"\x1dq")
        shell.expect_frame_updates(rb"Exit this workspace\?", rb"Keep working")
        shell.send(b"\r")
        shell.expect(rb"Ready for input")

        shell.send(b"exit 5\r")
        shell.expect(rb"\x1b\[\?1049l")
        assert shell.wait_for_exit() == 5
    print("ok: full-screen workspace, suggestions, menu, resize, scrollback, and terminal restore")


def palette_exit(home, cwd):
    with Terminal(home, cwd, "--private", "--no-stats") as shell:
        shell.expect(rb"Ready for input")
        shell.send(b"\x1dq")
        shell.expect_frame_updates(rb"Exit this workspace\?", rb"Keep working")
        shell.send(b"\x1b[B\r")
        shell.expect(rb"\x1b\[\?1049l")
        assert shell.wait_for_exit() == 0
    print("ok: confirmed palette exit restores the host terminal")


def palette_control(home, cwd):
    with Terminal(home, cwd, "--private", "--no-stats") as shell:
        shell.expect(rb"Ready for input")
        script = ("import os,tty,termios,select; old=termios.tcgetattr(0); tty.setraw(0); "
                  "print('control-ready',flush=True); data=os.read(0,32); "
                  "data+=os.read(0,32) if select.select([0],[],[],0.1)[0] else b''; "
                  "termios.tcsetattr(0,termios.TCSANOW,old); print('control='+data.hex(),flush=True)")
        shell.send(("python3 -c \"" + script + "\"\r").encode())
        shell.expect(CLEAR_ROW + rb"control-ready")
        shell.send(b"\x1dc")
        shell.expect(CLEAR_ROW + rb"control=1d +\x1b\[")
        shell.exit()
    print("ok: palette c forwards exactly one Ctrl+] to the active program")


def mouse_program(home, cwd):
    cases = [
        ("\\x1b[?1000h\\x1b[?1006h", b"\x1b[<0;40;6M\x1b[<65;40;6M\x1b[<0;40;6m",
         b"\x1b[<0;13;5M\x1b[<65;13;5M\x1b[<0;13;5m"),
        ("\\x1b[?1000h", b"\x1b[<2;130;6M", b"\x1b[M" + bytes([34, 135, 37])),
        ("\\x1b[?1049h\\x1b[?1h", b"\x1b[<64;40;6M", b"\x1bOA" * 3),
    ]
    with Terminal(home, cwd, "--private", "--no-stats") as shell:
        shell.expect(rb"Ready for input")
        for modes, reports, expected in cases:
            fixture = home / "mouse-child.py"
            fixture.write_text(
                "import os,tty,termios\nold=termios.tcgetattr(0)\ntty.setraw(0)\n"
                f"print('{modes}mouse-ready',flush=True)\ndata=b''\n"
                f"while len(data)<{len(expected)}:\n    data+=os.read(0,100)\n"
                "termios.tcsetattr(0,termios.TCSANOW,old)\n"
                "print('\\x1b[?1000l\\x1b[?1006l\\x1b[?1049l\\r\\nmouse='+data.hex(),flush=True)\n")
            shell.send(b'python3 "$HOME/mouse-child.py"\r')
            shell.expect(CLEAR_ROW + rb"mouse-ready")
            shell.send(reports)
            shell.expect(CLEAR_ROW + b"mouse=" + expected.hex().encode())
        shell.exit()
    print("ok: programs receive SGR mouse, raw legacy bytes, and alternate-screen wheel keys")


def background_resize(home, cwd):
    measured = home / "background-cols"
    with Terminal(home, cwd, "--private", "--no-stats") as shell:
        shell.expect(rb"Ready for input")
        shell.send(b'while [[ ! -e $HOME/measure-cols ]]; do sleep 0.02; done; tput cols > "$HOME/background-cols"\r')
        shell.expect(rb"Running command")
        shell.send(b"\x1dn")
        shell.expect_frame_updates(rb"Tabs \(2\)", rb"Ready for input")
        shell.resize(20, 96)
        shell.expect(rb"CmdOmen")
        # The timer must resize the hidden PTY before it is activated again.
        deadline = time.monotonic() + 0.4
        while time.monotonic() < deadline:
            shell.read(deadline - time.monotonic())
        shell.send(b': > "$HOME/measure-cols"\r')
        deadline = time.monotonic() + 3
        while (not measured.exists() or not measured.read_text().strip()) and time.monotonic() < deadline:
            shell.read(0.05)
        assert measured.read_text().strip() == "71", measured.read_text()
        shell.send(b"\x1dq\x1b[B\r")
        shell.expect(rb"\x1b\[\?1049l")
        assert shell.wait_for_exit() == 0
    print("ok: hidden tabs resize after 250 ms without activation")


def bootstrap_recovery(home, cwd):
    profile = home / "reset-hooks"
    profile.mkdir()
    (profile / ".zshrc").write_text("precmd_functions=()\nPROMPT='recovery> '\n")
    with Terminal(home, cwd, "--no-stats", dotdir=profile) as shell:
        shell.expect(rb"Ready for input")
        shell.send(b"git stat")
        shell.expect_frame_updates(rb"git stat" + GHOST + rb"us", rb"Show working tree changes")
        shell.send(b"\x15exit\r")
        shell.expect(rb"\x1b\[\?1049l")
        assert shell.wait_for_exit() == 0
    (profile / ".zshrc").write_text(
        "precmd_functions=()\nzle-line-init() { :; }\nzle -N zle-line-init\nPROMPT='no-hooks> '\n")
    with Terminal(home, cwd, "--no-stats", dotdir=profile) as shell:
        shell.expect(rb"zsh integration not loaded", timeout=6)
        shell.exit()
    print("ok: wiped precmd hooks recover through ZLE; missing integration warns after four seconds")


def ai_tasks_workspace(home, cwd):
    settings = home / "ai-settings" / "cmdomen"
    settings.mkdir(parents=True)
    fake = home / "fake-ai.py"
    fake.write_text(
        f"#!{sys.executable}\nimport json,os,sys,time\nfrom pathlib import Path\n"
        "home=Path(os.environ['HOME'])\n(home/'ai-pid').write_text(str(os.getpid()))\n"
        "prompt=sys.argv[-1]\n(home/'ai-context').write_text(prompt)\n"
        "if (home/'ai-slow').exists(): time.sleep(30)\n"
        "if (home/'ai-fail').exists(): sys.exit(1)\n"
        "if 'Suggest exactly one shell' in prompt:\n"
        "    answer=json.dumps({'command':'echo reviewed-command; : > \"$HOME/ai-executed\"','explanation':'Review first'})\n"
        "elif 'Explain this shell error' in prompt:\n"
        "    answer='Fixture explanation.\\n```sh\\necho fixed-command; : > \"$HOME/fix-executed\"\\n```'\n"
        "else: answer='fixture answer\\n'*60+'tail-of-answer'\n"
        "print(json.dumps({'type':'text','part':{'text':answer}}),flush=True)\n")
    fake.chmod(0o700)
    (settings / "config.json").write_text(json.dumps({"ai": {"backend": "opencode", "cliCommand": str(fake)}}))
    env = {"XDG_CONFIG_HOME": str(settings.parent), "NO_COLOR": "1"}
    (cwd / "Makefile").write_text('fixture:\n\t@touch "$(HOME)/task-executed"\n')
    for mode in ((), ("--plain",)):
        executed = home / "ai-executed"
        executed.unlink(missing_ok=True)
        with Terminal(home, cwd, "--private", "--no-stats", *mode, extra_env=env) as shell:
            shell.expect(PROMPT)
            shell.send(b"# list big files here\r")
            shell.expect(rb"echo reviewed-command; : >")
            assert not executed.exists(), "AI command ran before review"
            shell.send(b"\r")
            shell.expect(CLEAR_ROW + rb"reviewed-command" if not mode else rb"\r\nreviewed-command\r\n")
            deadline = time.monotonic() + 2
            while not executed.exists() and time.monotonic() < deadline:
                shell.read(0.05)
            assert executed.exists()
            (home / "ai-slow").touch()
            (home / "ai-pid").unlink(missing_ok=True)
            shell.send(b"# cancel request\r")
            deadline = time.monotonic() + 5
            while not (home / "ai-pid").exists() and time.monotonic() < deadline:
                shell.read(0.05)
            assert (home / "ai-pid").exists(), "AI request did not start"
            shell.send(b"\x03")
            shell.expect(rb"AI request cancelled")
            (home / "ai-slow").unlink()
            shell.send(b"\x15")
            (home / "ai-fail").touch()
            shell.send(b"# failing request\r")
            shell.expect(rb"exited 1")
            (home / "ai-fail").unlink()
            shell.send(b"\x15")
            shell.exit()
    with Terminal(home, cwd, "--private", "--no-stats", extra_env=env) as shell:
        shell.expect(rb"Ready for input")
        shell.send(b"echo block-output; false\r")
        shell.expect(CLEAR_ROW + rb"block-output")
        shell.send(b"\x1d")
        shell.expect(rb"Explain last error")
        shell.send(b"e")
        shell.expect(rb"Fixture explanation")
        assert 'block-output' in (home / "ai-context").read_text()
        shell.send(b"i")
        shell.expect(rb"echo fixed-command")
        assert not (home / "fix-executed").exists()
        shell.send(b"\x15\x1da")
        shell.expect(rb"Ask AI")
        shell.send(b"say hello\r")
        shell.expect(rb"fixture answer")
        shell.send(b"\x1b[6;2~" * 3)
        shell.expect(rb"tail-of-answer")
        shell.send(b"\x1b")
        shell.expect(rb"Ready for input")
        shell.send(b"\x1dt")
        shell.expect(rb"Project tasks")
        shell.expect(rb"make: fixture")
        shell.send(b"\r")
        shell.expect(rb"make fixture")
        assert not (home / "task-executed").exists()
        shell.send(b"\x15")
        shell.expect(rb"Ready for input")
        shell.send(b"\x1do")
        shell.expect(rb"Project to-dos")
        shell.send(b"n")
        shell.expect(rb"New to-do")
        shell.send(b"review fixture\r")
        shell.expect(rb"\[ \] review fixture")
        shell.send(b" ")
        shell.expect(rb"\[x\] review fixture")
        shell.send(b"x")
        shell.expect(rb"No to-dos")
        shell.send(b"\x1b")
        shell.expect(rb"Ready for input")
        shell.send(b"sleep 2.1; false\r")
        shell.expect("✗ failed · 2.".encode(), timeout=5)
        shell.send(b":\r")
        shell.expect(rb"Try cd, git, or gh")
        shell.exit()
    print("ok: AI commands require review, cancellation/error recovery, command explanations, panels and to-dos")


def workspace_tabs(home, cwd):
    first_status = rb"\x1b\[4;1H\x1b\[0m\x1b\[2K +"
    first_narrow = "› 1 release n… ×".encode()
    with Terminal(home, cwd, "--private", "--no-stats", extra_env={"NO_COLOR": "1"}) as shell:
        shell.expect_frame_updates(rb"Tabs \(1\)", rb"\[\+ New tab\]", rb"Ready for input")
        shell.send(b"cd 'release notes;2026'\r")
        shell.expect("1 release notes;20… ×".encode())
        shell.send(b"echo draft-one")
        shell.expect(rb"echo draft-one")

        # Click New tab in the rail; the launch path is preserved independently of the label.
        shell.send(b"\x1b[<0;10;2M\x1b[<0;10;2m")
        shell.expect_frame_updates(rb"Tabs \(2\)", "› 2 release notes;20… ×".encode())
        shell.send(b"pwd\r")
        shell.expect(CLEAR_ROW + re.escape(str(cwd / "release notes;2026").encode()))
        shell.send(b"cd ..\r")
        shell.expect("› 2 first".encode())
        shell.send(b"\x1d1\r")
        shell.expect(CLEAR_ROW + rb"draft-one")

        shell.send(b"echo job-started; while [[ ! -e $HOME/release-job ]]; do sleep 0.02; done; echo job-finished\r")
        shell.expect_frame_updates(CLEAR_ROW + rb"job-started", first_status + "● Running".encode())
        # The status row is also part of the tab's click target.
        shell.send(b"\x1b[<0;10;7M\x1b[<0;10;7m")
        shell.expect("› 2 first".encode())
        # Closing a background tab asks about that tab. Cancel by clicking Keep working.
        shell.send(b"\x1b[<0;24;3M\x1b[<0;24;3m")
        shell.expect_frame_updates(rb"Close tab #1\? release notes;2026", rb"Keep working", rb"   Close tab ")
        shell.send(b"\x1b[<0;90;14M\x1b[<0;90;14m")
        shell.expect(rb"Tab 2/2")
        shell.send(b": > \"$HOME/release-job\"; echo tab-two\r")
        frame = shell.expect_frame_updates(CLEAR_ROW + rb"tab-two", first_status + "○ Ready".encode())
        assert b"job-finished" not in frame
        shell.send(b"\x1d[")
        shell.expect_frame_updates(CLEAR_ROW + rb"job-finished", "› 1 release notes;20… ×".encode())

        shell.send(b"seq 60101 60150\r")
        shell.expect(CLEAR_ROW + rb"60150")
        shell.send(b"\x1b[<64;40;6M")
        shell.expect(rb"3 lines back")
        shell.send(b"\x1d]")
        shell.expect(rb"Tab 2/2")
        shell.send(b"\x1d1")
        shell.expect(rb"3 lines back")

        shell.resize(12, 76)
        shell.expect_frame_updates(rb"\+ New tab", first_narrow)
        shell.send(b"\x1d2")
        shell.expect("› 2 first".encode())
        shell.send(b"stty size\r")
        shell.expect(CLEAR_ROW + rb"8 56")
        shell.send(b"\x1dw")
        shell.expect(rb"Close tab #2\? first")
        shell.send(b"\r")
        shell.expect(rb"Tab 2/2")
        shell.send(b"exit 3\r")
        shell.expect(first_narrow)
        shell.send(b"\x1dnecho third-tab\r")
        shell.expect(CLEAR_ROW + rb"third-tab")
        shell.send(b"\x1dw\x1b[B\r")
        shell.expect(first_narrow)

        # The smallest sidebar fits one tab. The wheel reveals the other without changing the active shell.
        shell.resize(6, 32)
        shell.expect("›1 relea… ×".encode())
        shell.send(b"\x1dn")
        shell.expect_frame_updates("›2 relea… ×".encode(), "2–2 of 2".encode())
        shell.send(b"V=kept\r")
        shell.expect(rb"V=kept")
        shell.send(b"\x1b[<64;1;1M")
        shell.expect_frame_updates("  1 relea… ×".encode(), "1–1 of 2".encode())
        shell.send(b"\x1b[<65;1;1M")
        shell.expect_frame_updates("›2 relea… ×".encode(), "2–2 of 2".encode())
        shell.send(b"\x1b[<64;1;1M")
        shell.expect("1–1 of 2".encode())
        shell.send(b"\x1b[<0;12;3M\x1b[<0;12;3m")
        shell.expect_frame_updates(rb"Close tab #1\?", rb"Keep working", rb"   Close tab ")
        shell.send(b"\x1b[<0;20;4M\x1b[<0;20;4m")
        shell.expect_frame_updates(rb"Tabs \(1\)", "›1 relea… ×".encode())
        shell.send(b"echo $V\r")
        shell.expect(CLEAR_ROW + rb"kept")
        shell.send(b"\x1b[<0;12;3M\x1b[<0;12;3m")
        shell.expect_frame_updates(rb"Close tab #1\?", rb"Keep working", rb"   Close tab ")
        shell.send(b"\x1b[<0;20;4M\x1b[<0;20;4m")
        shell.expect(rb"\x1b\[\?1049l")
        assert shell.wait_for_exit() == 0
    print("ok: left-side tabs, live jobs, drafts, scrollback and mouse close and cancel")


def workspace_scroll(home, cwd):
    with Terminal(home, cwd, ".", "--private", "--no-stats", apple_terminal=True) as shell:
        startup = shell.expect(rb"\x1b\[\?1002h")
        assert b"\x1b[?1049h" in startup and b"\x1b[?1006h" in startup
        shell.expect(rb"Ready for input")
        shell.send(b"seq 20101 20150\r")
        shell.expect(CLEAR_ROW + rb"20150")

        # Neither sidebar scrolls shell output. Only the wheel report over the center moves it.
        shell.send(b"\x1b[<64;10;6M\x1b[<64;170;6M\x1b[<64;40;6M")
        moved = shell.expect(rb"3 lines back")
        assert b"\x1b[?1049l" not in moved and b"CmdOmen" not in moved
        assert re.search(rb"\x1b\[2;1H\x1b\[0m" + CLEAR_ROW + rb"20121", moved)

        shell.send(b"\x1b[M" + bytes((65 + 32, 130 + 32, 6 + 32)))  # Legacy wheel down.
        shell.expect(rb"\x1b\[2;1H\x1b\[0m" + CLEAR_ROW + rb"20124")
        shell.send(b"echo still-\x1b[<0;40;6M\x1b[<0;40;6mtyping\r")
        shell.expect(CLEAR_ROW + rb"still-typing")
        shell.send(b"exit\r")
        shutdown = shell.expect(rb"\x1b\[\?1049l")
        assert b"\x1b[?1002l\x1b[?1006l" in shutdown
        assert shell.wait_for_exit() == 0
    print("ok: the wheel moves shell output within a fixed workspace")


def editing_session(home, cwd):
    tools = home / "test-bin"
    tools.mkdir()
    clipboard = home / "clipboard.txt"
    for name in ("pbcopy", "wl-copy"):
        helper = tools / name
        helper.write_text('#!/bin/sh\n/bin/cat > "$CMDOMEN_TEST_CLIPBOARD"\n')
        helper.chmod(0o700)
    env = {
        "PATH": str(tools) + os.pathsep + os.environ["PATH"],
        "WAYLAND_DISPLAY": "cmdomen-test",
        "CMDOMEN_TEST_CLIPBOARD": str(clipboard),
    }
    folder = "release notes;2026"
    with Terminal(home, cwd, folder, "--private", "--no-stats", apple_terminal=True, extra_env=env) as shell:
        shell.expect(rb"Ready for input")
        shell.send(b"echo select-this\r")
        shell.expect(rb"\x1b\[3;1H\x1b\[0m" + CLEAR_ROW + rb"select-this")
        shell.send(b"\x1b[<0;28;3M\x1b[<32;38;3M")
        shell.expect(rb"\x1b\[0;38;5;189;48;5;54mselect-this")
        assert not clipboard.exists()
        shell.send(b"\x1b[<0;38;3m")
        shell.expect(rb"Copied to clipboard")
        assert clipboard.read_text() == "select-this"

        shell.send(b"printf '\\033]52;c;b3NjLWNvcHk=\\007'\r")
        deadline = time.monotonic() + 3
        while clipboard.read_text() != "osc-copy" and time.monotonic() < deadline:
            shell.read(0.05)
        assert clipboard.read_text() == "osc-copy"

        program = home / "shift-mouse.py"
        program.write_text(
            "import os,tty,termios\nold=termios.tcgetattr(0)\ntty.setraw(0)\n"
            "print('\\x1b[?1049h\\x1b[?1000h\\x1b[?1006h\\x1b[Hshift-copy-text\\r\\nshift-ready',flush=True)\n"
            "data=os.read(0,1)\ntermios.tcsetattr(0,termios.TCSANOW,old)\n"
            "print('\\x1b[?1000l\\x1b[?1006l\\x1b[?1049l\\r\\nshift-received='+data.hex(),flush=True)\n")
        shell.send(b'python3 "$HOME/shift-mouse.py"\r')
        shell.expect(CLEAR_ROW + rb"shift-ready")
        shell.send(b"\x1b[<4;28;2M\x1b[<36;42;2M\x1b[<4;42;2m")
        deadline = time.monotonic() + 3
        while clipboard.read_text() != "shift-copy-text" and time.monotonic() < deadline:
            shell.read(0.05)
        assert clipboard.read_text() == "shift-copy-text"
        shell.send(b"q")
        shell.expect(CLEAR_ROW + rb"shift-received=71")

        shell.send(b"pwd\r")
        shell.expect(CLEAR_ROW + re.escape(str(cwd / folder).encode()))

        shell.send(b"\x1b[200~echo single-line\x1b[201~\r")
        shell.expect(CLEAR_ROW + rb"single-line")

        executed = home / "paste-ran"
        paste = b"# Comment\n" * 38 + b'echo paste-ran-marker; : >"$HOME/paste-ran"\n'
        shell.send(b"\x1b[200~" + paste + b"\x1b[201~")
        shell.expect_frame_updates(rb"\x1b\[0;1;38;5;183;48;5;54m\[39 lines pasted\]", rb"Review paste")
        assert not executed.exists()
        shell.send(b"\r")
        shell.expect(rb"echo paste-ran-marker")
        assert not executed.exists()
        shell.send(b"\r")
        shell.expect(CLEAR_ROW + rb"paste-ran-marker")
        assert executed.exists()

        shell.send(b"\x1b[200~echo discard\r\n# cancel\x1b[201~")
        shell.expect(rb"\[2 lines pasted\]")
        shell.send(b"\x07echo kept\r")
        shell.expect(CLEAR_ROW + rb"kept")

        shell.send(b"cmdomen-fixture-missing\r")
        shell.expect_frame_updates("38;5;210;48;5;234m✗ Command not found:".encode(),
                                   "38;5;210;48;5;234m❯".encode())
        shell.exit()
    print("ok: directory launch, drag-to-copy, safe multiline review and red errors")


def vim_mouse(home, cwd):
    if not shutil.which("vim"):
        print("skip: vim is not installed; raw PTY mouse coverage remains active")
        return
    (home / "vim-fixture").write_text("".join(f"vim fixture {i}\n" for i in range(1, 30)))
    with Terminal(home, cwd, "--private", "--no-stats") as shell:
        shell.expect(rb"Ready for input")
        shell.send(b'vim -Nu NONE -n -i NONE -c "set mouse=a ttymouse=sgr" "$HOME/vim-fixture"\r')
        shell.expect(CLEAR_ROW + rb"vim fixture 1")
        shell.send(b"\x1b[<0;40;5M\x1b[<0;40;5m")
        shell.send(b':call writefile([string(line("."))], $HOME . "/vim-click-line")\r:qa!\r')
        shell.expect(rb"Ready for input")
        assert (home / "vim-click-line").read_text().strip() == "4"
        shell.exit()
    print("ok: real vim SGR mouse clicks reach the intended pane-relative line")


def clear_workspace(home, cwd):
    with Terminal(home, cwd, "--private", "--no-stats", apple_terminal=True) as shell:
        shell.expect(rb"Ready for input")
        for key in (b"\x0c", b"\x1b[107;9u"):
            shell.send(b"seq 30101 30150\r")
            shell.expect(CLEAR_ROW + rb"30150")
            shell.send(b"echo retained" + key)
            shell.expect(rb"\x1b\[2J\x1b\[1;1H")
            shell.expect(rb"CmdOmen")
            shell.expect(rb"\x1b\[2;1H\x1b\[0m" + CLEAR_ROW + rb".*echo retained")
            shell.send(b"\x1b[<64;40;5M\r")
            result = shell.expect(rb"\x1b\[3;1H\x1b\[0m" + CLEAR_ROW + rb"retained")
            assert b"lines back" not in result and b"30150" not in result
        shell.send(b"fc -ln -2\r")
        shell.expect(CLEAR_ROW + rb"\s*seq 30101 30150")
        shell.exit()
    print("ok: clear shortcuts reset the pane without deleting typed input or command history")


def delete_shortcuts(home, cwd):
    with Terminal(home, cwd, "--private", "--no-stats", apple_terminal=True) as shell:
        shell.expect(rb"Ready for input")

        def check(keys, result):
            shell.send(keys + b"\r")
            shell.expect(CLEAR_ROW + re.escape(result) + rb" +\x1b\[")

        check(b"bindkey -e; echo emacs-ready", b"emacs-ready")
        check(b"echo word-kept remove\x1b[127;3u", b"word-kept")
        check(b"echo control-word-kept remove\x17", b"control-word-kept")
        check(b"echo char-keptX\x7f", b"char-kept")
        check(b"drop echo line-kept\x01" + RIGHT * 5 + b"\x1b[127;9u", b"line-kept")
        check(b"drop echo control-kept\x01" + RIGHT * 5 + b"\x15", b"control-kept")

        check(b"bindkey -v; echo vi-ready", b"vi-ready")
        check(b"echo vi-word-kept remove\x1b\x7f", b"vi-word-kept")
        check(b"echo xterm-kept remove\x1b[27;3;127~", b"xterm-kept")
        check(b"discard from vi\x1b[8;9uecho vi-line-kept", b"vi-line-kept")
        shell.exit()
    print("ok: single-character, word, and line deletion preserve the intended prompt text")


def install_edit_probe(shell, home):
    (home / "edit-probe.zsh").write_text(
        "typeset -gi _cmdomen_test_tick=0\n"
        "_cmdomen_test_state() {\n"
        "  builtin printf '%s\\0%d\\0%s\\0%d\\0%s\\0' \"$BUFFER\" \"$CURSOR\" \"$KEYMAP\" "
        "\"${#_cmdomen_pastes}\" \"${(j:|:)region_highlight}\" > \"$HOME/edit-state\"\n"
        "  zle -M edit-state-ready-$(( ++_cmdomen_test_tick ))\n"
        "}\n"
        "zle -N _cmdomen_test_state\n"
        "for map in emacs viins vicmd; do\n"
        "  bindkey -M $map $'\\e[9998~' _cmdomen_test_state\n"
        "  bindkey -M $map $'\\e[9997~' kill-whole-line\n"
        "done\n"
    )
    shell.send(b'. "$HOME/edit-probe.zsh"; print -r -- probe-loaded-ok\r')
    shell.expect(rb"(?:\r\n(?:\x1b\[[0-9;]*[A-Za-z])*|" + CLEAR_ROW + rb")probe-loaded-ok")
    if shell.plain:
        shell.expect(PROMPT)


def edit_state(shell, home):
    shell.send(b"\x1b[9998~")
    shell.expect(rb"edit-state-ready-[0-9]+")
    buffer, cursor, keymap, chips, highlight, _ = (home / "edit-state").read_bytes().split(b"\0")
    return {"buffer": buffer.decode(), "cursor": int(cursor), "keymap": keymap.decode(),
            "chips": int(chips), "highlight": highlight.decode()}


def editing_protocol(home, cwd):
    for mode in ((), ("--plain",)):
        with Terminal(home, cwd, "--private", "--no-stats", *mode) as shell:
            shell.expect(PROMPT)
            install_edit_probe(shell, home)
            for keymap in (b"emacs", b"viins"):
                shell.send(b"bindkey -" + (b"e" if keymap == b"emacs" else b"v") + b"; print -r -- keymap-ready-ok\r")
                shell.expect(rb"(?:\r\n(?:\x1b\[[0-9;]*[A-Za-z])*|" + CLEAR_ROW + rb")keymap-ready-ok")
                text = "echo first\necho 界second"
                shell.send("echo first".encode() + b"\x1b[13;2u" + "echo 界second".encode())
                state = edit_state(shell, home)
                assert state["buffer"] == text, state
                assert state["cursor"] == len(text), state
                shell.send(b"\x1b[1;9D")
                assert edit_state(shell, home)["cursor"] == 0
                shell.send(b"\x1b[1;9C")
                assert edit_state(shell, home)["cursor"] == len(text)
                shell.send(b"\x1b[1;3D")
                assert edit_state(shell, home)["cursor"] == len("echo first\necho ")
                shell.send(b"\x1b[1;3C")
                assert edit_state(shell, home)["cursor"] == len(text)
                shell.send(b"\x1bb")
                assert edit_state(shell, home)["cursor"] == len("echo first\necho ")
                shell.send(b"\x1bf\x15")
                state = edit_state(shell, home)
                assert state["buffer"] == "echo first\n", state  # Ctrl+U remains per-line.
                shell.send(b"echo kept\x1b[127;9u")
                assert edit_state(shell, home)["buffer"] == ""
                shell.send(b"first\x1b[13;2usecond\x1b[1;9D\x1b[3;9~")
                assert edit_state(shell, home)["buffer"] == ""
            shell.exit()
    print("ok: whole-input movement/deletion, word movement and literal newlines in both front-ends and keymaps")


def input_offsets():
    cases = [
        ("", "> ", 8, 0, 7, 0),
        ("abc\ndef", "> ", 8, 0, 0, 0),
        ("abc\ndef", "> ", 8, 0, 3, 1),
        ("abc\ndef", "> ", 8, 0, 7, 3),
        ("abc\ndef", "> ", 8, 1, 1, 5),
        ("abc\ndef", "> ", 8, 99, 99, 7),
        ("abcd界ef\nxy", "> ", 6, 0, 4, 2),
        ("abcd界ef\nxy", "> ", 6, 1, 0, 4),
        ("abcd界ef\nxy", "> ", 6, 1, 1, 4),
        ("abcd界ef\nxy", "> ", 6, 1, 2, 5),
        ("abcd界ef\nxy", "> ", 6, 1, 5, 7),
        ("abcd界ef\nxy", "> ", 6, 2, 1, 9),
        ("abc界d", "> ", 6, 0, 5, 3),  # Wide glyph wraps before the last cell.
        ("abc界d", "> ", 6, 1, 1, 3),
        ("a\u0301b", "> ", 8, 0, 3, 2),
        ("abc", "head\n> ", 8, 0, 7, 0),
        ("abc", "head\n> ", 8, 1, 4, 2),
        ("abc", "界❯ ", 8, 0, 5, 1),
        ("a\tb", "", 16, 0, 6, 1),
        ("abc", "", 0, 2, 0, 2),
    ]
    integration = BIN.parent.parent / "shell" / "integration.zsh"
    args = [str(value) for case in cases for value in case[:5]]
    result = subprocess.run(["/bin/zsh", "-dfc", '''
        _cmdomen_tui=1
        source "$1" >/dev/null
        shift
        while (( $# )); do
          _cmdomen_input_offset "$1" "$2" "$3" "$4" "$5"
          print -r -- "$REPLY"
          shift 5
        done
    ''', "test", str(integration), *args], capture_output=True, text=True, check=True)
    actual = [int(line) for line in result.stdout.splitlines()]
    assert actual == [case[5] for case in cases], (actual, cases, result.stderr)
    result = subprocess.run(["/bin/zsh", "-dfc", '''
        _cmdomen_tui=1
        source "$1" >/dev/null
        for prompt in '%F{116}go界%f ❯ ' $'%{\\e[31m%}go界%{\\e[0m%} ❯ '; do
          _cmdomen_prompt_text "$prompt"
          print -r -- "$REPLY"
        done
    ''', "test", str(integration)], capture_output=True, text=True, check=True)
    assert result.stdout.splitlines() == ["go界 ❯ ", "go界 ❯ "], (result.stdout, result.stderr)
    print("ok: prompt widths and input offsets cover wrapping, newlines, wide/combining glyphs and line ends")


def click_input(home, cwd):
    with Terminal(home, cwd, "--private", "--no-stats", "--plain") as shell:
        shell.expect(PROMPT)
        install_edit_probe(shell, home)
        shell.command(b"PROMPT='%F{116}> %f'; RPROMPT=''; COLUMNS=6")
        shell.send("abcd界ef".encode() + b"\x1b[13;2uxy")
        for row, col, expected in ((0, 4, 2), (1, 1, 4), (1, 2, 5), (1, 5, 7), (2, 1, 9), (99, 5, 10)):
            shell.send(f"\x1b[9999~R{row}C{col}G".encode())
            state = edit_state(shell, home)
            assert state["cursor"] == expected, (row, col, state)
        shell.send(b"\x1b[9999~R1X")
        assert edit_state(shell, home)["cursor"] == 10
        shell.send(b"\x1b[9999~R1C")
        shell.read(0.3)  # An incomplete packet must release ZLE after its per-character timeout.
        assert edit_state(shell, home)["cursor"] == 10
        shell.send(b"\x1b[1;9D\x1b[3;9~")
        shell.exit()
    print("ok: click protocol positions the real ZLE cursor in wrapped multiline input with a wide glyph")


def paste_chips(home, cwd):
    paste = b"# fixture\n" * 60
    token = "[60 lines pasted]"
    for mode in ((), ("--plain",)):
        with Terminal(home, cwd, "--private", "--no-stats", *mode) as shell:
            shell.expect(PROMPT)
            install_edit_probe(shell, home)

            def stage(text=paste):
                shell.send(b"\x1b[200~" + text + b"\x1b[201~")

            for keymap in (b"e", b"v"):
                shell.send(b"bindkey -" + keymap + b"; print -r -- chip-keymap-ready\r")
                shell.expect(rb"(?:\r\n(?:\x1b\[[0-9;]*[A-Za-z])*|" + CLEAR_ROW + rb")chip-keymap-ready")
                stage()
                state = edit_state(shell, home)
                assert state["buffer"] == token and state["cursor"] == len(token), state
                assert state["chips"] == 1, state
                shell.send(b"\x7f")
                state = edit_state(shell, home)
                assert state["buffer"] == "" and state["chips"] == 0, state

                shell.send(b"typed ")
                stage()
                shell.send(b"\x1b[1;9D")
                assert edit_state(shell, home)["cursor"] == 0
                shell.send(b"\x1b[1;9C")
                assert edit_state(shell, home)["cursor"] == len("typed " + token)
                shell.send(b"\x1b[D")
                assert edit_state(shell, home)["cursor"] == len("typed ")
                shell.send(RIGHT)
                assert edit_state(shell, home)["cursor"] == len("typed " + token)
                stage()
                state = edit_state(shell, home)
                assert state["buffer"] == "typed " + token + token + " #2", state
                assert state["chips"] == 2, state
                shell.send(b"\x7f")
                state = edit_state(shell, home)
                assert state["buffer"] == "typed " + token and state["chips"] == 1, state
                shell.send(b"\x1b[127;9u")
                state = edit_state(shell, home)
                assert state["buffer"] == "" and state["chips"] == 0, state

                stage()
                shell.send(b"suffix\x1b[1;9D\x1b[3~")
                state = edit_state(shell, home)
                assert state["buffer"] == "suffix" and state["cursor"] == 0 and state["chips"] == 0, state
                shell.send(b"\x1b[3;9~")
                stage()
                shell.send(b"\x1b[1;9D\x1b[3;9~")
                assert edit_state(shell, home)["chips"] == 0

                shell.send(b"kept\x1b[13;2uprefix ")
                stage()
                shell.send(b"\x15")
                state = edit_state(shell, home)
                assert state["buffer"] == "kept\n" and state["chips"] == 0, state
                shell.send(b"\x1b[127;9u")
                for key in (b"\x17", b"\x1b[9997~"):
                    stage()
                    shell.send(key)
                    state = edit_state(shell, home)
                    assert state["buffer"] == "" and state["chips"] == 0, (key, state)

                shell.send(b"before ")
                stage(b"first\nsecond")
                shell.send(b" between ")
                stage(b"third\nfourth")
                stage(b" after")  # Single-line pastes remain literal even beside chips.
                shell.send(b"\r")
                state = edit_state(shell, home)
                assert state["buffer"] == "before first\nsecond between third\nfourth after", state
                assert state["cursor"] == len(state["buffer"]) and state["chips"] == 0, state
                shell.send(b"\x1b[127;9u")

                shell.send(b"kept ")
                stage()
                stage()
                shell.send(b"\x07")
                state = edit_state(shell, home)
                assert state["buffer"] == "kept " and state["chips"] == 0, state
                shell.send(b"\x15")

            shell.send(b"bindkey -e; print -r -- chip-edit-ready\r")
            shell.expect(rb"(?:\r\n(?:\x1b\[[0-9;]*[A-Za-z])*|" + CLEAR_ROW + rb")chip-edit-ready")
            stage()
            shell.send(b"\x02X")  # A non-atomic movement can enter a chip; editing discards its remnants.
            shell.expect(rb"Paste discarded")
            state = edit_state(shell, home)
            assert state["buffer"] == "X" and state["chips"] == 0, state
            shell.send(b"\x15")

            executed = home / ("paste-plain-ran" if mode else "paste-tui-ran")
            text = b"# review\n: > " + str(executed).encode() + b"; printf '%s\\n' paste-chip-ran"
            stage(text)
            assert not executed.exists()
            shell.send(b"\r")
            assert edit_state(shell, home)["buffer"] == text.decode()
            assert not executed.exists(), "first Enter must only expand chips"
            shell.send(b"\r")
            shell.expect(rb"(?:\r\n(?:\x1b\[[0-9;]*[A-Za-z])*|" + CLEAR_ROW + rb")paste-chip-ran")
            assert executed.exists(), "second Enter must run the reviewed input"
            shell.exit()
    print("ok: 60-line chips, atomic keys, several pastes, broken-chip cleanup and two-step Enter in both keymaps/front-ends")


def paste_options(home, cwd):
    with Terminal(home, cwd, "--private", "--no-stats", "--plain", extra_env={"NO_COLOR": "1"}) as shell:
        shell.expect(PROMPT)
        install_edit_probe(shell, home)
        shell.command(b"PROMPT='> '; RPROMPT=''")
        shell.send(b"\x1b[200~first\nsecond\x1b[201~")
        shell.expect(rb"\[2 lines pasted\]")
        state = edit_state(shell, home)
        assert "underline memo=cmdomen-paste" in state["highlight"], state
        shell.send(b"\x1b[9999~R0C5G")
        assert edit_state(shell, home)["cursor"] == len("[2 lines pasted]")
        shell.send(b"\x07[2 lines pasted]\x1b[200~first\nsecond\x1b[201~")
        state = edit_state(shell, home)
        assert state["buffer"] == "[2 lines pasted][2 lines pasted] #2" and state["chips"] == 1, state
        shell.send(b"\x1b[127;9u")
        shell.exit()
    with Terminal(home, cwd, "--private", "--no-stats", "--plain", extra_env={"CMDOMEN_PASTE_REVIEW": "0"}) as shell:
        shell.expect(PROMPT)
        install_edit_probe(shell, home)
        shell.send(b"\x1b[200~first\r\nsecond\x1b[201~")
        state = edit_state(shell, home)
        assert state["buffer"] == "first\nsecond" and state["chips"] == 0, state
        shell.send(b"\x1b[127;9u")
        shell.exit()
    print("ok: NO_COLOR chips, click-to-chip-end, literal-token collisions and CMDOMEN_PASTE_REVIEW=0")


def paste_reading(home, cwd):
    text = ("界" * 1365 + "\nlast\n\nline").encode()
    for mode in ((), ("--plain",)):
        with Terminal(home, cwd, "--private", "--no-stats", *mode) as shell:
            shell.expect(PROMPT)
            install_edit_probe(shell, home)
            shell.send(b"\x1b[200~" + text[:4096])
            shell.send(text[4096:] + b"\x1b[20")
            shell.send("1~Ωafter".encode())
            state = edit_state(shell, home)
            assert state["buffer"] == "[4 lines pasted]Ωafter" and state["chips"] == 1, state
            shell.send(b"\r")
            state = edit_state(shell, home)
            assert state["buffer"] == text.decode() + "Ωafter" and state["chips"] == 0, state
            shell.send(b"\x1b[127;9u")
            shell.exit()
    print("ok: raw paste batches preserve UTF-8, blank lines, split end markers and trailing input")


def paste_identity(home, cwd):
    with Terminal(home, cwd, "--private", "--no-stats", "--plain") as shell:
        shell.expect(PROMPT)
        install_edit_probe(shell, home)
        shell.command(b"bindkey -e")
        for key in (b"\x7f", b"\x1b[127;9u", b"\x15", b"\x17", b"\x1b[3~"):
            shell.send(b"\x1b[200~first\npaste\x1b[201~\x1b[200~second\npaste\x1b[201~")
            assert edit_state(shell, home)["chips"] == 2
            shell.send(b"\x1b[1;9D" + (b"" if key == b"\x1b[3~" else RIGHT) + key)
            state = edit_state(shell, home)
            assert state["buffer"] == "[2 lines pasted] #2" and state["chips"] == 1, (key, state)
            shell.send(b"\r")
            state = edit_state(shell, home)
            assert state["buffer"] == "second\npaste", (key, state)
            shell.send(b"\x1b[1;9C\x1b[127;9u")
        shell.send(b"\x1b[200~first\npaste\x1b[201~\x1b[200~second\npaste\x1b[201~")
        shell.send(b"\x1b[1;9D\x06X")
        shell.expect(rb"Paste discarded")
        state = edit_state(shell, home)
        assert state["buffer"] == "X[2 lines pasted] #2" and state["chips"] == 1, state
        shell.send(b"\r")
        assert edit_state(shell, home)["buffer"] == "Xsecond\npaste"
        shell.send(b"\x1b[127;9u")
        shell.exit()
    print("ok: deleting or breaking a chip preserves a same-sized neighbour's exact paste text")


with tempfile.TemporaryDirectory(prefix="cmdomen-pty-") as folder:
    root = Path(folder).resolve()
    home, first, second, dotdir = (root / name for name in ("home", "first", "second", "dot dir"))
    for directory in home, first, second, dotdir:
        directory.mkdir()
    profile = home / "own profile"
    profile.mkdir()
    (dotdir / ".zshenv").write_text('export ZDOTDIR="$HOME/own profile"\n')
    (profile / ".zshrc").write_text(
        'HISTFILE="$HOME/saved_history"\nHISTSIZE=12000\nSAVEHIST=12000\n'
        "PROMPT='fixture %# '\nRPROMPT='fixture-right'\n"
    )
    # If private mode accidentally loads ~/.zshrc, this prompt and file will reveal it.
    (home / ".zshrc").write_bytes((profile / ".zshrc").read_bytes())
    history = home / "saved_history"
    history.write_text("".join(f"echo archived-{i}\n" for i in range(9999)) + "echo persisted-needle\n")
    for directory in first, second:
        subprocess.run(["git", "init", "-q", "-b", "work", str(directory)], check=True)
    (first / "alpha" / "nested").mkdir(parents=True)
    (first / "release notes;2026").mkdir()
    (first / "README").touch()
    (home / "development").mkdir()
    selected = set(filter(None, os.environ.get("CMDOMEN_PTY_ONLY", "").split(",")))
    checks = [
        (input_offsets, ()),
        (editing_protocol, (home, first)),
        (click_input, (home, first)),
        (paste_chips, (home, first)),
        (paste_options, (home, first)),
        (paste_reading, (home, first)),
        (paste_identity, (home, first)),
        (private_package_history, (home, first)),
        (delete_shortcuts, (home, first)),
        (workspace_scroll, (home, first)),
        (editing_session, (home, first)),
        (clear_workspace, (home, first)),
        (private_session, (home, first, history)),
        (regular_session, (home, first, dotdir)),
        (workspace_session, (home, first)),
        (workspace_tabs, (home, first)),
        (palette_control, (home, first)),
        (mouse_program, (home, first)),
        (background_resize, (home, first)),
        (bootstrap_recovery, (home, first)),
        (ai_tasks_workspace, (home, first)),
        (vim_mouse, (home, first)),
        (palette_exit, (home, first)),
    ]
    for check, args in checks:
        if not selected or check.__name__ in selected:
            check(*args)
    if not selected or "disconnect" in selected:
        for mode in ((), ("--plain",)):
            with Terminal(home, first, "--private", "--no-stats", *mode) as shell:
                shell.expect(PROMPT)
                assert shell.disconnect() in (0, 1, -signal.SIGHUP, 128 + signal.SIGHUP)
        print("ok: closing the terminal stops CmdOmen")
