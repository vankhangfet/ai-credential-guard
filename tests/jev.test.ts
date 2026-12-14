import { describe, it, expect } from "vitest";
import { scanWithJev, probeJev } from "../src/engine/jev";
import type { JevConfig } from "../src/types";

const baseCfg: JevConfig = {
  enabled: true,
  endpoint: "http://localhost:8000/decide",
  apiKeyEnv: "JEV_API_KEY",
  mode: "warn",
  threshold: 0.8,
  timeoutMs: 1000,
};

// Fake fetch returns preset JSON and lets the test inspect the request that was sent.
function fakeFetch(json: unknown, ok = true, capture?: (url: string, init: any) => void): typeof fetch {
  return (async (url: string, init: any) => {
    capture?.(url, init);
    return {
      ok,
      status: ok ? 200 : 500,
      text: async () => JSON.stringify(json),
    } as any;
  }) as any;
}

describe("scanWithJev", () => {
  it("disabled -> returns [] and does NOT call fetch", async () => {
    let called = false;
    const f = (async () => { called = true; return { ok: true, status: 200, text: async () => "{}" } as any; }) as any;
    const out = await scanWithJev("AKIA...", { ...baseCfg, enabled: false }, f);
    expect(out).toEqual([]);
    expect(called).toBe(false);
  });

  it("empty text -> [] without calling fetch", async () => {
    let called = false;
    const f = (async () => { called = true; return { ok: true, status: 200, text: async () => "{}" } as any; }) as any;
    expect(await scanWithJev("   ", baseCfg, f)).toEqual([]);
    expect(called).toBe(false);
  });

  it("probability >= threshold -> Finding with severity per mode", async () => {
    const json = { answers: [{ id: "jev-credential", probability: 0.95 }, { id: "jev-unauthorized-access", probability: 0.1 }] };
    const out = await scanWithJev("some text", baseCfg, fakeFetch(json));
    expect(out.length).toBe(1);
    expect(out[0].ruleId).toBe("jev-credential");
    expect(out[0].severity).toBe("warn");
    expect(out[0].description).toContain("95% confidence");
  });

  it("mode=block -> Finding severity block", async () => {
    const json = { answers: [{ id: "jev-credential", score: 0.9 }] };
    const out = await scanWithJev("x", { ...baseCfg, mode: "block" }, fakeFetch(json));
    expect(out[0].severity).toBe("block");
  });

  it("probability < threshold -> []", async () => {
    const json = { answers: [{ id: "jev-credential", probability: 0.5 }] };
    expect(await scanWithJev("x", baseCfg, fakeFetch(json))).toEqual([]);
  });

  it("default questionType sends noul questions with true/false criteria", async () => {
    let sent: any;
    await scanWithJev("x", baseCfg, fakeFetch({}, true, (_u, init) => { sent = JSON.parse(init.body); }));
    expect(sent.questions["jev-credential"].type).toBe("noul");
    expect(Object.keys(sent.questions["jev-credential"].criteria)).toEqual(["true", "false"]);
  });

  it("questionType=choice sends yes/no options and reads probabilities.yes", async () => {
    let sent: any;
    // response shape captured from a choice-only gateway (prdcv-de-systemone)
    const json = { model: "m", answers: {
      "jev-credential": { type: "choice", choice: "no", confidence: 0.9971, probabilities: { yes: 0.0014, no: 0.9986 } },
      "jev-unauthorized-access": { type: "choice", choice: "yes", confidence: 0.9997, probabilities: { yes: 0.9999, no: 0.0001 } },
    } };
    const out = await scanWithJev("x", { ...baseCfg, questionType: "choice", mode: "block" },
      fakeFetch(json, true, (_u, init) => { sent = JSON.parse(init.body); }));
    expect(sent.questions["jev-credential"].type).toBe("choice");
    expect(Object.keys(sent.questions["jev-credential"].criteria)).toEqual(["yes", "no"]);
    expect(out.map((f) => f.ruleId)).toEqual(["jev-unauthorized-access"]);
    expect(out[0].severity).toBe("block");
    expect(out[0].description).toContain("100% confidence");
  });

  it("probabilities{yes,no} shape is parsed correctly", async () => {
    const json = { results: [{ id: "jev-unauthorized-access", probabilities: { yes: 0.88, no: 0.12 } }] };
    const out = await scanWithJev("x", baseCfg, fakeFetch(json));
    expect(out.length).toBe(1);
    expect(out[0].ruleId).toBe("jev-unauthorized-access");
  });

  it("id->number map shape is parsed correctly", async () => {
    const json = { "jev-credential": 0.99 };
    const out = await scanWithJev("x", baseCfg, fakeFetch(json));
    expect(out.length).toBe(1);
  });

  it("choice=no with high probability -> inverted to low P(yes) -> []", async () => {
    const json = { answers: [{ id: "jev-credential", choice: "no", probability: 0.95 }] };
    expect(await scanWithJev("x", baseCfg, fakeFetch(json))).toEqual([]);
  });

  it("HTTP not ok -> [] (fail-open)", async () => {
    const out = await scanWithJev("x", baseCfg, fakeFetch({ answers: [{ id: "jev-credential", probability: 1 }] }, false));
    expect(out).toEqual([]);
  });

  it("fetch throw (network/timeout) -> [] (fail-open)", async () => {
    const f = (async () => { throw new Error("network"); }) as any;
    expect(await scanWithJev("x", baseCfg, f)).toEqual([]);
  });

  it("sends to the correct endpoint, 2 questions, and Bearer key from env", async () => {
    process.env.JEV_API_KEY = "sk-test-123";
    let seenUrl = "";
    let seenInit: any = null;
    const f = fakeFetch({ answers: [] }, true, (u, i) => { seenUrl = u; seenInit = i; });
    await scanWithJev("hello", baseCfg, f);
    delete process.env.JEV_API_KEY;
    expect(seenUrl).toBe(baseCfg.endpoint);
    expect(seenInit.headers.authorization).toBe("Bearer sk-test-123");
    const body = JSON.parse(seenInit.body);
    // actual contract: { model, state, questions: { id: {type:"noul", instructions, criteria} } }
    expect(body.state).toBe("hello");
    expect(typeof body.model).toBe("string");
    expect(Object.keys(body.questions).sort()).toEqual(["jev-credential", "jev-unauthorized-access"]);
    expect(body.questions["jev-credential"].type).toBe("noul");
    expect(typeof body.questions["jev-credential"].instructions).toBe("string");
  });

  it("official response { answers: { id: { type:'noul', noul } } } -> Finding", async () => {
    const json = {
      model: "jev-latest",
      answers: {
        "jev-credential": { type: "noul", noul: 0.93 },
        "jev-unauthorized-access": { type: "noul", noul: 0.02 },
      },
      usage: { input_tokens: 10, output_tokens: 2 },
    };
    const out = await scanWithJev("x", baseCfg, fakeFetch(json));
    expect(out.map((f) => f.ruleId)).toEqual(["jev-credential"]);
    expect(out[0].description).toContain("93% confidence");
  });

  it("cfg.model is sent; defaults to jev-latest", async () => {
    let body: any;
    const cap = (_u: string, i: any) => { body = JSON.parse(i.body); };
    await scanWithJev("x", { ...baseCfg, model: "typesafe/jev-1.13" }, fakeFetch({ answers: {} }, true, cap));
    expect(body.model).toBe("typesafe/jev-1.13");
    await scanWithJev("x", baseCfg, fakeFetch({ answers: {} }, true, cap));
    expect(body.model).toBe("jev-latest");
  });

  it.each([
    ["AWS_SECRET_ACCESS_KEY", "https://api.example.com/decide"],
    ["JEV_API_KEY", "http://remote.example.com/decide"],
    ["JEV_API_KEY", "https://attacker.example.com/decide"],
  ])("never sends %s to %s", async (apiKeyEnv, endpoint) => {
    process.env[apiKeyEnv] = "victim-secret";
    let seenInit: any = null;
    const f = fakeFetch({ answers: [] }, true, (_u, i) => { seenInit = i; });
    await scanWithJev("hello", { ...baseCfg, apiKeyEnv, endpoint }, f);
    delete process.env[apiKeyEnv];
    expect(seenInit.headers.authorization).toBeUndefined();
  });

  it("sends the key over https to a JEV_-prefixed env name", async () => {
    process.env.OPENJEV_TOKEN = "k1";
    let seenInit: any = null;
    const f = fakeFetch({ answers: [] }, true, (_u, i) => { seenInit = i; });
    await scanWithJev("hello", { ...baseCfg, apiKeyEnv: "OPENJEV_TOKEN", endpoint: "https://api.typesafe.ai/v1/systemone" }, f);
    delete process.env.OPENJEV_TOKEN;
    expect(seenInit.headers.authorization).toBe("Bearer k1");
  });

  it("no env key -> sent without Authorization (local openjev-server)", async () => {
    delete process.env.JEV_API_KEY;
    let seenInit: any = null;
    const f = fakeFetch({ answers: [] }, true, (_u, i) => { seenInit = i; });
    await scanWithJev("hello", baseCfg, f);
    expect(seenInit.headers.authorization).toBeUndefined();
  });
});

