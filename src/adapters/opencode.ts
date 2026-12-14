import { makeShimAdapter } from "./shim-adapter";

export const opencodeAdapter = makeShimAdapter({
  id: "opencode",
  label: "OpenCode",
  detectDir: ".opencode",
  shimRelPath: ".opencode/plugins/ai-guard.ts",
  shimTemplate: "opencode-shim.ts",
  instructionsFile: "AGENTS.md",
  instructionsTemplates: ["opencode-instructions.md", "codex-instructions.md"],
});
