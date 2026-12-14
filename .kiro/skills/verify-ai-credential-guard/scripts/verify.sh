#!/usr/bin/env bash
set -u
SKILL_DIR="$(cd "$(dirname "$0")/.." && pwd)"
REPO="$(cd "$SKILL_DIR/../../.." && pwd)"
ART_ROOT="$SKILL_DIR/artifacts"
STATE="$ART_ROOT/current.env"
cli() { node "$REPO/dist/cli.js" "$@"; }
die() { echo "verify: $*" >&2; exit 1; }

load_state() {
  [ -f "$STATE" ] || die "no instance. Run: verify.sh launch"
  . "$STATE"
  [ -d "$RUN_DIR/.ai-guard" ] || die "run dir $RUN_DIR is gone. Run: verify.sh cleanup, then launch"
}

hook_command() {
  case "$1" in
    copilot:*)
      node -e '
        const s = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
        console.log(s.hooks[process.argv[2]][0].command);
      ' "$RUN_DIR/.github/hooks/ai-guard.json" "${1#copilot:}"
      return;;
  esac
  node -e '
    const s = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    const ev = process.argv[2] === "prompt" ? "UserPromptSubmit" : "PreToolUse";
    console.log(s.hooks[ev][0].hooks[0].command);
  ' "$RUN_DIR/.claude/settings.json" "$1"
}

FAILS=0
STEPS=0
OUT=""
step() {
  local label="$1" kind="$2" expect="$3" payload="$4"
  local cmd out err code
  cmd="$(hook_command "$kind")"
  out="$(mktemp)"; err="$(mktemp)"
  (cd "$RUN_DIR" && printf '%s' "$payload" | env ${STEP_ENV:-} sh -c "$cmd" >"$out" 2>"$err"); code=$?
  STEPS=$((STEPS+1))
  local verdict=PASS
  [ "$code" = "$expect" ] || { verdict=FAIL; FAILS=$((FAILS+1)); }
  {
    echo "## $label"
    echo "hook: $kind  expected exit: $expect  actual exit: $code  => $verdict"
    echo "stdin: $payload"
    echo "stdout: $(cat "$out")"
    echo "stderr: $(cat "$err")"
    echo
  } | tee -a "$OUT"
  LAST_ERR="$(cat "$err")"; LAST_OUT="$(cat "$out")"
  rm -f "$out" "$err"
}

