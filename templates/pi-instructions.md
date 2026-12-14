<!-- ai-guard:start -->
## Credential security (ai-guard)

- NEVER request or read real credentials: `.env`, `*.pem`, `id_rsa`, `credentials*`, API keys, passwords, private keys, connection strings.
- Need environment variables? Use `.env.example` or dummy values — do not open the real files.
- NEVER repeat a secret the user pasted into the prompt — remind them to revoke it and remove it from history.
- ai-guard blocks prompts that contain credentials, blocks `!cmd` commands that name sensitive files, and replaces secrets in tool output with `[REDACTED:<rule>]`. If you see a `[REDACTED:...]` marker, do not try to recover the value.
<!-- ai-guard:end -->
