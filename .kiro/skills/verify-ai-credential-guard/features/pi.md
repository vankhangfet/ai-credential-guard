# Pi extension

The Pi adapter installs `.pi/extensions/ai-guard.ts`, a Pi extension that gates prompts, tool calls, `!cmd` commands, and tool output.

## Sub-features

- `pi-installed` registers `input`, `tool_call`, `user_bash`, `tool_result`, and `before_agent_start`.
- `pi-prompt-gate` returns `{ action: "handled" }` for a prompt that contains a credential.
- `pi-redact` replaces secrets in tool output with `[REDACTED:<rule>]`.

## How to get to it (user POV)

- Open a trusted project that has `.pi/extensions/ai-guard.ts` in Pi, and submit a prompt, run a tool, or type `!cmd`.
- The engine side is `ai-guard redact --tool pi --shape text`, which the extension spawns for every text part of a tool result.

## Driving it with verify.sh

Preconditions:

- `verify.sh doctor` passes and lists `✓ Pi: shim installed`.

- **Run everything.** Run `scripts/verify.sh drive pi`. It reports `2 steps, 0 failures`.
- **Installed shim.** The file registers all five events and contains `action: "handled"`.
- **Redaction.** `printf 'export KEY=<aws key> # build' | node dist/cli.js redact --tool pi --shape text` prints `{"changed":true,"text":"export KEY=[REDACTED:aws-access-key] # build","rules":["aws-access-key"]}`.
- **No change.** A clean line prints `{"changed":false}`.
- **Proof.** `artifacts/<run>/pi.txt`. The audit log has `"action":"redacted"` and never the raw key.

## Gotchas

- Pi is not installed in this fixture, so the extension itself is not run by `verify.sh`. `tests/pi-shim.test.ts` runs the real template against a mock Pi and covers prompt `handled`, `tool_call`, `user_bash`, `tool_result`, and the `before_agent_start` fallback. Run `npm test` for that proof.
- Project extensions load only after Pi trusts the project.
- `!!cmd` is not checked because Pi keeps its output out of the model context. `!cmd` is checked.
- Tool-output redaction spawns the engine once per text part of 20 to 1,000,000 characters. A spawn error or timeout keeps the original output.
- A Pi version without an `input` event falls back to `before_agent_start`, where a block is best-effort.
