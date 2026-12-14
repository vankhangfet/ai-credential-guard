import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { AdapterBase, InstallOptions, InstallResult } from "./types";
import { MARKER } from "../util/json-config";
import { appendMarkedSection, templatePath } from "./hooks-json";

export interface ShimAdapterSpec {
  id: string;
  label: string;
  detectDir: string;
  shimRelPath: string;
  shimTemplate: string;
  instructionsFile?: string;
  instructionsTemplates: string[];
}

export function makeShimAdapter(spec: ShimAdapterSpec): AdapterBase {
  const shimFile = join(...spec.shimRelPath.split("/"));
  const templateCandidates = (name: string) => [
    join(__dirname, "..", "..", "templates", name),
    join(__dirname, "..", "..", "..", "templates", name),
  ];
  return {
    id: spec.id,
    label: spec.label,
    detect: (root) => existsSync(join(root, spec.detectDir)),
    install(root: string, opts: InstallOptions): InstallResult {
      try {
        const shim = readFileSync(templatePath(...templateCandidates(spec.shimTemplate)), "utf8");
        const instrFile = spec.instructionsFile;
        let instruction: string | null = null;
        if (opts.instructions && instrFile) {
          instruction = appendMarkedSection(
            join(root, instrFile),
            readFileSync(templatePath(...spec.instructionsTemplates.flatMap(templateCandidates)), "utf8"),
          );
        }
        const dest = join(root, shimFile);
        mkdirSync(dirname(dest), { recursive: true });
        writeFileSync(dest, shim);
        if (instruction !== null && instrFile) writeFileSync(join(root, instrFile), instruction);
        return { adapter: spec.id, ok: true, detail: `shim ${shimFile} installed` };
      } catch (e) {
        return { adapter: spec.id, ok: false, detail: String(e) };
      }
    },
    uninstall(root: string): InstallResult {
      try {
        const dest = join(root, shimFile);
        if (!existsSync(dest)) return { adapter: spec.id, ok: true, detail: "no shim — nothing to remove" };
        if (!readFileSync(dest, "utf8").includes(MARKER)) {
          return { adapter: spec.id, ok: true, detail: "file does not belong to ai-guard — not removing" };
        }
        rmSync(dest);
        return { adapter: spec.id, ok: true, detail: `ai-guard shim removed (${spec.instructionsFile ?? "AGENTS.md"} kept)` };
      } catch (e) {
        return { adapter: spec.id, ok: false, detail: String(e) };
      }
    },
    doctor(root: string) {
      const dest = join(root, shimFile);
      if (!existsSync(dest)) return { ok: false, detail: `missing shim ${shimFile}` };
      const ok = readFileSync(dest, "utf8").includes(MARKER);
      return { ok, detail: ok ? "shim installed" : `${shimFile} exists but does not belong to ai-guard` };
    },
  };
}
