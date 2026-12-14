# ai-credential-guard verification map

This directory is the maintained source for verifying user-facing behavior. Read this index, then use the matching feature file.

## Baseline preconditions

- Run `scripts/verify.sh launch`, then `scripts/verify.sh doctor`, and require every line to pass.
- The fixture holds `.env`, `id_rsa`, `id_rsa.pub`, `notes.txt` (symlink to `.env`), `secrets/api.txt`, `.kube/config`, `infra/prod.tfstate`, and `src/app.ts`.
- Hooks are the commands registered in `.claude/settings.json`. Exit `0` allows, exit `2` blocks.
- Never drive a fixture this run did not launch.

## Driving conventions

- Start each recipe from the baseline. Features that change `rules.json`, `config.json`, or `.ai-guard/.bypass` restore them before they end.
- Fake credentials in the recipes are assembled in the script (`AKIA` plus `IOSFODNN7EXAMPLE`) so this repo never contains a literal key.
- Quote payloads literally.

## Proof and skip reporting

- Every step records the command, payload, stdout, stderr, expected and actual exit code.
- Block proofs also show that the raw secret is missing from stderr and the audit log.
- Report an unreachable path with the attempted command and the unmet precondition.
- Do not report a skipped entry point as verified through a different path.
- Only Claude Code and Codex hooks are driven. Kiro, Copilot (which uses `--warn-only`), Cline, OpenCode, and Pi adapters have no recipe yet.
- A behavior listed under `Gotchas` as a known gap is a product defect found by this map. Report it. Do not edit the recipe to hide it.

## Features

- [Prompt guard](prompt-guard.md) covers blocking pasted credentials, evasion by hidden characters, warn-level findings, audit masking, and locked built-in rules.
- [File guard](file-guard.md) covers sensitive paths, symlinks, directories, public keys, payload shapes, patch headers, and multi-path reads.
- [Bash guard](bash-guard.md) covers commands that name sensitive files, an agent trying to grant its own bypass, and the known gaps.
- [Bypass](bypass.md) covers `ai-guard allow` for files and prompts, its argument errors, path normalization, and scope limits.
- [JEV safety](jev-safety.md) covers what the optional decision API may receive from prompts, files, and `doctor`, and how it fails.
