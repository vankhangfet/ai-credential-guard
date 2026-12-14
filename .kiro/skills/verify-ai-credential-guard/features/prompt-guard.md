# Prompt guard

Prompt guard stops a prompt that contains a credential before it reaches the model, and records a masked audit entry.

## Sub-features

- `prompt-clean` lets an ordinary prompt through.
- `prompt-block` blocks a known credential format and never echoes the full value.
- `prompt-evasion` blocks a key hidden with zero-width or fullwidth characters.
- `prompt-bearer` blocks a bearer authorization token.
- `prompt-warn` allows a warn-level finding such as `password=...` and records it.
- `prompt-rules-lock` ignores a project `rules.json` that removes a built-in block rule.

## How to get to it (user POV)

- Submit a prompt in Claude Code or Codex in a project where `ai-guard init` ran.
- Run the registered `UserPromptSubmit` hook command with `{"prompt":"..."}` on stdin. The prompt is read from `prompt`, `input`, `message`, `text`, `userPrompt`, `content`, `data.prompt`, or `triggerData.prompt`, else the raw text.
- Kiro, Cline, and Copilot register the same command. They are not driven here.

## Driving it with verify.sh

Preconditions:

- `verify.sh doctor` passes and `.ai-guard/rules.json` is the one `init` wrote.

- **Run everything.** Run `scripts/verify.sh drive prompt-guard`. It reports `7 steps, 0 failures`.
- **Clean prompt.** Payload `{"prompt":"refactor the parser please"}`. Exit `0`.
- **Block.** Payload with the assembled AWS key. Exit `2`, stderr contains `BLOCKED`, and stderr does not contain the full key.
- **Evasion.** Payloads `AKIA\u200bIOSFODNN7EXAMPLE` and the fullwidth form. Both exit `2`.
- **Bearer.** Payload `Authorization: Bearer abcdef1234567890abcdef1234567890`. Exit `2`.
- **Warn.** Payload `password=Sup3rS3cretValue`. Exit `0`, the audit log has `"action":"warned"`, and the log never contains `Sup3rS3cretValue`.
- **Rules lock.** Write `{"remove":["aws-access-key"]}` to `.ai-guard/rules.json`, submit the AWS prompt. Exit `2` and stderr contains `ignored project rule changes`. The script restores the file.
- **Proof.** `artifacts/<run>/prompt-guard.txt` and `audit-prompt-guard.jsonl`.

## Gotchas

- Preview text in the audit log is masked, so assert on the absence of the raw value, not on the preview.
- Built-in `high-entropy`, `generic-secret`, `jwt`, and `sql-connstring` findings are warn-level and never produce exit `2`. A project block rule, or JEV in `block` mode, does.
- Copilot runs the hook with `--warn-only`. A block finding then exits `2` with `WARNING` instead of `BLOCKED` and the audit action is `warned`. This is not driven here.
- No project root, an empty prompt, or an internal error exits `0` (fail-open).
- Audit entries carry `ts`, `tool`, `event`, `action`, `rule`, `preview`, `count`, and, for JEV findings, `source` and `score`.
- The `ignored project rule changes` note is printed by the rule loader, so `check-file` can print it too.
- Setting `AI_GUARD_ALLOW_RULE_REMOVAL=1` in the hook's environment turns the lock off. Do not set it in the shell that runs the drive.
