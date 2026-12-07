# cmdOmen — shared rules for both agent sessions

Two agent sessions work in this repository **at the same time**:

- **Session A** — `agent-tasks/01-cli-fixes.md` (terminal/CLI version + shared core)
- **Session B** — `agent-tasks/02-mac-app.md` (Electron Mac app + DMG)

Read this file fully before starting. Then read only your own task file.

## 1. File ownership (hard rule — prevents the two sessions from overwriting each other)

| Path | Owner |
| --- | --- |
| `bin/`, `lib/`, `shell/`, `test/` (except `test/app-*.test.js`), `README.md` | Session A |
| `app/`, `build/`, `scripts/`, `test/app-*.test.js`, `package.json`, `package-lock.json`, `.gitignore`, `docs/APP.md` | Session B |

- Never edit a file you don't own. If you need a change in the other session's file, write it in `agent-tasks/REQUESTS.md` (append a dated bullet: who, which file, what, why) and continue with something else.
- Session B **imports** `lib/ai.js`, `lib/tasks.js`, `lib/metrics.js` from Session A. Until A has written them, B codes against the interface in section 3 exactly as specified. Do not create your own copies.
- Commit often, and only your own paths: `git add <your paths> && git commit -m "..."`. Never `git add -A`, never `git add .`, never `git reset --hard`, never `git checkout -- .`, never `git stash`, never force-push. Do not push at all.
- If `git commit` fails because of the other session's lock (`index.lock exists`), wait 5 seconds and retry. Do not delete the lock unless it is older than 2 minutes.

## 2. zsh → terminal protocol (OSC 6977)

The zsh integration in `shell/integration.zsh` already sends private OSC messages: `ESC ] 6977 ; <payload> ESC \`.

Existing payloads (keep them working, both front-ends consume them):

| Payload | Meaning |
| --- | --- |
| `prompt=on` / `prompt=off` | zsh line editor is (not) waiting at the main prompt |
| `cwd=<display path>` | short display path (`~/x/y`), max 120 chars |
| `path=<absolute path>` | real working directory |
| `branch=<name>` | Git branch, `[a-zA-Z0-9._/-]{0,24}`, empty when no repo |
| `hint=<source>\|<index>\|<total>\|<detail>` | current inline suggestion |
| `paste=on\|<total lines>` / `paste=off` | one or more paste chips are staged; count is the total line count across all chips (legacy `paste=on` remains accepted) |
| `clear=output` | user pressed Ctrl+L / Cmd+K |

New payloads that **Session A adds** (Session B consumes them; implement them exactly):

| Payload | When | Format |
| --- | --- | --- |
| `cmd=<base64>` | in `preexec`, right before a command runs | base64 of the UTF-8 command line, no newlines in the base64 |
| `exit=<code>\|<ms>` | in `precmd`, before `prompt=on`, only if a command actually ran | exit status and wall-clock duration in milliseconds |
| `ai=<base64>` | when the user submits a line starting with `# ` | base64 of the natural-language text after `# ` (front-ends may show a spinner) |

Front-ends must treat every payload as untrusted text: validate the format, cap lengths, and never evaluate it.

## 3. Shared core API (Session A writes it; Session B uses it)

### `lib/config.js`

```js
export const configDir;                 // ~/.config/cmdomen  (respect XDG_CONFIG_HOME)
export function loadConfig();           // sync; returns merged defaults + file; never throws on a bad file (returns defaults and logs once)
export function saveConfig(partial);    // sync deep-merge write; file mode 0600; atomic (write tmp + rename)
```

Default config:

```json
{
  "ai": {
    "backend": "opencode-agentrouter",
    "cliCommand": "opencode-agentrouter",
    "cliArgs": [],
    "cliModel": "",
    "baseURL": "",
    "model": "",
    "api": "chat",
    "headers": {},
    "timeoutMs": 120000
  },
  "appearance": { "theme": "basalt", "fontFamily": "", "fontSize": 13, "lineHeight": 1.2, "cursorStyle": "bar", "opacity": 1 },
  "terminal": { "scrollback": 10000, "copyOnSelect": true, "confirmMultilinePaste": true, "notifyAfterSeconds": 10 },
  "session": { "restoreTabs": true }
}
```

### `lib/ai.js`

Two backends, selected by `config.ai.backend`:

