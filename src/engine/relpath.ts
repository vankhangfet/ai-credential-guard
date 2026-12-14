import { realpathSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import { normalizePath } from "./paths";

export function candidateRels(projectRoot: string, raw: string): string[] {
  const abs = isAbsolute(raw) ? raw : join(projectRoot, raw);
  const lexical = normalizePath(relative(projectRoot, abs) || raw);
  const rels = [lexical];
  try {
    const real = normalizePath(relative(realpathSync(projectRoot), realpathSync(abs)) || raw);
    if (real !== lexical) rels.push(real);
  } catch {}
  return rels;
}