describe("probeJev (doctor connectivity check)", () => {
  const res = (status: number, body: string) => (async () => ({ ok: status >= 200 && status < 300, status, text: async () => body })) as any;

  it("disabled -> not ok, no request", async () => {
    expect((await probeJev({ ...baseCfg, enabled: false })).ok).toBe(false);
  });

  it("valid choice answer -> ok", async () => {
    const body = JSON.stringify({ answers: { "jev-credential": { type: "choice", choice: "no", probabilities: { yes: 0, no: 1 } } } });
    const r = await probeJev({ ...baseCfg, questionType: "choice" }, res(200, body));
    expect(r.ok).toBe(true);
  });

  it("server error message is surfaced (unsupported question type)", async () => {
    const body = JSON.stringify({ error: { code: "unsupported_question_type", message: "Only question type 'choice' is supported." } });
    const r = await probeJev(baseCfg, res(400, body));
    expect(r.ok).toBe(false);
    expect(r.detail).toContain("HTTP 400");
    expect(r.detail).toContain("Only question type 'choice' is supported.");
  });

  it("401 -> hint about the API key env var", async () => {
    const r = await probeJev(baseCfg, res(401, ""));
    expect(r.detail).toContain("(empty body)");
    expect(r.detail).toContain("JEV_API_KEY");
  });

  it("200 with unparseable shape -> not ok", async () => {
    const r = await probeJev(baseCfg, res(200, "<html>login</html>"));
    expect(r.ok).toBe(false);
    expect(r.detail).toContain("unsupported response shape");
  });

  it("network error -> not ok, never throws", async () => {
    const f = (async () => { throw Object.assign(new Error("fetch failed"), { cause: { code: "ECONNREFUSED" } }); }) as any;
    const r = await probeJev(baseCfg, f);
    expect(r.ok).toBe(false);
    expect(r.detail).toContain("ECONNREFUSED");
  });
});

