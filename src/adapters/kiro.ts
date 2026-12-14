import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { AdapterBase, InstallOptions, InstallResult } from "./types";
import { MARKER } from "../util/json-config";
import { appendMarkedSection, templatePath } from "./hooks-json";

const HOOK_REL = join(".kiro", "hooks", "ai-guard.json");
const STEERING_REL = join(".kiro", "steering", "security.md");

const HOOK_BODY =
  JSON.stringify(
    {
      version: "v1",
      hooks: [
        {
          name: "ai-guard prompt check",
          description: "Scans submitted prompts for credentials; exit 2 blocks the prompt before it reaches the model.",
          trigger: "UserPromptSubmit",
          action: { type: "command", command: "npx --no-install ai-guard check-prompt --tool kiro" },
          timeout: 30,
        },
        {
          name: "ai-guard-check-file",
          description: "ai-guard: block credential file reads — exit 2 blocks the tool call (IDE >= 1.0.116; older IDEs fail open, see kirodotdev/Kiro#7500)",
          trigger: "PreToolUse",
          action: { type: "command", command: "npx --no-install ai-guard check-file --tool kiro" },
          timeout: 30,
        },
      ],
    },
    null,
    2,
  ) + "\n";

const TOOL_SIDE_NOTE = "tool-side blocking works on IDE >= 1.0.116 (kirodotdev/Kiro#7500 fixed); older IDEs pass an empty payload (fail-open)";

export const kiroAdapter: AdapterBase = {
  id: "kiro",
  label: "Kiro",
  detect: (root) => existsSync(join(root, ".kiro")),
  install(root: string, opts: InstallOptions): InstallResult {
    try {
      const hookPath = join(root, HOOK_REL);
      if (existsSync(hookPath) && !readFileSync(hookPath, "utf8").includes(MARKER)) {
        return { adapter: "kiro", ok: false, detail: `${HOOK_REL} exists but does not belong to ai-guard — not overwriting` };
      }
      const steering = opts.instructions
        ? appendMarkedSection(
            join(root, STEERING_REL),
            readFileSync(templatePath(
              join(__dirname, "..", "..", "templates", "kiro-steering.md"),
              join(__dirname, "..", "..", "..", "templates", "kiro-steering.md"),
            ), "utf8"),
          )
        : null;
      mkdirSync(dirname(hookPath), { recursive: true });
      writeFileSync(hookPath, HOOK_BODY);
      if (steering !== null) {
        mkdirSync(dirname(join(root, STEERING_REL)), { recursive: true });
        writeFileSync(join(root, STEERING_REL), steering);
      }
      return {
        adapter: "kiro",
        ok: true,
        detail: `hooks UserPromptSubmit (prompt, user-verified) + PreToolUse (${TOOL_SIDE_NOTE}) at ${HOOK_REL} + education layer ${STEERING_REL}`,
      };
    } catch (e) {
      return { adapter: "kiro", ok: false, detail: String(e) };
    }
  },
  uninstall(root: string): InstallResult {
    try {
      const hookPath = join(root, HOOK_REL);
      if (!existsSync(hookPath)) {
        return { adapter: "kiro", ok: true, detail: "no ai-guard hook — nothing to remove" };
      }
      if (!readFileSync(hookPath, "utf8").includes(MARKER)) {
        return { adapter: "kiro", ok: true, detail: "hook file does not belong to ai-guard — not removing" };
      }
      rmSync(hookPath);
      return { adapter: "kiro", ok: true, detail: `ai-guard hook removed (${STEERING_REL} kept)` };
    } catch (e) {
      return { adapter: "kiro", ok: false, detail: String(e) };
    }
  },
  doctor(root: string) {
    const hookPath = join(root, HOOK_REL);
    if (!existsSync(hookPath)) {
      return { ok: false, detail: `missing ai-guard hooks: ${HOOK_REL} — expected UserPromptSubmit (prompt) + PreToolUse (${TOOL_SIDE_NOTE})` };
    }
    const raw = readFileSync(hookPath, "utf8");
    if (!raw.includes(MARKER)) {
      return { ok: false, detail: `${HOOK_REL} exists but does not belong to ai-guard (${TOOL_SIDE_NOTE})` };
    }
    let entries: Array<{ trigger?: unknown; action?: { command?: unknown } }> = [];
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed?.hooks)) entries = parsed.hooks;
    } catch { }
    const has = (trigger: string, cmdPart: string) =>
      entries.some(
        (h) => h?.trigger === trigger && typeof h?.action?.command === "string" && h.action.command.includes(cmdPart),
      );
    const promptHook = has("UserPromptSubmit", "check-prompt --tool kiro");
    const toolHook = has("PreToolUse", "check-file --tool kiro");
    const steeringNote = existsSync(join(root, STEERING_REL))
      ? " + steering security.md"
      : " (missing steering — re-run install with instructions)";
    if (!promptHook || !toolHook) {
      const missing = [!promptHook && "UserPromptSubmit (check-prompt)", !toolHook && "PreToolUse (check-file)"]
        .filter(Boolean)
        .join(" + ");
      return { ok: false, detail: `${HOOK_REL} outdated — missing ${missing}; re-run install (${TOOL_SIDE_NOTE})` };
    }
    return {
      ok: true,
      detail: `hooks registered (prompt + tool; ${TOOL_SIDE_NOTE}; prompt-side: use IDE >= 1.0.293 (#10346 regression fixed))${steeringNote}`,
    };
  },
};
