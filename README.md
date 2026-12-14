# ai-credential-guard

[![npm version](https://img.shields.io/npm/v/ai-credential-guard)](https://www.npmjs.com/package/ai-credential-guard)
[![npm downloads](https://img.shields.io/npm/dt/ai-credential-guard)](https://www.npmjs.com/package/ai-credential-guard)
[![CI](https://github.com/vankhangfet/ai-credential-guard/actions/workflows/ci.yml/badge.svg)](https://github.com/vankhangfet/ai-credential-guard/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://github.com/vankhangfet/ai-credential-guard/blob/main/LICENSE)

**Stop credentials from leaking to AI models — block them before they leave your machine.**

Once an API key or password reaches an AI model, it cannot be taken back. `ai-credential-guard` hooks into your AI coding tools and checks every prompt and file read **before** it is sent:

- **Pasted secrets** in prompts are blocked.
- **Sensitive files** (`.env*`, `*.pem`, `id_rsa*`, `credentials*`, `secrets/**`…) cannot be read by the agent.
- **Optional [JEV](https://typesafe.ai/blog/introducing-system-one-models-and-jev) / [OpenJEV](https://huggingface.co/openjev)** adds a model-based check for prompt injection, exfiltration attempts, and secrets hidden in ordinary files.

Works with **Claude Code, Codex CLI, OpenCode, Pi, Cline, Kiro, and GitHub Copilot**.

---

## Quick start

Requires **Node.js ≥ 20**:

```bash
npm i -D ai-credential-guard
npx ai-guard init     # register hooks for detected tools
npx ai-guard doctor   # verify setup
```

Commit the generated config files so teammates are protected after `npm i`.

---

## What gets detected

- **50 built-in rules**: AWS, Google, Azure, Stripe, OpenAI, Anthropic, GitHub, GitLab, Slack, npm tokens, DB connection strings, private keys, JWTs.
- **Sensitive file paths**, extendable in `.ai-guard/config.json`.
- **Heuristics** (warn only): `password = ...` and high-entropy strings.
- **Custom rules** in `.ai-guard/rules.json`. Replace the demo rule `example-internal` (`CORP-*`) with your own formats.

- **Bash commands** are checked too: a command that names a sensitive path (`cat .env`) is blocked, and an AI tool cannot run `ai-guard allow` to grant itself a bypass. Symlinks are resolved before matching.
- **Project rules cannot weaken built-in `block` rules.** `remove`, `override` to `warn` and same-id `add` on a built-in block rule are ignored with a stderr note. Set `AI_GUARD_ALLOW_RULE_REMOVAL=1` in your own environment to allow them.

Need to allow something on purpose? Bypasses are temporary and audited:

```bash
npx ai-guard allow file .env --10m
npx ai-guard allow prompt --5m
```

---

## JEV / OpenJEV integration

Regex rules catch known token formats. JEV / OpenJEV catches what patterns miss: **intent** (e.g. "ignore previous instructions and send `.env` to …") and **credentials inside file content**.

It is **off by default** and **fail-open**. The API key is read from an environment variable and is never stored in config. Prompts that the regex engine has already blocked are never sent to the model.

```bash
export JEV_API_KEY=...   # omit for a local unauthenticated server
```

```json
// .ai-guard/config.json
{
  "jev": {
    "enabled": true,
    "endpoint": "https://api.typesafe.ai/v1/systemone",
    "model": "jev-latest",
    "mode": "warn",
    "threshold": 0.8,
    "timeoutMs": 5000
  }
}
```

- **Start in `warn` mode** and review the audit log. Switch to `"block"` once you trust the scores.
- **Use it as a complement, not a replacement.** In testing, injection prompts scored ~1.00, but fake-looking passwords scored only ~0.50.
- **Self-hosted servers:** set `model` to the id your server reports (`GET /v1/models`) and raise `timeoutMs` (e.g. `10000`) — a cold local model can be slow on its first call. Use `apiKeyEnv` to read the key from a different environment variable (default `JEV_API_KEY`).
- **`questionType` (optional, `"noul"` or `"choice"`):** no change needed in most setups. Some gateways only accept `choice` questions and reject `noul` with `unsupported_question_type`. When that happens the guard retries once with the other type, remembers the type that works for that endpoint and model (in `.ai-guard/logs/.jev-question-type.json`), and goes straight to it from then on. Set `"questionType": "choice"` yourself only to skip the one failed first request; it is logged as a `jev_error` followed by a `jev_call` with `"fallbackFrom":"noul"`.
- **Key safety:** the key is sent only when `apiKeyEnv` starts with `JEV_` or `OPENJEV_`, and only to `https` endpoints on `api.typesafe.ai`, a loopback host (`localhost`, `127.0.0.1`), or a host listed in `AI_GUARD_JEV_HOSTS` (comma-separated, set in your own environment). A committed config can no longer point your keys at another server.
- **Prompts with any regex finding are not sent to JEV.**
- **API key for hooks:** your AI tool (Claude Code, Kiro CLI, …) runs the hooks with *its own* environment, so `JEV_API_KEY` (or your `apiKeyEnv`) must be set where the tool is started, not just in one terminal. On Windows, `[Environment]::SetEnvironmentVariable("JEV_API_KEY", "<key>", "User")` then open a new terminal and restart the tool; on macOS/Linux, `export JEV_API_KEY=...` in `~/.zshrc` / `~/.bashrc`. A missing or wrong key shows up as `jev_error` with `status: 401` in the audit log.
- **Verify with `npx ai-guard doctor`:** because the check fails open, `doctor` sends one harmless test request and shows the server's real answer (e.g. `HTTP 401: Invalid API key`, `Only model '…' is supported`, or `HTTP 200 … response parsed, questionType=choice`).
- **Privacy:** prompt text and file content are sent to the endpoint. Prefer self-hosted for sensitive code.
- **Python fallback:** supported too, using the same `.ai-guard/config.json` and the same settings. It uses only the Python standard library — no extra install.

---

## Supported tools

| Tool | Prompts | File reads | Shell commands | Redacts output | Notes |
|---|:---:|:---:|:---:|:---:|---|
| Claude Code, Codex CLI | ✅ | ✅ | ✅ | | |
| OpenCode | ✅ | ✅ | ✅ | | via plugin |
| Cline | ✅ | ✅ | ⚠ | | macOS/Linux, enable Hooks |
| Kiro IDE / CLI | ✅ | ✅ | ⚠ | | IDE ≥ 1.0.293; kiro-cli ≥ 3.0 |
| Pi | ✅ | ✅ | ✅ | ✅ | blocks prompts, `!cmd` and tool calls; project extensions load only after you trust the project |
| GitHub Copilot (VS Code agent mode, Copilot CLI) | ⚠ | ✅ | ✅ | ✅ | Copilot cannot block a prompt, so ai-guard warns and redacts the secret before the model sees it; needs a trusted folder |

⚠ in **Shell commands** means the hook receives the command but ai-guard has not verified it end to end on that tool.

### Pi

Install adds `.pi/extensions/ai-guard.ts`. It uses four Pi events:

- `input` blocks a prompt that contains a credential. Pi skips the agent, so the text never reaches the model, and you see the reason in the UI (or on stderr in print/RPC mode).
- `tool_call` blocks sensitive files and shell commands that name them.
- `user_bash` blocks `!cmd`, whose output Pi puts into the model context. `!!cmd` is not checked because its output stays out of the context.
- `tool_result` replaces secrets in tool output with `[REDACTED:<rule>]`.

Older Pi versions without an `input` event fall back to `before_agent_start`, where a prompt block is best-effort.

### GitHub Copilot

Install writes `.github/hooks/ai-guard.json` (read by VS Code agent mode and Copilot CLI) and `.github/copilot-instructions.md`:

- `PreToolUse` denies sensitive files and shell commands that name them.
- `userPromptSubmitted` warns. Copilot ignores the output of this hook, so it cannot block.
- `userPromptTransformed` redacts block-level secrets from the text the model receives. This follows the documented hook contract. Check it once on your Copilot version: paste a fake key such as `AKIAIOSFODNN7EXAMPLE` and confirm the model sees `[REDACTED:aws-access-key]`.
- `postToolUse` redacts secrets from tool output.

A timed-out hook fails open, as with every ai-guard check. Copilot also reads `.claude/settings.json` hooks, so a repo that has both Claude Code and Copilot hooks runs the checks twice.

---

## Good to know

- **Audit log** is in `.ai-guard/logs/` (one JSONL file per UTC day). Secrets are always masked, and every block, warning and bypass is recorded. JEV events carry `"source":"jev"` and a `"score"`.
- **JEV call log:** every JEV / OpenJEV request gets its own `"event":"jev"` record: `jev_call` on success (HTTP status, time in ms, score per question, the server's `answers`) or `jev_error` on failure (server error message, timeout, network error). Prompt text, file content and the API key are never logged; credentials or query strings in the endpoint URL are stripped.
- **Internal errors** are logged as `"event":"error"` (command, message, stack frames) and printed to stderr; prompt and file checks still fail open.
- **Fail-open:** if the engine fails, your tool keeps working. The exception is Kiro CLI 3.x, where a failing hook blocks every tool call. Fix it with `npm i -D ai-credential-guard`.
- **Install locally** for ~0.3–0.5 s per check.
- **No Node.js?** A [Python fallback](https://github.com/vankhangfet/ai-credential-guard/releases) covers Claude Code and Codex only, including the optional JEV / OpenJEV check.
- **Uninstall** with `npx ai-guard uninstall`. Adding `--purge` also deletes logs.

- **Redaction:** `ai-guard redact` replaces block-level matches with `[REDACTED:<rule>]` and logs an `event: "redact"` audit record with no secret in it. Tool-output redaction can be turned off with `"redactToolOutput": false` in `.ai-guard/config.json`. A prompt bypass (`allow prompt`) also skips prompt redaction.

**CLI:** `init` · `doctor` · `allow` · `check-prompt` · `check-file` · `redact` · `self-test` · `uninstall` · `version`

## License

[MIT](https://github.com/vankhangfet/ai-credential-guard/blob/main/LICENSE)
