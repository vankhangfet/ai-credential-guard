import { existsSync, readFileSync } from "node:fs";
import { MARKER } from "../util/json-config";

export interface HookEntry {
  matcher?: string;
  hooks?: Array<{ type: string; command: string }>;
}

export const SECTION_MARKER = "<!-- ai-guard:start -->";

export function entriesWithMarker(list: HookEntry[] | undefined, cmdPart: string): boolean {
  return !!list?.some((e) => (e.hooks ?? []).some((h) => h.command.includes(MARKER) && h.command.includes(cmdPart)));
}

export function upsertMarkerEntry(list: HookEntry[], cmdPart: string, entry: HookEntry): void {
  for (let i = list.length - 1; i >= 0; i--) {
    if (entriesWithMarker([list[i]], cmdPart)) list.splice(i, 1);
  }
  list.push(entry);
}

export function stripMarkerEntries(list: HookEntry[]): HookEntry[] {
  return list.filter((e) => !(e.hooks ?? []).some((h) => h.command.includes(MARKER)));
}

export function appendMarkedSection(file: string, section: string, marker: string = SECTION_MARKER): string | null {
  const current = existsSync(file) ? readFileSync(file, "utf8") : "";
  if (current.includes(marker)) return null;
  return current + (current && !current.endsWith("\n") ? "\n" : "") + section;
}

const SECTION_END = "<!-- ai-guard:end -->";

export function removeMarkedSection(file: string, marker: string = SECTION_MARKER): string | null {
  if (!existsSync(file)) return null;
  const content = readFileSync(file, "utf8");
  const start = content.indexOf(marker);
  if (start < 0) return null;
  let end = content.indexOf(SECTION_END, start);
  end = end < 0 ? content.length : end + SECTION_END.length;
  return (content.slice(0, start) + content.slice(end)).trim();
}

export function templatePath(...candidates: string[]): string {
  for (const c of candidates) if (existsSync(c)) return c;
  return candidates[candidates.length - 1];
}
