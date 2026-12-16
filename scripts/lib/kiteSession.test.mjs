import { describe, test, expect } from "vitest";
import {
  decideStaleOutcome,
  isExpectedKiteExpiry,
  isKiteAuthStatus,
  KITE_LOGIN_DEADLINE_MIN,
  KITE_TOKEN_SEEN_VALID_UNTIL_MIN,
} from "./kiteSession.mjs";

// Calendar for the Nov-Dec 2026 window under test: weekends and 24 Nov (holiday).
const HOLIDAYS = new Set(["2026-11-24"]);
const isTradingDay = (d) => {
  const dow = new Date(`${d}T12:00:00Z`).getUTCDay();
  return dow !== 0 && dow !== 6 && !HOLIDAYS.has(d);
};
const ist = (s) => new Date(`${s}:00+05:30`); // "2026-12-16T05:00"

const FIVE_MCX = ["MCX_GOLD", "MCX_SILVER", "MCX_CRUDE", "MCX_COPPER", "MCX_NATGAS"];
const base = { staleCount: 5, staleKeys: FIVE_MCX, kiteAuthRejected: true, isTradingDay };
const decide = (when, over = {}) => decideStaleOutcome({ ...base, now: ist(when), ...over });

describe("isKiteAuthStatus", () => {
  test("403 and 401 are auth rejections; server errors and success are not", () => {
    expect(isKiteAuthStatus(403)).toBe(true);
    expect(isKiteAuthStatus(401)).toBe(true);
    expect(isKiteAuthStatus(500)).toBe(false);
    expect(isKiteAuthStatus(429)).toBe(false);
    expect(isKiteAuthStatus(200)).toBe(false);
  });
});

describe("isExpectedKiteExpiry", () => {
  test("trading day, after expiry and before the login deadline: expected", () => {
    expect(isExpectedKiteExpiry(ist("2026-12-16T05:00"), isTradingDay)).toBe(true);
    expect(isExpectedKiteExpiry(ist("2026-12-16T08:14"), isTradingDay)).toBe(true);
  });

  test("trading day at or after the 09:30 deadline: unexpected (login overdue)", () => {
    expect(isExpectedKiteExpiry(ist("2026-12-16T09:29"), isTradingDay)).toBe(true);
    expect(isExpectedKiteExpiry(ist("2026-12-16T09:30"), isTradingDay)).toBe(false);
    expect(isExpectedKiteExpiry(ist("2026-12-16T15:00"), isTradingDay)).toBe(false);
    expect(isExpectedKiteExpiry(ist("2026-12-16T23:50"), isTradingDay)).toBe(false);
  });

  test("small hours after a trading day: the previous login should still be valid", () => {
    // Tue 15 Dec was a trading day, so 01:00 Wed must still work.
    expect(isExpectedKiteExpiry(ist("2026-12-16T01:00"), isTradingDay)).toBe(false);
    expect(isExpectedKiteExpiry(ist("2026-12-16T03:29"), isTradingDay)).toBe(false);
    expect(isExpectedKiteExpiry(ist("2026-12-16T03:30"), isTradingDay)).toBe(true);
  });

  test("small hours after a non-trading day: no login happened, token is long dead", () => {
    // Mon 14 Dec 02:00 follows Sunday; Wed 25 Nov 02:00 follows the 24 Nov holiday.
    expect(isExpectedKiteExpiry(ist("2026-12-14T02:00"), isTradingDay)).toBe(true);
    expect(isExpectedKiteExpiry(ist("2026-11-25T02:00"), isTradingDay)).toBe(true);
  });

  test("weekend and holiday: no login is due, always expected", () => {
    expect(isExpectedKiteExpiry(ist("2026-12-12T13:17"), isTradingDay)).toBe(true); // Saturday afternoon
    expect(isExpectedKiteExpiry(ist("2026-12-13T21:00"), isTradingDay)).toBe(true); // Sunday evening
    expect(isExpectedKiteExpiry(ist("2026-11-24T11:00"), isTradingDay)).toBe(true); // holiday
  });

  test("thresholds are the values the logs showed", () => {
    expect(KITE_TOKEN_SEEN_VALID_UNTIL_MIN).toBe(210);
    expect(KITE_LOGIN_DEADLINE_MIN).toBe(570);
  });
});

