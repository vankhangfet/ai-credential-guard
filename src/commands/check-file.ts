import { isAbsolute, join } from "node:path";
import { existsSync, readFileSync, statSync } from "node:fs";
import { findProjectRoot } from "../root";
import { loadConfig } from "../engine/loader";
import { isSensitivePath } from "../engine/paths";
import { candidateRels } from "../engine/relpath";
import { scanWithJev, jevCacheFile } from "../engine/jev";
import { appendAuditEvent, logJevCall } from "../audit/log";
import { hasValidBypass } from "../bypass/store";
import { flagValue } from "../util/argv";

const PATCH_FILE_RE = /\*\*\* (?:Update|Add|Delete) File: ([^\n]+)/g;

function containersOf(j: any): Record<string, unknown>[] {
  return [j?.tool_input, j?.toolArgs, j?.data, j?.triggerData]
    .map((c) => {
      if (typeof c === "string") {
        try { return JSON.parse(c); } catch { return undefined; }
      }
      return c;
    })
    .filter((c): c is Record<string, unknown> => c !== null && typeof c === "object" && !Array.isArray(c));
}

const PATCH_MARKER = "*** Begin Patch";
const SELF_GRANT_RE = /(?:ai-guard|engine\.py|cli\.js)\s+(?:--\S+\s+)*allow\b/;
const MAX_COMMAND_TOKENS = 200;

function commandOf(input: string): string | undefined {
  const s = input.trim();
  if (!s.startsWith("{")) return undefined;
  try {
    const c = containersOf(JSON.parse(s)).map((o) => o.command).find((v) => typeof v === "string") as string | undefined;
    return c && !c.includes(PATCH_MARKER) ? c : undefined;
  } catch { return undefined; }
}

