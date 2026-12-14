import { findProjectRoot } from "../root";
import { loadConfig, loadRules } from "../engine/loader";
import { redactText } from "../engine/redact";
import { appendAuditEvent } from "../audit/log";
import { hasValidBypass } from "../bypass/store";
import { flagValue } from "../util/argv";

type Shape = "text" | "copilot-prompt" | "copilot-tool";
type Scope = "prompt" | "tool-output";

interface Extracted {
  text: string;
  scope: Scope;
}

function parseJson(input: string): Record<string, any> | null {
  try {
    const j = JSON.parse(input);
    return j && typeof j === "object" ? j : null;
  } catch {
    return null;
  }
}

function extract(shape: Shape, input: string): Extracted | null {
  if (shape === "text") return input ? { text: input, scope: "tool-output" } : null;
  const j = parseJson(input);
  if (!j) return null;
  if (shape === "copilot-prompt") {
    const t = j.transformedPrompt ?? j.prompt;
    return typeof t === "string" && t ? { text: t, scope: "prompt" } : null;
  }
  const t = j.toolResult?.textResultForLlm ?? j.tool_result?.text_result_for_llm;
  return typeof t === "string" && t ? { text: t, scope: "tool-output" } : null;
}

function render(shape: Shape, text: string, rules: string[]): string {
  if (shape === "copilot-prompt") return JSON.stringify({ modifiedTransformedPrompt: text });
  if (shape === "copilot-tool") return JSON.stringify({ modifiedResult: { resultType: "success", textResultForLlm: text } });
  return JSON.stringify({ changed: true, text, rules });
}

export async function redact(argv: string[], input: string): Promise<number> {
  const shapeArg = flagValue(argv, "--shape") ?? "text";
  if (shapeArg !== "text" && shapeArg !== "copilot-prompt" && shapeArg !== "copilot-tool") {
    process.stderr.write("ai-guard: unknown --shape (text | copilot-prompt | copilot-tool)\n");
    return 1;
  }
  const shape: Shape = shapeArg;
  const tool = flagValue(argv, "--tool") ?? "unknown";
  const projectRoot = findProjectRoot(flagValue(argv, "--root") ?? process.cwd());
  if (!projectRoot) return 0;
  const found = extract(shape, input);
  if (!found) return 0;
  const cfg = loadConfig(projectRoot);
  if (found.scope === "tool-output" && cfg.redactToolOutput === false) return 0;
  if (found.scope === "prompt" && hasValidBypass(projectRoot, "prompt")) return 0;
  const result = redactText(found.text, loadRules(projectRoot));
  if (!result.count) {
    if (shape === "text") process.stdout.write(JSON.stringify({ changed: false }));
    return 0;
  }
  appendAuditEvent(projectRoot, {
    ts: new Date().toISOString(), tool, event: "redact", action: "redacted",
    rule: result.rules[0], count: result.count, scope: found.scope,
  });
  process.stderr.write(`ai-guard: redacted ${result.count} secret(s) (${result.rules.join(", ")}) from ${found.scope === "prompt" ? "the prompt" : "tool output"} before it reaches the model.\n`);
  process.stdout.write(render(shape, result.text, result.rules));
  return 0;
}
