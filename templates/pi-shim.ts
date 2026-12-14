// ai-guard shim for Pi — forwards prompts, tool calls, `!` commands and tool output to the shared ai-guard CLI.
// Verified against earendil-works/pi (github.com/badlogic/pi-mono) @ main, packages/coding-agent/docs/extensions.md:
//   - project extensions live in .pi/extensions/ and load only after the project is trusted; entry = default-export
//     factory `export default function (pi: ExtensionAPI)`.
//   - input: { text, source } — fires before skill/template expansion. Returning { action: "handled" } skips the agent,
//     so this is a real prompt gate. { action: "continue" } passes the text through.
//   - tool_call: { toolName, input } — return { block: true, reason } blocks the call. read/edit/write pass the target
//     as input.path; bash passes input.command.
//   - user_bash: { command, excludeFromContext } — fires for `!cmd` / `!!cmd`. Returning { result } records a result
//     without running the command. `!cmd` output goes into the model context, `!!cmd` output does not.
//   - tool_result: { toolName, content[] } — returning { content } replaces the result the model sees.
//   - before_agent_start: { prompt } — no block result in the types; kept only as a fallback for Pi versions
//     that have no `input` event.
// Runs under Bun/node (Pi loads TS directly) — node:child_process is supported.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, join } from "node:path";

// Fast-path: the npm package is named `ai-credential-guard` (bin `ai-guard`). Bug <=1.1.0: only checked
// `node_modules/ai-guard/...` (OLD name) -> a local install never matched, every check cost
// npx ~6s/call (Windows). Fix: check the NEW name first (plugin-dir + cwd), keep the old name as a legacy
// fallback for alias installs (the package was never published under the name ai-guard).
// NOTE on bases: the plugin-dir base only works under Bun (opencode); under pi's jiti loader (import.meta.dir undefined) that base is inert — the cwd base is the effective one.
// Runtime guard (mirror opencode-shim v3): only use process.execPath when its basename is a JS runtime
// (node|bun|deno) — avoids the case where the host is a compiled executable (execPath points to itself);
// in that case try Bun.which, otherwise npx fallback.
function resolveCmd(): { cmd: string; prefix: string[] } {
  let runtime: string | undefined = /node|bun|deno/i.test(basename(process.execPath)) ? process.execPath : undefined;
  if (!runtime) {
    const bun = (globalThis as any).Bun;
    if (bun?.which) runtime = bun.which("node") ?? bun.which("bun") ?? undefined;
  }
  const pluginDir = (import.meta as any).dir; // Bun/vitest: dir of this file; plain node ESM: undefined
  const bases = [typeof pluginDir === "string" ? join(pluginDir, "..", "..") : "", process.cwd()];
  if (runtime) {
    for (const base of bases) {
      if (!base) continue;
      for (const name of ["ai-credential-guard", "ai-guard"]) {
        const p = join(base, "node_modules", name, "dist", "cli.js");
        if (existsSync(p)) return { cmd: runtime, prefix: [p] };
      }
    }
  }
  return process.platform === "win32"
    ? { cmd: "npx.cmd", prefix: ["--no-install", "ai-guard"] }
    : { cmd: "npx", prefix: ["--no-install", "ai-guard"] };
}