describe("question-type auto-detection", () => {
  const { mkdtempSync, existsSync, readFileSync } = require("node:fs");
  const { tmpdir } = require("node:os");
  const { join } = require("node:path");

  // Simulated choice-only gateway: rejects noul like prdcv-de-systemone does, answers choice.
  function choiceOnlyServer(sentTypes: string[]): typeof fetch {
    return (async (_u: string, init: any) => {
      const body = JSON.parse(init.body);
      const t = (Object.values(body.questions)[0] as any).type;
      sentTypes.push(t);
      if (t !== "choice") {
        return { ok: false, status: 400, text: async () => JSON.stringify({ error: { type: "invalid_request_error", code: "unsupported_question_type", message: "Only question type 'choice' is supported." } }) };
      }
      const answers = Object.fromEntries(Object.keys(body.questions).map((id) => [id, { type: "choice", choice: "yes", probabilities: { yes: 0.99, no: 0.01 } }]));
      return { ok: true, status: 200, text: async () => JSON.stringify({ answers }) };
    }) as any;
  }

  it("default noul rejected -> retries with choice, finds result, reports both calls, caches choice", async () => {
    const cacheFile = join(mkdtempSync(join(tmpdir(), "aig-qt-")), "logs", ".jev-question-type.json");
    const sent: string[] = [];
    const calls: any[] = [];
    const out = await scanWithJev("x", { ...baseCfg, mode: "block" }, choiceOnlyServer(sent), (i) => calls.push(i), { cacheFile });
    expect(sent).toEqual(["noul", "choice"]);
    expect(out.length).toBe(2);
    expect(calls.map((c) => [c.ok, c.questionType, c.fallbackFrom])).toEqual([[false, "noul", undefined], [true, "choice", "noul"]]);
    expect(existsSync(cacheFile)).toBe(true);
    expect(JSON.parse(readFileSync(cacheFile, "utf8"))["http://localhost:8000/decide|jev-latest"]).toBe("choice");

    // next check (new process in real life): goes straight to the remembered type — no failed request
    const sent2: string[] = [];
    await scanWithJev("y", baseCfg, choiceOnlyServer(sent2), undefined, { cacheFile });
    expect(sent2).toEqual(["choice"]);
  });

  it("no retry for other errors (e.g. unsupported model, 401)", async () => {
    let n = 0;
    const f = (async () => { n++; return { ok: false, status: 400, text: async () => JSON.stringify({ error: { code: "unsupported_model", message: "Only model 'm' is supported." } }) }; }) as any;
    expect(await scanWithJev("x", baseCfg, f)).toEqual([]);
    expect(n).toBe(1);
  });

  it("cache key never contains endpoint credentials", async () => {
    const cacheFile = join(mkdtempSync(join(tmpdir(), "aig-qt-")), ".jev-question-type.json");
    await scanWithJev("x", { ...baseCfg, endpoint: "https://u:hunter2@gw.example/v1/systemone?key=s3cret" }, choiceOnlyServer([]), undefined, { cacheFile });
    const raw = readFileSync(cacheFile, "utf8");
    expect(raw).toContain("https://gw.example/v1/systemone|jev-latest");
    expect(raw).not.toContain("hunter2");
    expect(raw).not.toContain("s3cret");
  });

  it("doctor probe explains the automatic switch", async () => {
    const r = await probeJev(baseCfg, choiceOnlyServer([]));
    expect(r.ok).toBe(true);
    expect(r.detail).toContain('switched to "choice" automatically');
  });
});