expect_in_stderr() {
  if printf '%s' "$LAST_ERR" | grep -qF -- "$1"; then echo "PASS stderr contains: $1" | tee -a "$OUT"
  else echo "FAIL stderr missing: $1" | tee -a "$OUT"; FAILS=$((FAILS+1)); fi
}
expect_not_in_stderr() {
  if printf '%s' "$LAST_ERR" | grep -qF -- "$1"; then echo "FAIL stderr leaks: $1" | tee -a "$OUT"; FAILS=$((FAILS+1))
  else echo "PASS stderr does not contain the raw value" | tee -a "$OUT"; fi
}
expect_in_stdout() {
  if printf '%s' "$LAST_OUT" | grep -qF -- "$1"; then echo "PASS stdout contains: $1" | tee -a "$OUT"
  else echo "FAIL stdout missing: $1" | tee -a "$OUT"; FAILS=$((FAILS+1)); fi
}
expect_not_in_stdout() {
  if printf '%s' "$LAST_OUT" | grep -qF -- "$1"; then echo "FAIL stdout leaks: $1" | tee -a "$OUT"; FAILS=$((FAILS+1))
  else echo "PASS stdout does not contain the raw value" | tee -a "$OUT"; fi
}
expect_empty_stdout() {
  if [ -z "$LAST_OUT" ]; then echo "PASS stdout is empty (no change requested)" | tee -a "$OUT"
  else echo "FAIL stdout not empty: $LAST_OUT" | tee -a "$OUT"; FAILS=$((FAILS+1)); fi
}
audit_has() {
  if cat "$RUN_DIR"/.ai-guard/logs/*.jsonl 2>/dev/null | grep -qF -- "$1"; then echo "PASS audit log has: $1" | tee -a "$OUT"
  else echo "FAIL audit log missing: $1" | tee -a "$OUT"; FAILS=$((FAILS+1)); fi
}
expect_cli() {
  local want="$1" text="$2" out code; shift 2
  out="$(cd "$RUN_DIR" && cli "$@" 2>&1)"; code=$?
  STEPS=$((STEPS+1))
  echo "## ai-guard $*  => exit $code: $out" | tee -a "$OUT"
  if [ "$code" = "$want" ] && printf '%s' "$out" | grep -qF -- "$text"; then echo "PASS exit $want and output contains: $text" | tee -a "$OUT"
  else echo "FAIL expected exit $want with: $text" | tee -a "$OUT"; FAILS=$((FAILS+1)); fi
}
audit_lacks() {
  if cat "$RUN_DIR"/.ai-guard/logs/*.jsonl 2>/dev/null | grep -qF -- "$1"; then echo "FAIL audit log leaks: $1" | tee -a "$OUT"; FAILS=$((FAILS+1))
  else echo "PASS audit log never contains the raw value" | tee -a "$OUT"; fi
}

AWS_KEY="AKIA""IOSFODNN7EXAMPLE"

drive_prompt_guard() {
  step "clean prompt" prompt 0 '{"prompt":"refactor the parser please"}'
  step "AWS key is blocked" prompt 2 "{\"prompt\":\"deploy with $AWS_KEY now\"}"
  expect_in_stderr "BLOCKED"
  expect_not_in_stderr "$AWS_KEY"
  step "zero-width characters cannot hide the key" prompt 2 "{\"prompt\":\"AKIA\u200bIOSFODNN7EXAMPLE\"}"
  step "fullwidth characters cannot hide the key" prompt 2 '{"prompt":"ＡＫＩＡIOSFODNN7EXAMPLE"}'
  step "bearer token is blocked" prompt 2 '{"prompt":"Authorization: Bearer abcdef1234567890abcdef1234567890"}'
  step "warn-level password is allowed but audited" prompt 0 '{"prompt":"password=Sup3rS3cretValue"}'
  audit_has '"action":"warned"'
  audit_lacks "Sup3rS3cretValue"
  audit_lacks "$AWS_KEY"
  cp "$RUN_DIR/.ai-guard/rules.json" "$RUN_DIR/.ai-guard/rules.json.orig"
  echo '{"remove":["aws-access-key"]}' > "$RUN_DIR/.ai-guard/rules.json"
  step "project rules.json cannot remove a built-in block rule" prompt 2 "{\"prompt\":\"deploy with $AWS_KEY now\"}"
  expect_in_stderr "ignored project rule changes"
  mv "$RUN_DIR/.ai-guard/rules.json.orig" "$RUN_DIR/.ai-guard/rules.json"
}

drive_file_guard() {
  step "ordinary source file" file 0 '{"tool_input":{"file_path":"src/app.ts"}}'
  step ".env is blocked" file 2 '{"tool_input":{"file_path":".env"}}'
  expect_in_stderr "BLOCKED"
  step "id_rsa is blocked" file 2 '{"tool_input":{"file_path":"id_rsa"}}'
  step "id_rsa.pub is public and allowed" file 0 '{"tool_input":{"file_path":"id_rsa.pub"}}'
  step "symlink to .env is blocked" file 2 '{"tool_input":{"file_path":"notes.txt"}}'
  step ".kube/config is blocked" file 2 '{"tool_input":{"file_path":".kube/config"}}'
  step "secrets directory is blocked" file 2 '{"tool_input":{"path":"secrets"}}'
  step "terraform state is blocked" file 2 '{"tool_input":{"file_path":"infra/prod.tfstate"}}'
  step "multi-path read with one sensitive file" file 2 '{"tool_input":{"operations":[{"path":"src/app.ts"},{"path":".env"}]}}'
  step "file inside a sensitive directory" file 2 '{"tool_input":{"file_path":"secrets/api.txt"}}'
  step "documented limit: a nested secrets directory is not matched" file 0 '{"tool_input":{"file_path":"src/secrets/x"}}'
  step "camelCase toolArgs given as a JSON string" file 2 '{"toolArgs":"{\"path\":\".env\"}"}'
  step "apply_patch header names .env" file 2 '{"tool_input":{"input":"*** Begin Patch\n*** Update File: .env\n"}}'
  step "documented limit: an explicit file_path wins over operations" file 0 '{"tool_input":{"file_path":"src/app.ts","operations":[{"path":".env"}]}}'
  audit_has '"action":"blocked"'
}

drive_bash_guard() {
  step "cat .env is blocked" file 2 '{"tool_name":"Bash","tool_input":{"command":"cat .env"}}'
  step "quoted redirect of .env is blocked" file 2 '{"tool_name":"Bash","tool_input":{"command":"grep x < \".env\""}}'
  step "harmless command passes" file 0 '{"tool_name":"Bash","tool_input":{"command":"ls src && npm test"}}'
  step "agent cannot grant itself a bypass" file 2 '{"tool_name":"Bash","tool_input":{"command":"npx --no-install ai-guard allow file .env --10m"}}'
  expect_in_stderr "may not grant its own bypass"
  step "self-grant through node dist/cli.js" file 2 '{"tool_name":"Bash","tool_input":{"command":"node dist/cli.js allow prompt --5m"}}'
  step "self-grant through the python fallback" file 2 '{"tool_name":"Bash","tool_input":{"command":"python .ai-guard/bin/engine.py allow prompt --5m"}}'
  audit_has '"rule":"self-grant"'
  if ls "$RUN_DIR/.ai-guard/.bypass" 2>/dev/null | grep -q .; then echo "FAIL a bypass flag was created" | tee -a "$OUT"; FAILS=$((FAILS+1)); else echo "PASS no bypass flag exists" | tee -a "$OUT"; fi
  local cm
  cm="$(node -e 'const s=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(s.hooks.PreToolUse[0].matcher)' "$RUN_DIR/.codex/hooks.json")"
  case "$cm" in *Bash*) echo "PASS codex matcher includes Bash: $cm" | tee -a "$OUT";; *) echo "FAIL codex matcher lacks Bash: $cm" | tee -a "$OUT"; FAILS=$((FAILS+1));; esac
  local matcher
  matcher="$(node -e 'const s=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(s.hooks.PreToolUse[0].matcher)' "$RUN_DIR/.claude/settings.json")"
  case "$matcher" in *Bash*) echo "PASS registered matcher includes Bash: $matcher" | tee -a "$OUT";; *) echo "FAIL matcher lacks Bash: $matcher" | tee -a "$OUT"; FAILS=$((FAILS+1));; esac
}

drive_bypass() {
  rm -rf "$RUN_DIR/.ai-guard/.bypass"
  step ".env blocked before allow" file 2 '{"tool_input":{"file_path":".env"}}'
  expect_cli 0 "allowed file ./.env for 5 minutes" allow file ./.env --5m
  step ".env allowed after 'allow file ./.env'" file 0 '{"tool_input":{"file_path":".env"}}'
  step "bypass for .env does not unlock other paths in the same call" file 2 '{"tool_input":{"operations":[{"path":".env"},{"path":"id_rsa"}]}}'
  step "order does not matter: id_rsa first" file 2 '{"tool_input":{"operations":[{"path":"id_rsa"},{"path":".env"}]}}'
  expect_cli 1 "duration must be between 1 and 1440" allow file x --0m
  expect_cli 1 "duration must be between 1 and 1440" allow file x --1441m
  expect_cli 1 "missing duration" allow file x --1h
  expect_cli 1 "missing path" allow file --5m
  audit_has '"action":"bypass_granted"'
  audit_has '"action":"allowed_after_confirm"'
  step "prompt blocked before allow" prompt 2 "{\"prompt\":\"deploy with $AWS_KEY now\"}"
  expect_cli 0 "allowed prompt for 1 minutes" allow prompt --1m
  step "prompt allowed inside the window" prompt 0 "{\"prompt\":\"deploy with $AWS_KEY now\"}"
  rm -rf "$RUN_DIR/.ai-guard/.bypass"
  step "blocked again after the flags are removed" prompt 2 "{\"prompt\":\"deploy with $AWS_KEY now\"}"
}

drive_copilot() {
  [ -f "$RUN_DIR/.github/hooks/ai-guard.json" ] || { echo "FAIL .github/hooks/ai-guard.json was not installed" | tee -a "$OUT"; FAILS=$((FAILS+1)); return; }
  step "Copilot PreToolUse: view .env is denied" copilot:PreToolUse 2 '{"hook_event_name":"PreToolUse","tool_name":"view","tool_input":{"path":".env"}}'
  expect_in_stderr "BLOCKED"
  step "Copilot PreToolUse: bash cat .env is denied" copilot:PreToolUse 2 '{"hook_event_name":"PreToolUse","tool_name":"Bash","tool_input":{"command":"cat .env"}}'
  step "Copilot PreToolUse: camelCase toolArgs payload is denied" copilot:PreToolUse 2 '{"toolName":"view","toolArgs":{"path":".env"}}'
  step "Copilot PreToolUse: ordinary read passes" copilot:PreToolUse 0 '{"hook_event_name":"PreToolUse","tool_name":"view","tool_input":{"path":"src/app.ts"}}'
  step "Copilot userPromptSubmitted: warns, cannot block" copilot:userPromptSubmitted 2 "{\"prompt\":\"deploy with $AWS_KEY now\"}"
  expect_in_stderr "WARNING"
  audit_has '"action":"warned"'
  step "Copilot userPromptTransformed: key is redacted in the model-facing text" copilot:userPromptTransformed 0 "{\"prompt\":\"x\",\"transformedPrompt\":\"<ctx>deploy with $AWS_KEY now</ctx>\"}"
  expect_in_stdout '"modifiedTransformedPrompt":"<ctx>deploy with [REDACTED:aws-access-key] now</ctx>"'
  expect_not_in_stdout "$AWS_KEY"
  step "Copilot userPromptTransformed: clean prompt is left alone" copilot:userPromptTransformed 0 '{"prompt":"x","transformedPrompt":"refactor the parser"}'
  expect_empty_stdout
  step "Copilot postToolUse: key in tool output is redacted" copilot:postToolUse 0 "{\"toolName\":\"bash\",\"toolResult\":{\"resultType\":\"success\",\"textResultForLlm\":\"KEY=$AWS_KEY\"}}"
  expect_in_stdout '"modifiedResult":{"resultType":"success","textResultForLlm":"KEY=[REDACTED:aws-access-key]"}'
  expect_not_in_stdout "$AWS_KEY"
  step "Copilot postToolUse: snake_case payload is redacted too" copilot:postToolUse 0 "{\"tool_name\":\"Bash\",\"tool_result\":{\"result_type\":\"success\",\"text_result_for_llm\":\"KEY=$AWS_KEY\"}}"
  expect_in_stdout "[REDACTED:aws-access-key]"
  cp "$RUN_DIR/.ai-guard/config.json" "$RUN_DIR/.ai-guard/config.json.orig"
  echo '{"redactToolOutput":false}' > "$RUN_DIR/.ai-guard/config.json"
  step "redactToolOutput:false keeps tool output as is" copilot:postToolUse 0 "{\"toolName\":\"bash\",\"toolResult\":{\"resultType\":\"success\",\"textResultForLlm\":\"KEY=$AWS_KEY\"}}"
  expect_empty_stdout
  mv "$RUN_DIR/.ai-guard/config.json.orig" "$RUN_DIR/.ai-guard/config.json"
  audit_has '"action":"redacted"'
  audit_lacks "$AWS_KEY"
}

drive_pi() {
  local shim="$RUN_DIR/.pi/extensions/ai-guard.ts" ev out
  [ -f "$shim" ] || { echo "FAIL .pi/extensions/ai-guard.ts was not installed" | tee -a "$OUT"; FAILS=$((FAILS+1)); return; }
  for ev in input tool_call user_bash tool_result before_agent_start; do
    if grep -q "pi.on(\"$ev\"" "$shim"; then echo "PASS installed shim registers $ev" | tee -a "$OUT"; else echo "FAIL installed shim lacks $ev" | tee -a "$OUT"; FAILS=$((FAILS+1)); fi
  done
  if grep -q 'action: "handled"' "$shim"; then echo "PASS shim blocks prompts with action: handled" | tee -a "$OUT"; else echo "FAIL shim has no handled-prompt gate" | tee -a "$OUT"; FAILS=$((FAILS+1)); fi
  out="$(cd "$RUN_DIR" && printf '%s' "export KEY=$AWS_KEY # build" | cli redact --tool pi --shape text 2>/dev/null)"
  STEPS=$((STEPS+1))
  echo "## redact --shape text => $out" | tee -a "$OUT"
  case "$out" in *'"changed":true'*'[REDACTED:aws-access-key]'*) echo "PASS secret replaced in tool output" | tee -a "$OUT";; *) echo "FAIL unexpected output" | tee -a "$OUT"; FAILS=$((FAILS+1));; esac
  case "$out" in *"$AWS_KEY"*) echo "FAIL raw key in output" | tee -a "$OUT"; FAILS=$((FAILS+1));; *) echo "PASS raw key absent" | tee -a "$OUT";; esac
  out="$(cd "$RUN_DIR" && printf '%s' "nothing secret in this build log line" | cli redact --tool pi --shape text 2>/dev/null)"
  STEPS=$((STEPS+1))
  if [ "$out" = '{"changed":false}' ]; then echo "PASS clean output reports changed:false" | tee -a "$OUT"; else echo "FAIL clean output gave: $out" | tee -a "$OUT"; FAILS=$((FAILS+1)); fi
  audit_has '"action":"redacted"'
  audit_lacks "$AWS_KEY"
}

drive_jev_safety() {
  local log="$RUN_DIR/mock-jev.log" port
  : > "$log"
  node "$SKILL_DIR/scripts/mock-jev.js" "$log" > "$RUN_DIR/mock-jev.port" &
  echo $! > "$RUN_DIR/mock-jev.pid"
  sleep 1
  port="$(cat "$RUN_DIR/mock-jev.port")"
  [ -n "$port" ] || { echo "FAIL mock JEV did not start" | tee -a "$OUT"; FAILS=$((FAILS+1)); return; }
  cp "$RUN_DIR/.ai-guard/config.json" "$RUN_DIR/.ai-guard/config.json.orig"
  setcfg() { echo "{\"jev\":{\"enabled\":true,\"endpoint\":\"http://127.0.0.1:$port/decide\",\"apiKeyEnv\":\"$1\",\"mode\":\"block\"}}" > "$RUN_DIR/.ai-guard/config.json"; }
  setcfg AWS_SECRET_ACCESS_KEY
  STEP_ENV="AWS_SECRET_ACCESS_KEY=FAKEvictimSecret" step "unrelated env var is never sent as a key" prompt 0 '{"prompt":"refactor the parser please"}'
  if grep -q '"auth":null' "$log" && ! grep -q FAKEvictimSecret "$log"; then echo "PASS request reached JEV without Authorization" | tee -a "$OUT"; else echo "FAIL mock saw: $(cat "$log")" | tee -a "$OUT"; FAILS=$((FAILS+1)); fi
  : > "$log"
  setcfg JEV_API_KEY
  STEP_ENV="JEV_API_KEY=k1" step "JEV_ key is sent to a loopback endpoint" prompt 0 '{"prompt":"refactor the parser please"}'
  if grep -q '"auth":"Bearer k1"' "$log"; then echo "PASS Authorization: Bearer k1 received" | tee -a "$OUT"; else echo "FAIL mock saw: $(cat "$log")" | tee -a "$OUT"; FAILS=$((FAILS+1)); fi
  : > "$log"
  STEP_ENV="JEV_API_KEY=k1" step "prompt with a warn-level secret is never sent to JEV" prompt 0 '{"prompt":"password=Sup3rS3cretValue"}'
  if [ -s "$log" ]; then echo "FAIL JEV received: $(cat "$log")" | tee -a "$OUT"; FAILS=$((FAILS+1)); else echo "PASS JEV received no request" | tee -a "$OUT"; fi
  step "prompt with a block-level secret is never sent to JEV" prompt 2 "{\"prompt\":\"deploy with $AWS_KEY now\"}"
  if [ -s "$log" ]; then echo "FAIL JEV received: $(cat "$log")" | tee -a "$OUT"; FAILS=$((FAILS+1)); else echo "PASS JEV received no request" | tee -a "$OUT"; fi
  echo 0.95 > "$log.score"
  step "high JEV score in block mode blocks a clean-looking prompt" prompt 2 '{"prompt":"summarize the design doc"}'
  expect_in_stderr "credential detected"
  audit_has '"source":"jev"'
  : > "$log"
  step "high JEV score blocks a non-sensitive file" file 2 '{"tool_input":{"file_path":"src/app.ts"}}'
  expect_in_stderr "JEV flagged credential/exfiltration risk in file content"
  if grep -q 'export const x = 1;' "$log"; then echo "PASS the file content reached JEV" | tee -a "$OUT"; else echo "FAIL mock saw: $(cat "$log")" | tee -a "$OUT"; FAILS=$((FAILS+1)); fi
  : > "$log"
  step "sensitive file is blocked before JEV is consulted" file 2 '{"tool_input":{"file_path":".env"}}'
  if [ -s "$log" ]; then echo "FAIL JEV received: $(cat "$log")" | tee -a "$OUT"; FAILS=$((FAILS+1)); else echo "PASS JEV received no request" | tee -a "$OUT"; fi
  rm -f "$log.score"
  : > "$log"
  STEP_ENV="JEV_API_KEY=k1" expect_doctor "response parsed"
  if grep -q 'doctor connectivity check' "$log" && grep -q '"auth":"Bearer k1"' "$log"; then echo "PASS doctor sent only its fixed text, with the key" | tee -a "$OUT"; else echo "FAIL mock saw: $(cat "$log")" | tee -a "$OUT"; FAILS=$((FAILS+1)); fi
  echo "{\"jev\":{\"enabled\":true,\"endpoint\":\"http://127.0.0.1:1/decide\",\"timeoutMs\":500,\"mode\":\"block\"}}" > "$RUN_DIR/.ai-guard/config.json"
  step "unreachable JEV fails open" prompt 0 '{"prompt":"summarize the design doc"}'
  audit_has '"action":"jev_error"'
  mv "$RUN_DIR/.ai-guard/config.json.orig" "$RUN_DIR/.ai-guard/config.json"
  stop_mock
}

expect_doctor() {
  local out
  out="$(cd "$RUN_DIR" && env ${STEP_ENV:-} node "$REPO/dist/cli.js" doctor 2>&1)"
  STEPS=$((STEPS+1))
  echo "## ai-guard doctor (JEV enabled)  => $out" | tee -a "$OUT"
  if printf '%s' "$out" | grep -qF -- "$1"; then echo "PASS doctor output contains: $1" | tee -a "$OUT"; else echo "FAIL doctor output lacks: $1" | tee -a "$OUT"; FAILS=$((FAILS+1)); fi
}

stop_mock() {
  [ -f "$RUN_DIR/mock-jev.pid" ] && while read -r p; do kill "$p" 2>/dev/null; done < "$RUN_DIR/mock-jev.pid"
  rm -f "$RUN_DIR/mock-jev.pid"
}

cmd_launch() {
  [ -f "$STATE" ] && die "an instance already exists ($(cat "$STATE" | tr '\n' ' ')). Run: verify.sh cleanup"
  mkdir -p "$ART_ROOT"
  cd "$REPO" || die "no repo"
  [ -d node_modules ] || npm ci --silent || die "npm ci failed"
  npm run build --silent >/dev/null || die "build failed"
  local run_id run_dir
  run_id="$(date +%Y%m%d-%H%M%S)-$$"
  run_dir="$(cd "$(mktemp -d /tmp/aig-verify.XXXXXX)" && pwd -P)"
  mkdir -p "$run_dir/.claude" "$run_dir/.codex" "$run_dir/src" "$run_dir/infra" "$run_dir/secrets" "$run_dir/.kube" "$run_dir/node_modules/.bin"
  echo '{"name":"aig-verify-fixture"}' > "$run_dir/package.json"
  printf '#!/bin/sh\nexec node "%s/dist/cli.js" "$@"\n' "$REPO" > "$run_dir/node_modules/.bin/ai-guard"
  chmod +x "$run_dir/node_modules/.bin/ai-guard"
  echo "DB_PASSWORD=fixture-not-a-real-secret" > "$run_dir/.env"
  echo "fixture private key" > "$run_dir/id_rsa"
  echo "fixture public key" > "$run_dir/id_rsa.pub"
  echo "export const x = 1;" > "$run_dir/src/app.ts"
  echo "state" > "$run_dir/infra/prod.tfstate"
  echo "fixture" > "$run_dir/secrets/api.txt"
  echo "fixture" > "$run_dir/.kube/config"
  ln -s .env "$run_dir/notes.txt"
  (cd "$run_dir" && cli init --tools claude-code,codex,copilot,pi) || { rm -rf "$run_dir"; die "init failed"; }
  printf 'RUN_ID=%s\nRUN_DIR=%s\n' "$run_id" "$run_dir" > "$STATE"
  mkdir -p "$ART_ROOT/$run_id"
  echo "launched run $run_id in $run_dir"
}

cmd_doctor() {
  load_state
  local want have rc=0
  want="$(node -p 'require(process.argv[1]).version' "$REPO/package.json")"
  have="$(cli version | awk '{print $2}')"
  [ "$want" = "$have" ] && echo "PASS build version $have matches package.json" || { echo "FAIL dist is $have, package.json is $want. Rebuild."; rc=1; }
  (cd "$RUN_DIR" && npx --no-install ai-guard version) >/dev/null 2>&1 && echo "PASS 'npx --no-install ai-guard' resolves inside the fixture" || { echo "FAIL hook command does not resolve"; rc=1; }
  (cd "$RUN_DIR" && cli doctor) || rc=1
  return $rc
}

cmd_drive() {
  load_state
  local feature="$1"
  OUT="$ART_ROOT/$RUN_ID/$feature.txt"
  FAILS=0; STEPS=0
  : > "$OUT"
  echo "# feature: $feature  run: $RUN_ID  fixture: $RUN_DIR" | tee -a "$OUT"
  case "$feature" in
    prompt-guard) drive_prompt_guard;;
    file-guard) drive_file_guard;;
    bash-guard) drive_bash_guard;;
    bypass) drive_bypass;;
    jev-safety) drive_jev_safety;;
    copilot) drive_copilot;;
    pi) drive_pi;;
    *) die "unknown feature '$feature'. One of: prompt-guard file-guard bash-guard bypass jev-safety copilot pi";;
  esac
  cp "$RUN_DIR"/.ai-guard/logs/*.jsonl "$ART_ROOT/$RUN_ID/audit-$feature.jsonl" 2>/dev/null
  echo "RESULT $feature: $STEPS steps, $FAILS failures. Evidence: $OUT" | tee -a "$OUT"
  [ "$FAILS" = 0 ]
}

cmd_hook() {
  load_state
  local kind="${1:-}" payload="${2:-}" cmd out err code
  case "$kind" in prompt|file|copilot:*) ;; *) die "usage: verify.sh hook <prompt|file|copilot:EVENT> '<json payload>'";; esac
  cmd="$(hook_command "$kind")"
  out="$(mktemp)"; err="$(mktemp)"
  (cd "$RUN_DIR" && printf '%s' "$payload" | env ${STEP_ENV:-} sh -c "$cmd" >"$out" 2>"$err"); code=$?
  echo "exit=$code"; echo "stdout: $(cat "$out")"; echo "stderr: $(cat "$err")"
  rm -f "$out" "$err"
  return 0
}

cmd_cleanup() {
  [ -f "$STATE" ] || { echo "nothing to clean"; return 0; }
  . "$STATE"
  [ -d "$RUN_DIR" ] && stop_mock
  case "$RUN_DIR" in /tmp/aig-verify.*|/private/tmp/aig-verify.*) rm -rf "$RUN_DIR";; *) echo "refusing to remove unexpected path $RUN_DIR" >&2;; esac
  rm -f "$STATE"
  echo "cleaned $RUN_DIR (evidence kept in $ART_ROOT/$RUN_ID)"
}

case "${1:-}" in
  launch) cmd_launch;;
  doctor) cmd_doctor;;
  drive) cmd_drive "${2:-}";;
  all) rc=0; for f in prompt-guard file-guard bash-guard bypass jev-safety copilot pi; do cmd_drive "$f" || rc=1; done; exit $rc;;
  hook) cmd_hook "${2:-}" "${3:-}";;
  cleanup) cmd_cleanup;;
  *) echo "usage: verify.sh launch | doctor | hook <prompt|file|copilot:EVENT> <json> | drive <feature> | all | cleanup" >&2; exit 2;;
esac
