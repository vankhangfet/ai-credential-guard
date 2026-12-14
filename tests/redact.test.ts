import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli } from "../src/cli";
import { redactText } from "../src/engine/redact";
import { loadRules } from "../src/engine/loader";
import { grantBypass } from "../src/bypass/store";

const AWS = "AKIA" + "IOSFODNN7EXAMPLE";
let root: string;
let out = "";
let spy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "aig-redact-"));
  mkdirSync(join(root, ".ai-guard"), { recursive: true });
  out = "";
  spy = vi.spyOn(process.stdout, "write").mockImplementation(((c: any) => { out += String(c); return true; }) as any);
});
afterEach(() => spy.mockRestore());

const redact = (shape: string, input: string, extra: string[] = []) =>
  runCli(["redact", "--root", root, "--tool", "t", "--shape", shape, ...extra], input);
const auditLines = () => {
  const dir = join(root, ".ai-guard", "logs");
  return readdirSync(dir).flatMap((f) => readFileSync(join(dir, f), "utf8").trim().split("\n")).map((l) => JSON.parse(l));
};

describe("redactText", () => {
  const rules = loadRules(mkdtempSync(join(tmpdir(), "aig-rules-")));
  it("replaces every block-level match and names the rules", () => {
    const r = redactText(`a ${AWS} b ${AWS} c`, rules);
    expect(r.text).toBe("a [REDACTED:aws-access-key] b [REDACTED:aws-access-key] c");
    expect(r.count).toBe(2);
    expect(r.rules).toEqual(["aws-access-key"]);
  });
  it("sees through zero-width characters", () => {
    expect(redactText("AKIA\u200bIOSFODNN7EXAMPLE", rules).text).toBe("[REDACTED:aws-access-key]");
  });
  it("leaves clean text and warn-level findings untouched", () => {
    expect(redactText("refactor the parser", rules)).toEqual({ text: "refactor the parser", rules: [], count: 0 });
    expect(redactText("password=Sup3rS3cretValue", rules).count).toBe(0);
  });
  it("returns the original text, not the normalized one, when nothing matched", () => {
    expect(redactText("ＡＢＣ", rules).text).toBe("ＡＢＣ");
  });
});

describe("ai-guard redact", () => {
  it("text shape: returns JSON with the redacted text and audits it", async () => {
    expect(await redact("text", `token ${AWS} end`)).toBe(0);
    expect(JSON.parse(out)).toEqual({ changed: true, text: "token [REDACTED:aws-access-key] end", rules: ["aws-access-key"] });
    const evt = auditLines().find((e) => e.event === "redact");
    expect(evt).toMatchObject({ action: "redacted", rule: "aws-access-key", count: 1, scope: "tool-output", tool: "t" });
    expect(JSON.stringify(evt)).not.toContain("IOSFODNN7EXAMPLE");
  });
  it("text shape: clean text reports changed:false", async () => {
    await redact("text", "nothing to see here at all");
    expect(JSON.parse(out)).toEqual({ changed: false });
  });
  it("copilot-prompt shape: rewrites transformedPrompt in the documented output field", async () => {
    await redact("copilot-prompt", JSON.stringify({ prompt: `use ${AWS}`, transformedPrompt: `<ctx>use ${AWS}</ctx>` }));
    expect(JSON.parse(out)).toEqual({ modifiedTransformedPrompt: "<ctx>use [REDACTED:aws-access-key]</ctx>" });
    expect(auditLines().find((e) => e.event === "redact")?.scope).toBe("prompt");
  });
  it("copilot-prompt shape: a prompt bypass leaves the prompt alone", async () => {
    grantBypass(root, "prompt", undefined, 5);
    await redact("copilot-prompt", JSON.stringify({ transformedPrompt: `use ${AWS}` }));
    expect(out).toBe("");
  });
  it("copilot-tool shape: handles both payload casings and returns modifiedResult", async () => {
    const want = { modifiedResult: { resultType: "success", textResultForLlm: "k=[REDACTED:aws-access-key]" } };
    await redact("copilot-tool", JSON.stringify({ toolResult: { resultType: "success", textResultForLlm: `k=${AWS}` } }));
    expect(JSON.parse(out)).toEqual(want);
    out = "";
    await redact("copilot-tool", JSON.stringify({ tool_result: { result_type: "success", text_result_for_llm: `k=${AWS}` } }));
    expect(JSON.parse(out)).toEqual(want);
  });
  it("copilot shapes print nothing when there is nothing to redact", async () => {
    await redact("copilot-tool", JSON.stringify({ toolResult: { resultType: "success", textResultForLlm: "all good" } }));
    await redact("copilot-prompt", JSON.stringify({ transformedPrompt: "all good" }));
    expect(out).toBe("");
  });
  it("redactToolOutput:false turns tool-output redaction off but not prompt redaction", async () => {
    writeFileSync(join(root, ".ai-guard", "config.json"), JSON.stringify({ redactToolOutput: false }));
    await redact("text", `k ${AWS}`);
    expect(out).toBe("");
    await redact("copilot-prompt", JSON.stringify({ transformedPrompt: `k ${AWS}` }));
    expect(out).toContain("modifiedTransformedPrompt");
  });
  it("fails open: no project root, bad JSON, unknown shape handled", async () => {
    expect(await runCli(["redact", "--root", mkdtempSync(join(tmpdir(), "aig-none-")), "--shape", "text"], `k ${AWS}`)).toBe(0);
    expect(out).toBe("");
    expect(await redact("copilot-tool", "{not json")).toBe(0);
    expect(await redact("nope", "x")).toBe(1);
  });
});
