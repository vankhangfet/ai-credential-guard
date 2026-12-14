import type { CompiledRule } from "../types";
import { normalizeForScan } from "./scanner";

export interface Redaction {
  text: string;
  rules: string[];
  count: number;
}

export function redactText(raw: string, rules: CompiledRule[]): Redaction {
  let out = normalizeForScan(raw);
  const hit = new Set<string>();
  let count = 0;
  for (const rule of rules) {
    if (rule.severity !== "block" || !rule.re) continue;
    const flags = rule.re.flags.includes("g") ? rule.re.flags : rule.re.flags + "g";
    out = out.replace(new RegExp(rule.re.source, flags), (match) => {
      if (!match) return match;
      hit.add(rule.id);
      count++;
      return `[REDACTED:${rule.id}]`;
    });
  }
  return count ? { text: out, rules: [...hit], count } : { text: raw, rules: [], count: 0 };
}
