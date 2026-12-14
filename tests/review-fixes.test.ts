import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli } from "../src/cli";
import { isSensitivePath, DEFAULT_SENSITIVE_PATHS } from "../src/engine/paths";
import { scanText } from "../src/engine/scanner";
import { loadRules } from "../src/engine/loader";
import { claudeCodeAdapter } from "../src/adapters/claude-code";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "aig-fix-"));
  mkdirSync(join(root, ".ai-guard"), { recursive: true });
  writeFileSync(join(root, ".env"), "DB_PASSWORD=secret123\n");
});

const checkFile = (payload: unknown) => runCli(["check-file", "--root", root, "--tool", "claude-code"], JSON.stringify(payload));
const bash = (command: string) => checkFile({ tool_name: "Bash", tool_input: { command } });

describe("default sensitive paths", () => {
  it.each([".git-credentials", ".docker/config.json", ".kube/config", "infra/terraform.tfstate", "prod.tfvars", "token.json", "client_secret_123.json", ".htpasswd", "app.jks", ".ssh/config", "prod.envrc", "secrets", ".secrets"])("%s is sensitive", (p) => {
    expect(isSensitivePath(p, DEFAULT_SENSITIVE_PATHS)).toBe(true);
  });
  it("home-relative .ssh paths are sensitive at any depth", () => {
    expect(isSensitivePath("../../Users/x/.ssh/known_hosts", DEFAULT_SENSITIVE_PATHS)).toBe(true);
  });
  it.each(["id_rsa.pub", "src/index.ts", "docs/secrets-policy.md"])("%s is not sensitive", (p) => {
    expect(isSensitivePath(p, DEFAULT_SENSITIVE_PATHS)).toBe(false);
  });
});

describe("symlinks and allow normalization", () => {
  it.skipIf(process.platform === "win32")("symlink to .env is blocked", async () => {
    symlinkSync(join(root, ".env"), join(root, "notes.txt"));
    expect(await checkFile({ tool_input: { file_path: "notes.txt" } })).toBe(2);
  });
  it("allow file ./.env lets .env through", async () => {
    expect(await runCli(["allow", "file", "./.env", "--5m", "--root", root], "")).toBe(0);
    expect(await checkFile({ tool_input: { file_path: ".env" } })).toBe(0);
  });
  it.skipIf(process.platform === "win32")("allow on a symlink name also unlocks the target", async () => {
    symlinkSync(join(root, ".env"), join(root, "notes.txt"));
    expect(await runCli(["allow", "file", "notes.txt", "--5m", "--root", root], "")).toBe(0);
    expect(await checkFile({ tool_input: { file_path: "notes.txt" } })).toBe(0);
  });
});

describe("Bash commands", () => {
  it("cat .env is blocked", async () => { expect(await bash("cat .env")).toBe(2); });
  it("redirect and quoting are tokenized", async () => { expect(await bash("grep x < \".env\"")).toBe(2); });
  it("a harmless command passes", async () => { expect(await bash("ls src && npm test")).toBe(0); });
  it("the agent cannot grant itself a bypass", async () => {
    expect(await bash("npx --no-install ai-guard allow file .env --10m")).toBe(2);
    expect(await bash("python .ai-guard/bin/engine.py allow prompt --5m")).toBe(2);
  });
  it("a patch that mentions the allow command is not a self-grant", async () => {
    const patch = "*** Begin Patch\n*** Update File: README.md\n+ run ai-guard allow file x --5m\n*** End Patch";
    expect(await checkFile({ tool_input: { command: patch } })).toBe(0);
  });
  it("claude-code install upgrades a stale matcher", () => {
    mkdirSync(join(root, ".claude"));
    claudeCodeAdapter.install(root, { instructions: false });
    const file = join(root, ".claude", "settings.json");
    const cfg = JSON.parse(readFileSync(file, "utf8"));
    cfg.hooks.PreToolUse[0].matcher = "Read|Glob|Grep";
    writeFileSync(file, JSON.stringify(cfg));
    claudeCodeAdapter.install(root, { instructions: false });
    const after = JSON.parse(readFileSync(file, "utf8")).hooks.PreToolUse;
    expect(after).toHaveLength(1);
    expect(after[0].matcher).toContain("Bash");
  });
});

describe("scanner evasion", () => {
  const cfg = { genericSecret: true, highEntropy: false };
  const rules = loadRules(mkdtempSync(join(tmpdir(), "aig-r-")));
  const ids = (t: string) => scanText(t, rules, cfg).map((f) => f.ruleId);
  it("zero-width characters inside a key are ignored", () => { expect(ids("AKIA\u200bIOSFODNN7EXAMPLE")).toContain("aws-access-key"); });
  it("fullwidth characters are folded", () => { expect(ids("ＡＫＩＡIOSFODNN7EXAMPLE")).toContain("aws-access-key"); });
  it("bearer tokens are blocked", () => { expect(ids("Authorization: Bearer abcdef1234567890abcdef1234567890")).toContain("bearer-token"); });
  it("plain words after Bearer are not", () => { expect(ids("the Bearer of this message is honest and kind")).not.toContain("bearer-token"); });
  it("short passwords are flagged", () => { expect(ids('password = "hunter2x"')).toContain("generic-secret"); });
});

describe("project rules cannot weaken built-in block rules", () => {
  const project = (rules: unknown) => {
    const d = mkdtempSync(join(tmpdir(), "aig-pr-"));
    mkdirSync(join(d, ".ai-guard"));
    writeFileSync(join(d, ".ai-guard", "rules.json"), JSON.stringify(rules));
    return d;
  };
  const sev = (d: string, id: string) => loadRules(d).find((r) => r.id === id)?.severity;
  afterEach(() => { delete process.env.AI_GUARD_ALLOW_RULE_REMOVAL; });
  it("remove, downgrade and replace are ignored", () => {
    expect(sev(project({ remove: ["aws-access-key"] }), "aws-access-key")).toBe("block");
    expect(sev(project({ override: { "aws-access-key": { severity: "warn" } } }), "aws-access-key")).toBe("block");
    expect(sev(project({ add: [{ id: "aws-access-key", severity: "warn", pattern: "x", description: "d" }] }), "aws-access-key")).toBe("block");
  });
  it("the user's own environment can allow it", () => {
    process.env.AI_GUARD_ALLOW_RULE_REMOVAL = "1";
    expect(sev(project({ remove: ["aws-access-key"] }), "aws-access-key")).toBeUndefined();
  });
  it("tightening a warn rule still works", () => {
    expect(sev(project({ override: { jwt: { severity: "block" } } }), "jwt")).toBe("block");
  });
});
