import { describe, it, expect } from "vitest";
import { cpSync, existsSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { mkproject } from "./util/mkproject";
import { piAdapter } from "../src/adapters/pi";

const DIST_CLI = join(__dirname, "..", "dist", "cli.js");
const DIST_DIR = join(__dirname, "..", "dist");
const AWS = "AKIA" + "IOSFODNN7EXAMPLE";

async function loadShim(): Promise<{ root: string; on: Record<string, (e: any, c?: any) => any>; run: <T>(f: () => T) => Promise<T> }> {
  const root = mkproject({ pi: true });
  writeFileSync(join(root, ".env"), "DB_PASSWORD=x\n");
  piAdapter.install(root, { instructions: false });
  cpSync(DIST_DIR, join(root, "node_modules", "ai-credential-guard", "dist"), { recursive: true });
  const mod = await import("../templates/pi-shim");
  const on: Record<string, (e: any, c?: any) => any> = {};
  mod.default({ on: (name: string, fn: (e: any, c?: any) => any) => { on[name] = fn; } });
  const run = async <T>(f: () => T): Promise<T> => {
    const cwd = process.cwd();
    try { process.chdir(root); return await f(); } finally { process.chdir(cwd); }
  };
  return { root, on, run };
}

describe.skipIf(!existsSync(DIST_CLI))("pi shim (executed against a mock Pi)", () => {
  it("registers every event the guard relies on", async () => {
    const { on } = await loadShim();
    expect(Object.keys(on).sort()).toEqual(["before_agent_start", "input", "tool_call", "tool_result", "user_bash"]);
  });

  it("input: a prompt with a credential is handled (never reaches the agent) and the user is told why", async () => {
    const { on, run } = await loadShim();
    const notes: string[] = [];
    const ctx = { hasUI: true, ui: { notify: (m: string, t: string) => notes.push(`${t}:${m}`) } };
    const res = await run(() => on.input({ text: `deploy with ${AWS}`, source: "interactive" }, ctx));
    expect(res).toEqual({ action: "handled" });
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain("BLOCKED");
    expect(notes[0]).not.toContain("IOSFODNN7EXAMPLE");
  });

  it("input: without a UI the reason goes to stderr; a clean prompt continues", async () => {
    const { on, run } = await loadShim();
    const errs: string[] = [];
    const orig = console.error;
    console.error = (m: any) => errs.push(String(m));
    try {
      expect(await run(() => on.input({ text: `use ${AWS}` }, { hasUI: false }))).toEqual({ action: "handled" });
      expect(await run(() => on.input({ text: "refactor the parser" }, { hasUI: false }))).toEqual({ action: "continue" });
    } finally { console.error = orig; }
    expect(errs.join("\n")).toContain("BLOCKED");
  });

  it("before_agent_start: skipped once the input gate ran, scanned when it did not", async () => {
    const gated = await loadShim();
    await gated.run(() => gated.on.input({ text: "hello" }, {}));
    await expect(gated.run(() => gated.on.before_agent_start({ prompt: `use ${AWS}` }))).resolves.toBeUndefined();
    const legacy = await loadShim();
    await expect(legacy.run(() => legacy.on.before_agent_start({ prompt: `use ${AWS}` }))).rejects.toThrow("BLOCKED");
  });

  it("tool_call: read .env is blocked, bash cat .env is blocked, a normal read passes", async () => {
    const { on, run, root } = await loadShim();
    writeFileSync(join(root, "ok.txt"), "hi");
    expect(await run(() => on.tool_call({ toolName: "read", input: { path: ".env" } }))).toMatchObject({ block: true });
    expect(await run(() => on.tool_call({ toolName: "bash", input: { command: "cat .env" } }))).toMatchObject({ block: true });
    expect(await run(() => on.tool_call({ toolName: "read", input: { path: "ok.txt" } }))).toBeUndefined();
  });

  it("user_bash: `!cat .env` returns a blocked result, `!!cat .env` and `!ls` are left alone", async () => {
    const { on, run } = await loadShim();
    const blocked: any = await run(() => on.user_bash({ command: "cat .env", excludeFromContext: false }));
    expect(blocked.result.exitCode).toBe(1);
    expect(blocked.result.output).toContain("BLOCKED");
    expect(blocked.result.cancelled).toBe(false);
    expect(await run(() => on.user_bash({ command: "cat .env", excludeFromContext: true }))).toBeUndefined();
    expect(await run(() => on.user_bash({ command: "ls", excludeFromContext: false }))).toBeUndefined();
  });

  it("tool_result: secrets in text parts become [REDACTED:rule], other parts are untouched", async () => {
    const { on, run, root } = await loadShim();
    const image = { type: "image", data: "xx" };
    const res: any = await run(() => on.tool_result({
      toolName: "bash",
      content: [{ type: "text", text: `export KEY=${AWS} # build` }, image, { type: "text", text: "short" }],
    }));
    expect(res.content[0].text).toBe("export KEY=[REDACTED:aws-access-key] # build");
    expect(res.content[1]).toBe(image);
    expect(res.content[2].text).toBe("short");
    const logs = readdirSync(join(root, ".ai-guard", "logs")).map((f) => readFileSync(join(root, ".ai-guard", "logs", f), "utf8")).join("");
    expect(logs).toContain('"action":"redacted"');
    expect(logs).not.toContain("IOSFODNN7EXAMPLE");
  });

  it("tool_result: clean output returns undefined (no change)", async () => {
    const { on, run } = await loadShim();
    expect(await run(() => on.tool_result({ toolName: "read", content: [{ type: "text", text: "just a normal file with nothing secret in it" }] }))).toBeUndefined();
    expect(await run(() => on.tool_result({ toolName: "read" }))).toBeUndefined();
  });

  it("tool_result: redactToolOutput:false in config.json keeps the original output", async () => {
    const { on, run, root } = await loadShim();
    writeFileSync(join(root, ".ai-guard", "config.json"), JSON.stringify({ redactToolOutput: false }));
    expect(await run(() => on.tool_result({ toolName: "bash", content: [{ type: "text", text: `export KEY=${AWS} # build` }] }))).toBeUndefined();
  });
});