// Spawns the shared CLI (via the execPath fast-path or npx fallback):
//   ai-guard check-file --tool <tool> <path>   (tool-side)
//   ai-guard check-prompt --tool <tool>        (prompt-side)
// Exit code 2 = blocked -> throw so the caller blocks via the mechanism of the corresponding event.
// SECURITY: the win32 npx.cmd fallback runs through cmd.exe (shell:true) — Node does NOT quote each arg
// when shell:true, so args from the payload (path/--root) containing metachars (&, |, >...) would be
// EXECUTED by cmd.exe (command injection). Build ONE pre-quoted command string: the command token (index 0) stays BARE —
// quoting "npx.cmd" breaks the batch wrapper's self-location (npm uses %~dp0); the remaining args are
// double-quoted + have `"` and `%` stripped (also blocks %VAR% expansion inside quotes) -> metachars become
// literal characters in the arg.
function run(args: string[], input?: string): { status: number | null; stdout: string; stderr: string; error?: Error } {
  const { cmd, prefix } = resolveCmd();
  const viaShell = process.platform === "win32" && cmd.endsWith(".cmd");
  const line = [cmd, ...prefix, ...args]
    .map((a, i) => (i === 0 ? String(a) : '"' + String(a).replace(/["%]/g, "") + '"'))
    .join(" ");
  const r = viaShell
    ? spawnSync(line, {
        input: input ?? "",
        encoding: "utf8",
        timeout: 10_000,
        shell: true,
      })
    : spawnSync(cmd, [...prefix, ...args], {
        input: input ?? "",
        encoding: "utf8",
        timeout: 10_000,
      });
  return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "", error: r.error };
}

function guard(args: string[], input?: string): void {
  const r = run(args, input);
  if (r.error) {
    // fail-open with an audible echo: do not block the workflow, but it must be visible
    console.error("ai-guard: engine failed to run (" + r.error.message + ") — SKIPPING check (fail-open)");
    return;
  }
  if (r.status === 2) throw new Error((r.stderr || "ai-guard: blocked").trim());
  if (r.status !== 0) {
    // engine crash / resolution fail — fail-open but it MUST be visible
    console.error("ai-guard: engine exited " + r.status + " — " + r.stderr.trim());
    return;
  }
}

// Redacts block-level secrets from a piece of tool output. Returns the redacted text, or null when nothing changed
// or the engine could not run (fail-open: the original output is kept).
const MIN_REDACT_CHARS = 20;
const MAX_REDACT_CHARS = 1_000_000;
function redact(text: string): string | null {
  if (text.length < MIN_REDACT_CHARS || text.length > MAX_REDACT_CHARS) return null;
  const r = run(["redact", "--tool", "pi", "--shape", "text"], text);
  if (r.error || r.status !== 0) return null;
  try {
    const out = JSON.parse(r.stdout);
    return out?.changed === true && typeof out.text === "string" ? out.text : null;
  } catch {
    return null;
  }
}

const reasonOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

// Extension shape per docs: file exports a default factory receiving ExtensionAPI.
// Left untyped on purpose — the template must run standalone without a dependency
// on the @earendil-works/pi-coding-agent package.
export default function (pi: any) {
  // Once the `input` gate has run, `before_agent_start` would only re-scan the same (now expanded) text.
  let inputGateActive = false;

  // Real prompt gate: "handled" skips the agent, so a blocked prompt never reaches the model.
  pi.on("input", async (event: any, ctx: any) => {
    inputGateActive = true;
    const text: string = typeof event?.text === "string" ? event.text : "";
    if (!text.trim()) return { action: "continue" };
    try {
      guard(["check-prompt", "--tool", "pi"], text);
    } catch (e) {
      const reason = reasonOf(e);
      if (ctx?.hasUI && typeof ctx?.ui?.notify === "function") ctx.ui.notify(reason, "error");
      else console.error(reason);
      return { action: "handled" };
    }
    return { action: "continue" };
  });

  // event.toolName = "read" | "edit" | "write" | "bash" | ... ; event.input = tool args (mutable).
  // File tools pass the target as input.path (verified tool schemas); fallbacks cover aliases.
  pi.on("tool_call", async (event: any) => {
    const args = event?.input ?? {};
    const path: unknown = args.path ?? args.filePath ?? args.file;
    if (typeof path === "string" && path) {
      try {
        guard(
          ["check-file", "--tool", "pi", path],
          JSON.stringify({ tool: event?.toolName ?? "pi", path, op: "read" }),
        );
      } catch (e) {
        // Blocked (exit 2) -> block the tool via Pi's official ToolCallEventResult.
        return { block: true, reason: reasonOf(e) };
      }
    } else if (typeof args.command === "string" && args.command) {
      try {
        guard(["check-file", "--tool", "pi"], JSON.stringify({ tool_input: { command: args.command } }));
      } catch (e) {
        return { block: true, reason: reasonOf(e) };
      }
    }
    return undefined;
  });

  // `!cmd` puts the command output into the model context (`!!cmd` does not), so `!cat .env` is a leak path.
  pi.on("user_bash", async (event: any) => {
    const command: string = typeof event?.command === "string" ? event.command : "";
    if (!command || event?.excludeFromContext) return undefined;
    try {
      guard(["check-file", "--tool", "pi"], JSON.stringify({ tool_input: { command } }));
    } catch (e) {
      return { result: { output: reasonOf(e), exitCode: 1, cancelled: false, truncated: false } };
    }
    return undefined;
  });

  // Secrets that show up in tool output (a file the path gate did not know, a command's stdout) are replaced
  // with [REDACTED:<rule>] before the model sees them. Opt out with "redactToolOutput": false in config.json.
  pi.on("tool_result", async (event: any) => {
    if (!Array.isArray(event?.content)) return undefined;
    let changed = false;
    const content = event.content.map((part: any) => {
      if (part?.type !== "text" || typeof part.text !== "string") return part;
      const text = redact(part.text);
      if (text === null) return part;
      changed = true;
      return { ...part, text };
    });
    return changed ? { content } : undefined;
  });

  // Fallback for Pi versions without the `input` event. The type has no block result, so a throw is best-effort.
  pi.on("before_agent_start", async (event: any) => {
    if (inputGateActive) return;
    const text: string = typeof event?.prompt === "string" ? event.prompt : "";
    if (text.trim()) guard(["check-prompt", "--tool", "pi"], text);
  });
}