describe("decideStaleOutcome", () => {
  test("at or under the limit: pass, no message", () => {
    expect(decide("2026-12-16T05:00", { staleCount: 3 })).toEqual({ exitCode: 0, message: null });
    expect(decide("2026-12-16T05:00", { staleCount: 0, staleKeys: [] })).toEqual({ exitCode: 0, message: null });
  });

  test("Kite 403 before the morning login: exit 3 with an explanatory message", () => {
    const r = decide("2026-12-16T05:00");
    expect(r.exitCode).toBe(3);
    expect(r.message).toMatch(/Kite session expired/);
    expect(r.message).toMatch(/not a data outage/);
    expect(r.message).not.toMatch(/Yahoo/);
  });

  test("Kite 403 after the login deadline on a trading day: exit 1 telling the owner to log in", () => {
    const r = decide("2026-12-16T11:00");
    expect(r.exitCode).toBe(1);
    expect(r.message).toMatch(/kite-morning-auth/);
    expect(r.message).toMatch(/overdue/);
  });

  test("Kite 403 in the small hours after a trading day: exit 1 (token should be valid)", () => {
    expect(decide("2026-12-16T01:00").exitCode).toBe(1);
  });

  test("stale count over the limit with NO Kite rejection keeps the original failure", () => {
    const r = decide("2026-12-16T05:00", { kiteAuthRejected: false });
    expect(r.exitCode).toBe(1);
    expect(r.message).toBe("5 instruments stale — blocking pipeline. Check Yahoo Finance / Kite connectivity.");
  });

  test("a non-MCX instrument stale as well (Yahoo failing too) stays a loud failure", () => {
    const r = decide("2026-12-16T05:00", {
      staleCount: 6,
      staleKeys: [...FIVE_MCX, "COMEX_GOLD"],
    });
    expect(r.exitCode).toBe(1);
    expect(r.message).toMatch(/Yahoo/);
  });

  test("a stale count with no recorded keys is never treated as the expected case", () => {
    expect(decide("2026-12-16T05:00", { staleKeys: [] }).exitCode).toBe(1);
  });

  test("a missing instrument (counts 2) still trips the limit and is classified by key", () => {
    const r = decide("2026-12-16T05:00", { staleCount: 4, staleKeys: ["MCX_GOLD", "MCX_SILVER"] });
    expect(r.exitCode).toBe(3);
  });
});

describe("replay: the 17 real failures since 20 Nov all become exit 3", () => {
  // Start times (IST) of the 17 runs that died at "Fetch market snapshot" with
  // Kite 403 and 5 stale MCX instruments, from the job logs. 14 close-brief
  // runs and 3 morning-brief runs. Before this change every one exited 1 and
  // sent a "pipeline failed" email.
  const FAILED_RUNS = [
    "2026-11-24T07:58", "2026-11-24T08:01", // holiday
    "2026-11-25T05:29", "2026-11-25T05:33",
    "2026-11-26T05:13", "2026-11-26T05:15",
    "2026-11-27T05:26", "2026-11-27T05:28",
    "2026-11-28T05:08", "2026-11-28T05:11", // Saturday
    "2026-12-03T08:08", "2026-12-03T08:14",
    "2026-12-09T06:53", "2026-12-09T06:56",
    "2026-12-12T13:17", "2026-12-12T13:18", // Saturday afternoon
    "2026-12-16T05:00",
  ];

  test.each(FAILED_RUNS)("%s IST", (when) => {
    expect(decide(when).exitCode).toBe(3);
  });

  test("covers exactly 17 runs", () => {
    expect(FAILED_RUNS).toHaveLength(17);
  });

  test("the same state at the 09:30 IST cron time on a trading day still alerts", () => {
    // 09:30 is when the Vercel-cron brief runs; if the login is still missing then, a human is needed.
    expect(decide("2026-12-16T09:30").exitCode).toBe(1);
  });
});