1. **`opencode-agentrouter`** (the default, and what the user actually uses): run the user's installed `opencode-agentrouter` CLI **non-interactively** as a child process and read its stdout. The user's own opencode-agentrouter config already handles their provider (XingchiAPI, model "GPT-6.1 Sol"). Before writing this backend, run `opencode-agentrouter --help` and `opencode-agentrouter run --help` (or whatever the help shows) to find the exact non-interactive command, the model flag and any output-format flag (prefer plain text or JSON event output). Record what you found at the top of `lib/ai.js` in a comment. Resolve the binary through the user's login shell PATH (`/bin/zsh -lc 'command -v opencode-agentrouter'`), because GUI apps launched from Finder do not get the user's PATH. Spawn with an argument array (never a shell string), pass the prompt as an argument or stdin, enforce `timeoutMs`, and kill the child on abort.
2. **`openai`**: any OpenAI-compatible HTTP API. `baseURL` + `model` + API key. `api: "chat"` uses `POST {baseURL}/chat/completions` with `stream: true` (SSE); `api: "responses"` uses `POST {baseURL}/responses` with `stream: true`. Extra `headers` from config are added as-is. Use the built-in `fetch`.

**Do not add any code that impersonates another client** (no fake User-Agent, no copied "client identity" headers from other tools). The `opencode-agentrouter` backend exists precisely so the user's own tool handles its provider.

API key (openai backend only): macOS Keychain, service `cmdOmen`, account `ai-api-key`.
- read: `security find-generic-password -s cmdOmen -a ai-api-key -w`
- write: spawn `security -i` and write `add-generic-password -U -s cmdOmen -a ai-api-key -w "<key>"\n` to its **stdin** (so the key never appears in a process argument list); escape `"` and `\`.
- `CMDOMEN_AI_KEY` env var overrides the keychain. On Linux use the env var only.

```js
export async function getApiKey();                  // string | ''
export async function setApiKey(key);               // throws on failure
export async function* stream({ system, messages, signal }); // yields text chunks; messages = [{role:'user'|'assistant', content}]
export async function complete(opts);               // concatenated stream()
export async function listModels(signal);           // openai: GET {baseURL}/models -> string[]; cli backend: [] unless its help shows a models command
export async function testConnection();             // { ok: boolean, message: string } — short prompt "Reply with OK"
export async function suggestCommand({ request, cwd, shell = 'zsh', os = 'macOS', recent = [] }, signal);
// -> { command: string, explanation: string }. Must return exactly one shell command line.
// Prompt the model to answer as JSON {"command": "...", "explanation": "..."}; strip ``` fences; on parse failure take the first non-empty line as the command.
export async function* explainError({ command, output, exitCode, cwd }, signal);
// streams a short explanation + a suggested fix command in a ```sh block. Truncate output to the last 6000 chars.
```

Errors must be readable one-liners for the UI (e.g. `opencode-agentrouter not found in PATH`, `HTTP 401 from <host>: invalid key`). Never log the API key or put it in an error message.

### `lib/tasks.js`

```js
export function findProjectRoot(cwd);  // nearest dir upward containing .git, package.json, Makefile, justfile, Cargo.toml, pyproject.toml, go.mod, or docker-compose.y(a)ml; else cwd
export async function detectTasks(cwd);
// -> [{ id, source: 'npm'|'make'|'just'|'cargo'|'go'|'python'|'compose', name, command, cwd, description }]
// npm: package.json scripts; pick the runner from the lockfile (pnpm-lock.yaml → pnpm, yarn.lock → yarn, bun.lockb/bun.lock → bun, else npm) → e.g. "pnpm run dev"
// make: targets from Makefile lines matching /^([A-Za-z0-9][\w.-]*):(?!=)/ excluding .PHONY and pattern rules
// just: `just --summary` if just is installed, else parse recipe names
// cargo: build/run/test; go: build ./..., test ./...; compose: up -d, down, logs -f
// Never execute project code while detecting (no npm, no make). Max 200 tasks.
export function listTodos(root);
export function addTodo(root, text);     // -> todo {id, text, done:false, createdAt}
export function toggleTodo(root, id);
export function removeTodo(root, id);
// store: <configDir>/todos.json  { "<absolute project root>": [todo, ...] }, mode 0600, atomic writes
```

## 4. Quality bar (both sessions)

- Node ≥ 22, ESM, no TypeScript build step. Keep the existing code style (small functions, no classes unless needed, comments explain *why*).
- `npm test` must pass after every commit you make. Add tests for every pure function you write.
- No new runtime dependency without a clear reason; prefer Node built-ins.
- Never store secrets in the repo, config files, logs or localStorage.
- When unsure about the user's intent, choose the safer behavior and note it in your final summary.
- Finish with a short summary: what changed, what you tested, what is left.
