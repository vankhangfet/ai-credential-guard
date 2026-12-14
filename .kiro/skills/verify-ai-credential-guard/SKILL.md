---
name: verify-ai-credential-guard
description: Drive ai-credential-guard (the `ai-guard` CLI and its Claude Code / Codex hooks) end to end in a disposable project and capture proof. Use it to verify prompt blocking, sensitive-file blocking, Bash guarding, bypasses, project-rule locking, and JEV key safety after any change under src/, templates/, or fallback/.
---

# Verify ai-credential-guard

The product is a set of hook commands. A host tool (Claude Code, Codex) runs `npx --no-install ai-guard check-prompt|check-file` with JSON on stdin and reads the exit code (0 allow, 2 block) and stderr. This skill runs those exact registered commands against a throwaway project, so a proof covers `init`, the installed hook config, the CLI, and the audit log together.

Run everything from the repo root (the folder with `package.json`). Helper: `.kiro/skills/verify-ai-credential-guard/scripts/verify.sh`.

## Launch

```bash
.kiro/skills/verify-ai-credential-guard/scripts/verify.sh launch
```

It installs dependencies if `node_modules` is missing, runs `npm run build`, creates `/tmp/aig-verify.XXXXXX` with fixture files (`.env`, `id_rsa`, `id_rsa.pub`, `notes.txt` symlink to `.env`, `secrets/`, `.kube/config`, `infra/prod.tfstate`, `src/app.ts`), runs `ai-guard init --tools claude-code,codex,copilot,pi` there, and links `node_modules/.bin/ai-guard` to this checkout's `dist/cli.js`. Ready means the last line reads `launched run <id> in <dir>`. All fixture secrets are fake. The state file `artifacts/current.env` holds the run id and directory. A second `launch` refuses to start until you run `cleanup`.

Needs Node 20 or newer, and `npm`. No ports are used except the mock JEV server in `jev-safety`, which binds an ephemeral loopback port.

## Doctor

```bash
.kiro/skills/verify-ai-credential-guard/scripts/verify.sh doctor
```

Read-only. It passes when `dist/` reports the same version as `package.json`, `npx --no-install ai-guard` resolves inside the fixture, and `ai-guard doctor` shows `Engine self-test: 9/9 pass` plus both adapters registered. A version mismatch means `dist/` is stale: run `npm run build`. Run doctor first whenever a result looks wrong.

## Drive

```bash
scripts/verify.sh drive <feature>     # prompt-guard | file-guard | bash-guard | bypass | jev-safety | copilot | pi
scripts/verify.sh all                 # every feature, exit 1 on any failure
```

Each feature runs its recipe in [features/](features/README.md). Known product gaps found by this skill are listed under `Gotchas` in `features/bash-guard.md`; they are reported there, not asserted as passing, asserts the exit code and stderr of the real hook command, then copies the fixture's audit log. For a manual probe, run `scripts/verify.sh hook <prompt|file> '<json payload>'`. It runs the registered hook command inside the fixture and prints `exit=`, stdout, and stderr.

Copilot hooks use `verify.sh hook copilot:<event> <json>` (for example `copilot:postToolUse`). Payloads the hosts send:
- Prompt: `{"prompt":"..."}`.
- File tools: `{"tool_input":{"file_path":"..."}}` or `{"tool_input":{"path":"..."}}`.
- Bash: `{"tool_name":"Bash","tool_input":{"command":"..."}}`.
- Multi-path: `{"tool_input":{"operations":[{"path":"a"},{"path":"b"}]}}`.

## Evidence

Output goes to `.kiro/skills/verify-ai-credential-guard/artifacts/<run id>/` (gitignored):
- `<feature>.txt`: for every step the label, hook kind, expected and actual exit code, stdin, stdout, stderr, and PASS or FAIL.
- `audit-<feature>.jsonl`: the fixture's audit log after the feature.

Proof standards:
- Drive the registered hook command, never `src/` functions or test helpers.
- A block proof shows the exit code, the BLOCKED message, and that the raw secret is absent from stderr and the audit log.
- An allow proof must be paired with the block it overrides, in the same run.
- Mocks are allowed only for the JEV server, which is an external system. The mock records every request it receives, so "nothing was sent" is observed, not assumed.
- A skipped entry point is reported as skipped. Do not claim it through another path.

## Cleanup

```bash
.kiro/skills/verify-ai-credential-guard/scripts/verify.sh cleanup
```

It stops the mock JEV process it started (by recorded pid, never by name), removes the `/tmp/aig-verify.*` directory (it refuses any other path), and deletes the state file. The `artifacts/` folder is never touched. Run `cleanup` after every failed attempt too.

## Isolation

Every run gets its own directory and `AI_GUARD_ROOT` is not set, so concurrent runs do not share state. The checkout's `dist/` is shared: do not run `npm run build` in another shell during a drive.

## Helpers

- `scripts/verify.sh`: `launch | doctor | hook <prompt|file> <json> | drive <feature> | all | cleanup`.
- `scripts/mock-jev.js <log-file>`: a local decision API that prints its port and appends `{auth, state}` for each request to the log. It answers with the score in `<log-file>.score` when that file exists, otherwise `0.01`. `jev-safety` starts and stops it. Run it by hand only to debug.

Maintain the recipes with `/maintain-verification-skill`.
