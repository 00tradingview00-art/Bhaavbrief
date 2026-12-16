import { describe, test, expect } from "vitest";
import { runBriefAttempts } from "./briefAttempts.mjs";

// Scripted environment: `script` is the exit code each step returns, in call order.
function env({ steps, draft = true }) {
  const calls = [];
  const queue = [...steps];
  const discards = [];
  return {
    calls,
    discards,
    opts: {
      run: (step) => {
        calls.push(step);
        if (queue.length === 0) throw new Error(`unexpected extra ${step} call`);
        const [expected, code] = queue.shift();
        expect(step).toBe(expected);
        return code;
      },
      draftExists: () => draft,
      discardDraft: () => discards.push("discard"),
      log: () => {},
    },
  };
}

describe("runBriefAttempts", () => {
  test("first draft passes the gate and the lint: one attempt, nothing discarded", () => {
    const e = env({ steps: [["generate", 0], ["validate", 0], ["lint", 0]] });
    const r = runBriefAttempts(e.opts);
    expect(r).toMatchObject({ outcome: "passed", attempts: 1, exitCode: 0, rejected: false, validateExit: "0", complianceExit: "0" });
    expect(e.discards).toHaveLength(0);
  });

  test("no draft written (holiday, outside the window, already published): exit 0, no gate", () => {
    const e = env({ steps: [["generate", 0]], draft: false });
    const r = runBriefAttempts(e.opts);
    expect(r).toMatchObject({ outcome: "no-brief", exitCode: 0, rejected: false });
    expect(e.calls).toEqual(["generate"]);
  });

  test("26 Nov: gate rejects draft 1, draft 2 passes everything", () => {
    const e = env({ steps: [["generate", 0], ["validate", 1], ["generate", 0], ["validate", 0], ["lint", 0]] });
    const r = runBriefAttempts(e.opts);
    expect(r).toMatchObject({ outcome: "passed", attempts: 2, exitCode: 0, rejected: false });
    expect(e.discards).toHaveLength(1);
  });

  test("30 Nov: lint rejects draft 1, draft 2 passes everything", () => {
    const e = env({ steps: [["generate", 0], ["validate", 0], ["lint", 1], ["generate", 0], ["validate", 0], ["lint", 0]] });
    const r = runBriefAttempts(e.opts);
    expect(r).toMatchObject({ outcome: "passed", attempts: 2, exitCode: 0 });
    expect(e.discards).toHaveLength(1);
  });

  test("two rejections end the run silently with exit 1 and the last gate codes; never a third draft", () => {
    const e = env({ steps: [["generate", 0], ["validate", 1], ["generate", 0], ["validate", 1]] });
    const r = runBriefAttempts(e.opts);
    expect(r).toMatchObject({ outcome: "rejected", attempts: 2, exitCode: 1, rejected: true, validateExit: "1", complianceExit: "" });
    expect(e.calls.filter((c) => c === "generate")).toHaveLength(2);
  });

  test("rejected by the lint both times reports the lint code", () => {
    const e = env({ steps: [["generate", 0], ["validate", 0], ["lint", 1], ["generate", 0], ["validate", 0], ["lint", 1]] });
    const r = runBriefAttempts(e.opts);
    expect(r).toMatchObject({ outcome: "rejected", exitCode: 1, rejected: true, validateExit: "0", complianceExit: "1" });
  });

  test("a gate that cannot run (exit 2) is never retried and is not a silent rejection", () => {
    const e = env({ steps: [["generate", 0], ["validate", 2]] });
    const r = runBriefAttempts(e.opts);
    expect(r).toMatchObject({ outcome: "gate-error", attempts: 1, exitCode: 2, rejected: false, validateExit: "2" });
    expect(e.discards).toHaveLength(0);
  });

  test("a lint that cannot run (exit 2) is never retried", () => {
    const e = env({ steps: [["generate", 0], ["validate", 0], ["lint", 2]] });
    const r = runBriefAttempts(e.opts);
    expect(r).toMatchObject({ outcome: "gate-error", exitCode: 2, rejected: false, complianceExit: "2" });
  });

  test("an unexpected gate exit code (crash, signal) is treated as the gate breaking, not a rejection", () => {
    const e = env({ steps: [["generate", 0], ["validate", 137]] });
    const r = runBriefAttempts(e.opts);
    expect(r).toMatchObject({ outcome: "gate-error", exitCode: 137, rejected: false });
  });

  test("a generator failure on the first draft ends the run and alerts", () => {
    const e = env({ steps: [["generate", 1]] });
    const r = runBriefAttempts(e.opts);
    expect(r).toMatchObject({ outcome: "generate-failed", exitCode: 1, rejected: false });
  });

  test("a generator failure on the retry also ends the run and alerts (not a silent rejection)", () => {
    const e = env({ steps: [["generate", 0], ["validate", 1], ["generate", 1]] });
    const r = runBriefAttempts(e.opts);
    expect(r).toMatchObject({ outcome: "generate-failed", attempts: 2, exitCode: 1, rejected: false });
  });

  test("the retry that finds today's brief already there does nothing further", () => {
    // draft 1 rejected and discarded; on the second call the generator writes nothing
    let drafts = [true, false];
    const calls = [];
    const codes = { generate: [0, 0], validate: [1], lint: [] };
    const r = runBriefAttempts({
      run: (s) => { calls.push(s); return codes[s].shift(); },
      draftExists: () => drafts.shift(),
      discardDraft: () => {},
    });
    expect(r).toMatchObject({ outcome: "no-brief", attempts: 2, exitCode: 0, rejected: false });
    expect(calls).toEqual(["generate", "validate", "generate"]);
  });

  test("maxAttempts is honoured", () => {
    const e = env({ steps: [["generate", 0], ["validate", 1]] });
    const r = runBriefAttempts({ ...e.opts, maxAttempts: 1 });
    expect(r).toMatchObject({ outcome: "rejected", attempts: 1, exitCode: 1, rejected: true });
    expect(e.discards).toHaveLength(0);
  });

  test("the stale outputs of draft 1 do not leak into the result of draft 2", () => {
    const e = env({ steps: [["generate", 0], ["validate", 0], ["lint", 1], ["generate", 0], ["validate", 1]] });
    const r = runBriefAttempts(e.opts);
    expect(r).toMatchObject({ validateExit: "1", complianceExit: "" });
  });
});