function commandTokens(command: string): string[] {
  return [...new Set(command.split(/[\s;&|<>()'"`=,]+/).filter(Boolean))].slice(0, MAX_COMMAND_TOKENS);
}

function extractPathCandidates(argv: string[], input: string): string[] {
  const flagVals = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) flagVals.add(argv[i + 1]);
  }
  const positional = argv.filter((a) => !a.startsWith("--") && !flagVals.has(a));
  if (positional.length) return [positional[positional.length - 1]];
  const s = input.trim();
  if (!s.startsWith("{")) return [];
  try {
    const j = JSON.parse(s);
    const containers = containersOf(j);
    const p = containers
      .flatMap((c) => [c.file_path, c.notebook_path, c.filePath, c.path])
      .find((v) => typeof v === "string") ?? (typeof j?.path === "string" ? j.path : undefined);
    if (typeof p === "string") return [p];
    const multi: string[] = [];
    for (const c of containers) {
      for (const key of ["operations", "ops"]) {
        const ops = c[key];
        if (Array.isArray(ops)) {
          for (const op of ops) {
            const q = (op as Record<string, unknown> | null)?.path ?? (op as Record<string, unknown> | null)?.file_path ?? (op as Record<string, unknown> | null)?.filePath;
            if (typeof q === "string" && q) multi.push(q);
          }
        }
      }
      for (const key of ["paths", "file_paths", "filePaths"]) {
        const arr = c[key];
        if (Array.isArray(arr)) for (const q of arr) if (typeof q === "string" && q) multi.push(q);
      }
    }
    if (multi.length) return multi;
    const ti = j?.tool_input ?? {};
    const out: string[] = [];
    for (const key of ["input", "command", "patch"]) {
      const v = ti[key] ?? j?.[key];
      if (typeof v === "string") {
        let m: RegExpExecArray | null;
        PATCH_FILE_RE.lastIndex = 0;
        while ((m = PATCH_FILE_RE.exec(v)) !== null) {
          const t = m[1].trim();
          if (t) out.push(t);
        }
      }
    }
    if (out.length) return out;
    const command = commandOf(input);
    return command ? commandTokens(command) : [];
  } catch { return []; }
}

export async function checkFile(argv: string[], input: string): Promise<number> {
  const rootArg = flagValue(argv, "--root");
  const root = rootArg !== undefined ? rootArg : process.cwd();
  const tool = flagValue(argv, "--tool") ?? "unknown";
  const projectRoot = findProjectRoot(root);
  if (!projectRoot) return 0;
  const command = commandOf(input);
  if (command && SELF_GRANT_RE.test(command)) {
    appendAuditEvent(projectRoot, { ts: new Date().toISOString(), tool, event: "file", action: "blocked", rule: "self-grant" });
    process.stderr.write("ai-guard: BLOCKED — an AI tool may not grant its own bypass. Run `ai-guard allow` yourself in a terminal.\n");
    return 2;
  }
  const candidates = extractPathCandidates(argv, input);
  if (candidates.length === 0) return 0;
  const cfg = loadConfig(projectRoot);
  const jevCandidates: string[] = [];
  for (const raw of candidates) {
    const rels = candidateRels(projectRoot, raw);
    const rel = rels.find((r) => isSensitivePath(r, cfg.sensitivePaths ?? []));
    if (rel === undefined) {
      jevCandidates.push(rels[0]);
      continue;
    }
    if (hasValidBypass(projectRoot, "file", rel)) {
      appendAuditEvent(projectRoot, { ts: new Date().toISOString(), tool, event: "file", action: "allowed_after_confirm", path: rel });
      continue;
    }
    appendAuditEvent(projectRoot, { ts: new Date().toISOString(), tool, event: "file", action: "blocked", path: rel });
    process.stderr.write(
      [
        "ai-guard: BLOCKED — sensitive file (AI not allowed to read/write).",
        `  • Path: ${rel}`,
        "If you INTENTIONALLY want to allow this file, run:",
        `  npx ai-guard allow file ${rel} --10m`,
      ].join("\n") + "\n"
    );
    return 2;
  }
  if (cfg.jev?.enabled) {
    const jevCode = await scanCandidatesWithJev(projectRoot, tool, jevCandidates, cfg);
    if (jevCode !== 0) return jevCode;
  }
  return 0;
}

const JEV_MAX_FILE_BYTES = 256 * 1024;
async function scanCandidatesWithJev(projectRoot: string, tool: string, rels: string[], cfg: ReturnType<typeof loadConfig>): Promise<number> {
  for (const rel of rels) {
    const abs = isAbsolute(rel) ? rel : join(projectRoot, rel);
    let content = "";
    try {
      if (!existsSync(abs)) continue;
      const st = statSync(abs);
      if (!st.isFile() || st.size === 0 || st.size > JEV_MAX_FILE_BYTES) continue;
      content = readFileSync(abs, "utf8");
    } catch {
      continue;
    }
    const findings = await scanWithJev(content, cfg.jev, undefined, (info) => logJevCall(projectRoot, tool, "file", cfg.jev, info, rel), { cacheFile: jevCacheFile(projectRoot) });
    if (!findings.length) continue;
    const block = findings.find((f) => f.severity === "block");
    const first = block ?? findings[0];
    const score = parseJevScore(first.description);
    const nowISO = new Date().toISOString();
    if (block) {
      if (hasValidBypass(projectRoot, "file", rel)) {
        appendAuditEvent(projectRoot, { ts: nowISO, tool, event: "file", action: "allowed_after_confirm", path: rel, rule: first.ruleId, source: "jev", score });
        continue;
      }
      appendAuditEvent(projectRoot, { ts: nowISO, tool, event: "file", action: "blocked", path: rel, rule: first.ruleId, source: "jev", score });
      process.stderr.write(
        [
          "ai-guard: BLOCKED — JEV flagged credential/exfiltration risk in file content.",
          `  • Path: ${rel}`,
          `  • ${first.ruleId}: ${first.description}`,
          "If you INTENTIONALLY want to allow this file, run:",
          `  npx ai-guard allow file ${rel} --10m`,
        ].join("\n") + "\n"
      );
      return 2;
    }
    appendAuditEvent(projectRoot, { ts: nowISO, tool, event: "file", action: "warned", path: rel, rule: first.ruleId, source: "jev", score });
  }
  return 0;
}

function parseJevScore(description: string): number | undefined {
  const m = description.match(/\((\d{1,3})% confidence\)/);
  return m ? Math.max(0, Math.min(1, Number(m[1]) / 100)) : undefined;
}
