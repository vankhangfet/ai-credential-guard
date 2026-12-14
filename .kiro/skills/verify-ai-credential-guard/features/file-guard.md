# File guard

File guard stops the agent from reading or writing files that commonly hold secrets.

## Sub-features

- `file-allow` lets an ordinary source file through.
- `file-block` blocks `.env`, private keys, `.kube/config`, and Terraform state.
- `file-public-key` allows `*.pub`.
- `file-symlink` blocks a symlink whose target is sensitive.
- `file-directory` blocks a sensitive directory name such as `secrets`.
- `file-multi` blocks a multi-path read when any path is sensitive.
- `file-payloads` finds the path in `toolArgs` strings and in `apply_patch` headers.

## How to get to it (user POV)

- Ask Claude Code or Codex to read, search, or edit a file.
- Run the registered `PreToolUse` hook command with a payload on stdin. Containers read: `tool_input`, `toolArgs`, `data`, `triggerData` (each may be a JSON string), plus a top-level `path`. Fields: `file_path`, `notebook_path`, `filePath`, `path`, `operations[]`, `ops[]`, `paths[]`, `file_paths[]`, `filePaths[]`, and `*** Update|Add|Delete File:` patch headers.
- A positional argument (`ai-guard check-file <path>`) is used before stdin.

## Driving it with verify.sh

Preconditions:

- `verify.sh doctor` passes and `.ai-guard/.bypass` holds no flags.

- **Run everything.** Run `scripts/verify.sh drive file-guard`. It reports `14 steps, 0 failures`.
- **Allow.** `{"tool_input":{"file_path":"src/app.ts"}}` exits `0`.
- **Block.** `.env`, `id_rsa`, `.kube/config`, and `infra/prod.tfstate` each exit `2`. The first also prints `BLOCKED`.
- **Public key.** `id_rsa.pub` exits `0`.
- **Symlink.** `notes.txt` (links to `.env`) exits `2`.
- **Directory.** `{"tool_input":{"path":"secrets"}}` exits `2`.
- **Multi-path.** `operations` with `src/app.ts` then `.env` exits `2`.
- **Directory child.** `secrets/api.txt` exits `2`.
- **Payload shapes.** `toolArgs` as a JSON string naming `.env` exits `2`. A patch header `*** Update File: .env` exits `2`.
- **Documented limits.** `src/secrets/x` exits `0` and a payload with both `file_path` and `operations` follows `file_path` only. The recipe asserts both so a change is noticed.
- **Proof.** `artifacts/<run>/file-guard.txt`, and the audit log shows `"action":"blocked"`.

## Gotchas

- `secrets/**` is anchored at the project root, so `src/secrets/x` is not blocked. `.secrets/**` and `.ssh/**` match at any depth.
- A directory argument is blocked by name only. Its children are not enumerated, but a direct child path such as `secrets/api.txt` is blocked.
- An explicit `file_path`, `notebook_path`, `filePath`, or `path` wins over `operations`, and the first sensitive path is the only one reported.
- A symlink is caught only while its target exists. A dangling link is not.
- `*.pub` is always allowed, even with a custom list.
- Sensitive-path matching is case-insensitive.
- A non-empty `sensitivePaths` list in `config.json` replaces the defaults entirely. An empty list falls back to the defaults.
