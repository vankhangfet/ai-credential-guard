import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { AiGuardConfig, CompiledRule, JevConfig, ProjectRules, Rule, Severity } from "../types";
import { builtInRules, compileRules } from "./rules";
import { DEFAULT_SENSITIVE_PATHS } from "./paths";

function readJsonSafe(path: string): unknown {
  try {
    if (!existsSync(path)) return null;
    const content = readFileSync(path, "utf8");
    return JSON.parse(content.charCodeAt(0) === 0xfeff ? content.slice(1) : content);
  } catch {
    return null;
  }
}

export function loadRules(projectRoot: string): CompiledRule[] {
  const raw = readJsonSafe(join(projectRoot, ".ai-guard", "rules.json")) as ProjectRules | null;
  let rules: Rule[] = [...builtInRules];
  if (raw) {
    const locked = process.env.AI_GUARD_ALLOW_RULE_REMOVAL === "1"
      ? new Set<string>()
      : new Set(builtInRules.filter((r) => r.severity === "block").map((r) => r.id));
    const ignored = new Set<string>();
    if (Array.isArray(raw.remove)) {
      for (const id of raw.remove) if (locked.has(id)) ignored.add(id);
      const gone = new Set(raw.remove.filter((id) => !locked.has(id)));
      rules = rules.filter((r) => !gone.has(r.id));
    }
    if (Array.isArray(raw.add)) {
      const adds = raw.add.filter((r) => r && typeof r.id === "string" && typeof r.pattern === "string" && (r.severity === "block" || r.severity === "warn") && typeof r.description === "string");
      for (const a of adds) {
        if (locked.has(a.id)) { ignored.add(a.id); continue; }
        rules = rules.some((r) => r.id === a.id) ? rules.map((r) => (r.id === a.id ? a : r)) : [...rules, a];
      }
    }
    const ov = raw.override;
    if (ov) {
      rules = rules.map((r) => {
        const sev = ov[r.id]?.severity;
        if (sev !== "block" && sev !== "warn") return r;
        if (locked.has(r.id) && sev !== "block") { ignored.add(r.id); return r; }
        return { ...r, severity: sev };
      });
    }
    if (ignored.size) {
      process.stderr.write(`ai-guard: ignored project rule changes that weaken built-in block rules (${[...ignored].join(", ")}). Set AI_GUARD_ALLOW_RULE_REMOVAL=1 in your own environment to allow this.\n`);
    }
  }
  return compileRules(rules).filter((r) => (r.pattern === "" ? true : !!r.re));
}

export function loadConfig(projectRoot: string): AiGuardConfig {
  const cfg = (readJsonSafe(join(projectRoot, ".ai-guard", "config.json")) ?? {}) as AiGuardConfig;
  return {
    sensitivePaths: Array.isArray(cfg.sensitivePaths) && cfg.sensitivePaths.length ? cfg.sensitivePaths : DEFAULT_SENSITIVE_PATHS,
    genericSecret: cfg.genericSecret ?? true,
    highEntropy: cfg.highEntropy ?? true,
    redactToolOutput: cfg.redactToolOutput ?? true,
    jev: normalizeJevConfig(cfg.jev),
  };
}

function normalizeJevConfig(j: JevConfig | undefined): JevConfig {
  if (!j || typeof j !== "object") return { enabled: false };
  const endpoint = typeof j.endpoint === "string" ? j.endpoint.trim() : "";
  const enabled = j.enabled === true && endpoint.length > 0;
  const threshold = typeof j.threshold === "number" && j.threshold >= 0 && j.threshold <= 1 ? j.threshold : 0.8;
  const timeoutMs = typeof j.timeoutMs === "number" && j.timeoutMs > 0 ? Math.min(j.timeoutMs, 30000) : 5000;
  const mode: Severity = j.mode === "block" ? "block" : "warn";
  return {
    enabled,
    endpoint: endpoint || undefined,
    apiKeyEnv: typeof j.apiKeyEnv === "string" && j.apiKeyEnv.trim() ? j.apiKeyEnv.trim() : "JEV_API_KEY",
    model: typeof j.model === "string" && j.model.trim() ? j.model.trim() : undefined,
    mode,
    threshold,
    timeoutMs,
    questionType: j.questionType === "choice" ? "choice" : "noul",
  };
}
