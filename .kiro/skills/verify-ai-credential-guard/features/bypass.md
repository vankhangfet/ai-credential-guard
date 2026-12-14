# Bypass

A user can allow a blocked file or prompt for a short window with `ai-guard allow`. Every grant and every use is audited.

## Sub-features

- `bypass-file` allows one file, and `./.env` and `.env` mean the same file.
- `bypass-scope` leaves other paths blocked, including in the same multi-path call.
- `bypass-prompt` allows blocked prompts for the window.
- `bypass-expiry` blocks again once the flags are gone.
- `bypass-args` rejects a duration outside 1 to 1440 minutes, a duration not written as `--<digits>m`, and a missing path, all with exit `1`.

## How to get to it (user POV)

- Run `npx ai-guard allow file <path> --10m` or `npx ai-guard allow prompt --5m` in a terminal inside the project.

## Driving it with verify.sh

Preconditions:

- `verify.sh doctor` passes. The script removes `.ai-guard/.bypass` at the start and end.

- **Run everything.** Run `scripts/verify.sh drive bypass`. It reports `13 steps, 0 failures`.
- **Before.** `.env` exits `2`.
- **Grant.** `cd $RUN_DIR && node dist/cli.js allow file ./.env --5m` exits `0` and prints `ai-guard: allowed file ./.env for 5 minutes (audit logged).`
- **After.** `.env` exits `0`.
- **Scope.** `operations` with `.env` then `id_rsa` still exits `2`, and so does `id_rsa` then `.env`.
- **Argument errors.** `allow file x --0m` and `--1441m` exit `1` with `duration must be between 1 and 1440`. `--1h` exits `1` with `missing duration`. `allow file --5m` exits `1` with `missing path`.
- **Audit.** The log has `bypass_granted` and `allowed_after_confirm`.
- **Prompt.** The AWS prompt exits `2`, then `0` after `allow prompt --1m`, then `2` after the flags are removed.
- **Proof.** `artifacts/<run>/bypass.txt`.

## Gotchas

- Expiry is proven by deleting flags. Waiting out a real window takes at least a minute, which this recipe skips.
- `allow file` on a symlink name also unlocks the link target, if the link exists when you run it.
- Flags are `file-<12 hex of sha1(lowercased rel path)>.json` and `prompt-all.json`, so `.ENV` and `.env` share one flag. A repeat grant overwrites the old flag.
- The grant message always says `minutes`, including `1 minutes`.
- The blocked messages hardcode `--10m` for files and `--5m` for prompts.
- A prompt bypass also covers JEV block findings, and warn findings are still logged.
- A prompt bypass covers every prompt in its window, not only the one that was blocked.
