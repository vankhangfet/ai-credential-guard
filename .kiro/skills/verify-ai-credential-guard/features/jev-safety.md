# JEV safety

The optional JEV decision API receives prompt text, non-sensitive file content, and the fixed `doctor` probe text. This feature proves what it may and may not receive, what it can block, and that it fails open.

## Sub-features

- `jev-key-unrelated` never sends an unrelated environment variable as the key.
- `jev-key-loopback` sends a `JEV_`-prefixed key to a loopback endpoint.
- `jev-no-finding-text` never sends a prompt that has any regex finding, warn or block.
- `jev-prompt-block` blocks a prompt when JEV scores it at or above the threshold in `block` mode.
- `jev-file` sends the content of a non-sensitive file, blocks on a high score, and never consults JEV for a sensitive path.
- `jev-doctor` sends only its fixed benign text, with the key when allowed.
- `jev-fail-open` allows the prompt when the endpoint is unreachable and logs `jev_error`.

## How to get to it (user POV)

- Set `jev.enabled`, `jev.endpoint`, and `jev.apiKeyEnv` in `.ai-guard/config.json`, then submit a prompt or let the agent read a file.
- Run `npx ai-guard doctor`, which probes the endpoint.

## Driving it with verify.sh

Preconditions:

- `verify.sh doctor` passes. The drive starts `scripts/mock-jev.js` on an ephemeral loopback port and stops it at the end.

- **Run everything.** Run `scripts/verify.sh drive jev-safety`. It reports `9 steps, 0 failures`.
- **Unrelated variable.** Config `apiKeyEnv: "AWS_SECRET_ACCESS_KEY"` with that variable set. A clean prompt exits `0`. The mock log shows one request with `auth: null`, and the secret value appears nowhere in it.
- **Loopback key.** Config `apiKeyEnv: "JEV_API_KEY"` with `JEV_API_KEY=k1`. The mock log shows `Bearer k1`.
- **Regex findings.** `password=Sup3rS3cretValue` exits `0` and the AWS-key prompt exits `2`. The mock log stays empty for both.
- **Prompt block.** With `echo 0.95 > <log>.score`, a clean prompt exits `2`, stderr says `credential detected`, and the audit log has `"source":"jev"`.
- **File.** `src/app.ts` exits `2` with `JEV flagged credential/exfiltration risk in file content`, and the mock log holds the file text. `.env` exits `2` and the log stays empty.
- **Doctor.** `ai-guard doctor` prints `response parsed`, and the mock log holds only `ai-guard doctor connectivity check` with `Bearer k1`.
- **Fail-open.** An endpoint on `127.0.0.1:1` lets a clean prompt through with exit `0`, and the audit log has `"action":"jev_error"`.
- **Proof.** `artifacts/<run>/jev-safety.txt`. The mock's request log is in `$RUN_DIR/mock-jev.log` and is deleted at cleanup, so the transcript quotes its content.

## Gotchas

- The key is sent only when `apiKeyEnv` matches `JEV_*` or `OPENJEV_*` (case-insensitive) and the endpoint is loopback (`localhost`, `127.0.0.1`, `[::1]`, http or https), or https on `api.typesafe.ai` or an `AI_GUARD_JEV_HOSTS` entry. This recipe covers loopback only.
- Defaults and limits: threshold `0.8` unless between 0 and 1, `timeoutMs` capped at `30000`, mode `warn` unless `block`, and `enabled` needs a non-empty endpoint.
- JEV fails open. A timeout, an HTTP error, or an unparseable answer logs `jev_error` and never blocks. A `block`-mode finding on a file can be bypassed with `allow file`.
- The hook process must see the environment variable. The script passes it per step.
