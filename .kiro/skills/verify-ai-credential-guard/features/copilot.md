# GitHub Copilot hooks

The Copilot adapter installs `.github/hooks/ai-guard.json`. Copilot cannot block a prompt, so prompts are warned and redacted, while files, shell commands, and tool output are blocked or redacted.

## Sub-features

- `copilot-pretool` denies a read of a sensitive file or a shell command that names one, for the PascalCase `PreToolUse` payload and the camelCase `toolArgs` payload.
- `copilot-prompt-warn` warns about a credential in a submitted prompt and audits it as `warned`.
- `copilot-prompt-redact` rewrites the model-facing prompt so the key becomes `[REDACTED:<rule>]`.
- `copilot-tool-redact` rewrites tool output the same way, for camelCase and snake_case payloads.
- `copilot-redact-off` leaves tool output alone when `redactToolOutput` is `false`.

## How to get to it (user POV)

- Use Copilot agent mode in VS Code, or Copilot CLI, in a trusted folder that has `.github/hooks/ai-guard.json`.
- Run the registered hook commands directly: `scripts/verify.sh hook copilot:<event> '<json>'`, where `<event>` is a key under `hooks` in `.github/hooks/ai-guard.json`.

## Driving it with verify.sh

Preconditions:

- `verify.sh doctor` passes and lists `✓ GitHub Copilot`.
- The fixture was launched with `init --tools claude-code,codex,copilot,pi`, which `launch` does.

- **Run everything.** Run `scripts/verify.sh drive copilot`. It reports `10 steps, 0 failures`.
- **Pre-tool.** `view` of `.env` exits `2` with `BLOCKED`. `Bash` with `cat .env` exits `2`. A camelCase `{"toolName":"view","toolArgs":{"path":".env"}}` exits `2`. `view` of `src/app.ts` exits `0`.
- **Prompt warn.** `userPromptSubmitted` with the AWS key exits `2` with `WARNING` on stderr. Copilot treats exit `2` here as a warning and continues. The audit log has `"action":"warned"`.
- **Prompt redact.** `userPromptTransformed` with `transformedPrompt` holding the key prints `{"modifiedTransformedPrompt":"<ctx>deploy with [REDACTED:aws-access-key] now</ctx>"}`. A clean prompt prints nothing.
- **Tool redact.** `postToolUse` with `toolResult.textResultForLlm` prints `{"modifiedResult":{"resultType":"success","textResultForLlm":"KEY=[REDACTED:aws-access-key]"}}`. The snake_case form is redacted too.
- **Opt-out.** With `{"redactToolOutput":false}` in `config.json`, the same `postToolUse` payload prints nothing.
- **Proof.** `artifacts/<run>/copilot.txt`. The audit log has `"action":"redacted"` and never the raw key.

## Gotchas

- This drives the registered hook commands with the payloads GitHub documents. It does not run Copilot. Whether `userPromptTransformed` output is applied by a given Copilot version is unproven here. Check it once by hand: paste a fake key and see what the model reports.
- `userPromptSubmitted` output is dropped by Copilot for command hooks. Only the stderr warning reaches the user.
- A command hook that times out fails open. A `preToolUse` hook that crashes or exits non-zero denies the tool call.
- Copilot also reads `.claude/settings.json`. In this fixture both exist, so a real Copilot session would run the checks twice.
- Redaction covers block-level rules only. Warn-level findings such as `password=...` pass through.
