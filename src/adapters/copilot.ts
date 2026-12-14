import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { AdapterBase, InstallOptions, InstallResult } from "./types";
import { MARKER } from "../util/json-config";
import { appendMarkedSection, removeMarkedSection, SECTION_MARKER, templatePath } from "./hooks-json";

const HOOK_REL = join(".github", "hooks", "ai-guard.json");
const INSTR_REL = join(".github", "copilot-instructions.md");

const REGISTER_HOOK = true;

const HOOK_BODY =
  JSON.stringify(
    {
      version: 1,
      hooks: {
        PreToolUse: [
          { type: "command", command: "npx --no-install ai-guard check-file --tool copilot", timeoutSec: 30 },
        ],
        userPromptSubmitted: [
          { type: "command", command: "npx --no-install ai-guard check-prompt --tool copilot --warn-only", timeoutSec: 30 },
        ],
        userPromptTransformed: [
          { type: "command", command: "npx --no-install ai-guard redact --tool copilot --shape copilot-prompt", timeoutSec: 30 },
        ],
        postToolUse: [
          { type: "command", command: "npx --no-install ai-guard redact --tool copilot --shape copilot-tool", timeoutSec: 30 },
        ],
      },
    },
    null,
    2,
  ) + "\n";

export const copilotAdapter: AdapterBase = {
  id: "copilot",
  label: "GitHub Copilot (VS Code + CLI)",
  detect: (root) =>
    existsSync(join(root, ".vscode")) ||
    existsSync(join(root, ".github", "copilot")) ||
    existsSync(join(root, ".github", "copilot-instructions.md")) ||
    (existsSync(join(root, HOOK_REL)) && readFileSync(join(root, HOOK_REL), "utf8").includes(MARKER)) ||
    (existsSync(join(root, INSTR_REL)) && readFileSync(join(root, INSTR_REL), "utf8").includes(SECTION_MARKER)),
  install(root: string, opts: InstallOptions): InstallResult {
    try {
      const hookPath = join(root, HOOK_REL);
      if (REGISTER_HOOK && existsSync(hookPath) && !readFileSync(hookPath, "utf8").includes(MARKER)) {
        return { adapter: "copilot", ok: false, detail: `${HOOK_REL} exists but does not belong to ai-guard — not overwriting` };
      }
      const instruction = opts.instructions
        ? appendMarkedSection(
            join(root, INSTR_REL),
            readFileSync(templatePath(
              join(__dirname, "..", "..", "templates", "copilot-instructions-main.md"),
              join(__dirname, "..", "..", "..", "templates", "copilot-instructions-main.md"),
            ), "utf8"),
          )
        : null;
      if (REGISTER_HOOK) {
        mkdirSync(dirname(hookPath), { recursive: true });
        writeFileSync(hookPath, HOOK_BODY);
      }
      if (instruction !== null) {
        mkdirSync(dirname(join(root, INSTR_REL)), { recursive: true });
        writeFileSync(join(root, INSTR_REL), instruction);
      }
      return {
        adapter: "copilot",
        ok: true,
        detail: REGISTER_HOOK
          ? `hooks PreToolUse (blocks), userPromptSubmitted (warns; Copilot cannot block prompts), userPromptTransformed + postToolUse (redact secrets before the model sees them) in ${HOOK_REL} (VS Code agent mode + Copilot CLI) + education layer ${INSTR_REL}`
          : `education layer ${INSTR_REL} — prompt side cannot be blocked (platform limitation)`,
      };
    } catch (e) {
      return { adapter: "copilot", ok: false, detail: String(e) };
    }
  },
  uninstall(root: string): InstallResult {
    try {
      const hookPath = join(root, HOOK_REL);
      let removedHook = false;
      if (existsSync(hookPath) && readFileSync(hookPath, "utf8").includes(MARKER)) {
        rmSync(hookPath);
        removedHook = true;
      }
      const instrPath = join(root, INSTR_REL);
      const rest = removeMarkedSection(instrPath);
      let instrDetail: string;
      if (rest === null) {
        instrDetail = "no ai-guard section in copilot-instructions.md";
      } else if (rest.trim() === "") {
        rmSync(instrPath);
        instrDetail = `deleted ${INSTR_REL} (only the ai-guard section remained)`;
      } else {
        writeFileSync(instrPath, rest.trimEnd() + "\n");
        instrDetail = `removed ai-guard section from ${INSTR_REL}, kept user content`;
      }
      return {
        adapter: "copilot",
        ok: true,
        detail: `${removedHook ? "hook removed" : "no hook"}; ${instrDetail}`,
      };
    } catch (e) {
      return { adapter: "copilot", ok: false, detail: String(e) };
    }
  },
  doctor(root: string) {
    const instrPath = join(root, INSTR_REL);
    const hookPath = join(root, HOOK_REL);
    const hasInstr = existsSync(instrPath) && readFileSync(instrPath, "utf8").includes(SECTION_MARKER);
    let hookOk = false;
    let hookDetail: string;
    if (!existsSync(hookPath)) {
      hookDetail = "no hook — re-run install";
    } else if (!readFileSync(hookPath, "utf8").includes(MARKER)) {
      hookDetail = "hook file does not belong to ai-guard";
    } else {
      let version: unknown;
      let entries: Record<string, unknown> = {};
      try {
        const parsed = JSON.parse(readFileSync(hookPath, "utf8"));
        version = parsed?.version;
        if (parsed?.hooks && typeof parsed.hooks === "object") entries = parsed.hooks;
      } catch { }
      const hasEntry = (event: string, cmdPart: string) =>
        Array.isArray(entries[event]) &&
        (entries[event] as Array<{ command?: unknown }>).some(
          (h) => typeof h?.command === "string" && h.command.includes(cmdPart),
        );
      const blocking = hasEntry("PreToolUse", "check-file --tool copilot");
      const warnOnly = hasEntry("userPromptSubmitted", "check-prompt --tool copilot --warn-only");
      const redactPrompt = hasEntry("userPromptTransformed", "redact --tool copilot --shape copilot-prompt");
      const redactTool = hasEntry("postToolUse", "redact --tool copilot --shape copilot-tool");
      if (version === 1 && blocking && warnOnly && redactPrompt && redactTool) {
        hookOk = true;
        hookDetail = "hooks installed (PreToolUse blocks; userPromptSubmitted warns; userPromptTransformed and postToolUse redact secrets before the model sees them)";
      } else {
        const missing = [
          version !== 1 && '"version": 1',
          !blocking && "PreToolUse (check-file)",
          !warnOnly && "userPromptSubmitted (check-prompt, warn-only)",
          !redactPrompt && "userPromptTransformed (redact)",
          !redactTool && "postToolUse (redact)",
        ].filter(Boolean).join(" + ");
        hookDetail = `hook outdated — missing ${missing}; re-run install`;
      }
    }
    const ok = hasInstr && (!REGISTER_HOOK || hookOk);
    return {
      ok,
      detail: hasInstr
        ? `education layer ${INSTR_REL} installed (${hookDetail})`
        : `missing education layer ${INSTR_REL} (${hookDetail})`,
    };
  },
};
