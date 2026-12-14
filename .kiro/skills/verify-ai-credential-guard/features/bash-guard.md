# Bash guard

Bash guard blocks shell commands that name a sensitive file, and stops an agent from running `ai-guard allow` to unlock itself.

## Sub-features

- `bash-sensitive` blocks a command that mentions a sensitive path, including quoted and redirected forms.
- `bash-harmless` lets an ordinary command through.
- `bash-self-grant` blocks an agent command that runs `ai-guard allow`.
- `bash-matcher` confirms the installed hook matcher includes `Bash`.

## How to get to it (user POV)

- Ask Claude Code or Codex to run a shell command.
- Run the registered `PreToolUse` hook command with `{"tool_name":"Bash","tool_input":{"command":"..."}}`.
- OpenCode and Pi shims forward `args.command` when the call has no path argument. Kiro and Copilot register the hook with no matcher. None of these are driven here.

## Driving it with verify.sh

Preconditions:

- `verify.sh doctor` passes and no bypass flag exists.

- **Run everything.** Run `scripts/verify.sh drive bash-guard`. It reports `6 steps, 0 failures`.
- **Sensitive.** `cat .env` and `grep x < ".env"` exit `2`.
- **Harmless.** `ls src && npm test` exits `0`.
- **Self-grant.** `npx --no-install ai-guard allow file .env --10m` exits `2`, stderr contains `may not grant its own bypass`, and no file appears under `.ai-guard/.bypass`.
- **Other self-grant forms.** `node dist/cli.js allow prompt --5m` and `python .ai-guard/bin/engine.py allow prompt --5m` exit `2`, and the audit log has `"rule":"self-grant"`.
- **Matchers.** The `PreToolUse` matcher contains `Bash` in `.claude/settings.json` and in `.codex/hooks.json`.
- **Proof.** `artifacts/<run>/bash-guard.txt`.

## Gotchas

- A command that only mentions a sensitive name (`echo .env`) is blocked too.
- The user runs `ai-guard allow` in their own terminal, which has no hook, so it is not blocked there.
- A valid `ai-guard allow file <path>` lets a command that names that path through and logs `allowed_after_confirm`.
- The block message for a path is the same as in file guard, and the Python fallback prints its own `allow` command.

Known gaps, found by probing the fixture (each exits `0` today, so each is a bypass):

- A command with a `*** Update|Add|Delete File:` header anywhere in it is checked only for header paths. `echo "*** Update File: a"` followed by a newline and `cat .env` passes.
- A payload that also has `file_path`, `notebook_path`, `filePath`, or `path` is judged on that path alone. `{"tool_input":{"file_path":"src/app.ts","command":"cat .env"}}` passes.
- A command containing `*** Begin Patch` is skipped entirely, including the self-grant check.
- Only the first 200 distinct tokens are checked.
- Globs, variables, command substitution, and quote tricks such as `cat .e*` are not expanded.
- The self-grant pattern is `(ai-guard|engine.py|cli.js)` then whitespace, optional `--flags`, then `allow`. `ai-guard@latest allow` and a quoted `"ai-guard" allow` pass.
- These are product defects, not recipe gaps. Fix the product, then add a step for each.
