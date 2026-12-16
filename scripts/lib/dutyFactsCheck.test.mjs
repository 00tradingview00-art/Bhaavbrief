import { describe, test, expect } from "vitest";
import { checkDutyFacts } from "./dutyFactsCheck.mjs";

const C = {
  gold:   { importDutyFactorEffective: 1.1435, importDutyBcdPct: 10, importDutyAidcPct: 4.35 },
  silver: { importDutyFactor: 1.1435, importDutyBcdPct: 10, importDutyAidcPct: 4.35 },
};

describe("checkDutyFacts — stale statements from the 2026-12 duty audit are caught", () => {
  test.each([
    "**MCX Gold (₹/10g) = (COMEX $/troy oz ÷ 31.1035) × 10 × USD/INR × 1.1435**\nThe 1.12 multiplier reflects post-July 2024 budget duties: 6% Basic Customs Duty, 3% Agriculture Infrastructure Development Cess, and 3% GST.",
    "**MCX Gold (₹/10g) = (COMEX $/troy oz ÷ 31.1035) × 10 × USD/INR × 1.12** is the gold import parity formula with duty.",
    "The 1.15 multiplier reflects the current 10% basic customs duty plus 5% GST on gold.",
    "Import duty on gold (currently 15% basic customs duty plus 3% agriculture infrastructure cess) creates a premium.",
    "Basic Customs Duty on gold currently sits at 15%, meaning a 1% move in COMEX gold amplifies intraday.",
    "India's basic customs duty on gold currently sits at 6% (after the July 2024 reduction from 15%).",
    "The 1.10 factor covers the import duty on silver into India.",
  ])("flags: %s", (text) => {
    expect(checkDutyFacts(text, C).length).toBeGreaterThan(0);
  });
});

describe("checkDutyFacts — correct, historical and unrelated text is left alone", () => {
  test.each([
    "The 1.1435 multiplier reflects India's gold import duty since 13 May 2026: 10% Basic Customs Duty plus 4.35% Agriculture Infrastructure Development Cess (customs only; GST is charged at sale and is not in MCX quotes).",
    "**MCX Gold (₹/10g) = (COMEX $/troy oz ÷ 31.1035) × 10 × USD/INR × 1.1435**",
    "Gold attracts about 14.35% customs duty (10% basic customs duty plus 4.35% AIDC), with GST charged at sale.",
    "The July 2024 Budget cut total gold duty from 15% to 6%, compressing MCX prices overnight.",
    "If the government raises gold duty by 1 point, the multiplier shifts from 1.1435 to approximately 1.1535.",
    "Copper import duty is 5% and the factor is 1.075.",
    "MCX crude moved 1.12% on the day as the duty on edible oil was discussed.",
    "Gold rose 1.15% on Tuesday.",
    "In July 2019, the government raised the basic customs duty on gold from 10% to 12.5%.",
  ])("clean: %s", (text) => {
    expect(checkDutyFacts(text, C)).toEqual([]);
  });

  test("an explicit (analysis) marker excuses a sentence", () => {
    const t = "Some traders still quote the old 1.12 gold duty multiplier. *(analysis)*";
    expect(checkDutyFacts(t, C)).toEqual([]);
  });

  test("a current-tense claim is not excused by a mention of history", () => {
    const t = "Customs duty on gold currently stands at 6% (post the July 2024 reduction from 15%).";
    expect(checkDutyFacts(t, C).length).toBeGreaterThan(0);
  });

  test("silver sentences are checked against the silver constants", () => {
    const S = { ...C, silver: { importDutyFactor: 1.2, importDutyBcdPct: 10, importDutyAidcPct: 4.35 } };
    expect(checkDutyFacts("The silver import duty multiplier is 1.1435.", S).length).toBe(1);
    expect(checkDutyFacts("The silver import duty multiplier is 1.2.", S)).toEqual([]);
  });

  test("with no constants nothing is flagged (fails open, never blocks on missing data)", () => {
    expect(checkDutyFacts("The 1.12 multiplier reflects 6% BCD on gold.", {})).toEqual([]);
  });
});

describe("checkDutyFacts — real published files", () => {
  test("the live repo constants pass for the corrected formula sentence", async () => {
    const fs = await import("node:fs");
    const consts = JSON.parse(fs.readFileSync("data/commodity-constants.json", "utf8"));
    expect(typeof consts.gold.importDutyBcdPct).toBe("number");
    expect(typeof consts.gold.importDutyAidcPct).toBe("number");
    expect(typeof consts.silver.importDutyBcdPct).toBe("number");
    expect(checkDutyFacts("The 1.1435 multiplier reflects 10% Basic Customs Duty plus 4.35% AIDC on gold.", consts)).toEqual([]);
  });
});

describe("checkDutyFacts — deltas and other metals", () => {
  test("'each 1% BCD change' is a delta, not a stated rate", () => {
    expect(checkDutyFacts("Union Budget duty announcements: each 1% BCD change shifts MCX gold by ~₹1,100/10g.", C)).toEqual([]);
  });
  test("a copper import-cost line near a gold sentence is not judged against gold's factor", () => {
    expect(checkDutyFacts("Gold fell today.\nIMPORT COST — COMEX $6.39/lb × 2.2046 × ₹95.70 × 1.075 (BCD+GST multiplier) for copper.", C)).toEqual([]);
  });
});

describe("checkDutyFacts — base-metal import cost lines", () => {
  test("a $/lb -> $/kg copper line is not judged against gold's factor", () => {
    expect(checkDutyFacts("Gold held steady.\n**IMPORT COST —** COMEX $6.49/lb × 2.2046 × ₹95.71 × 1.0500 (duty) = ≈ ₹1,435/kg MCX parity.", C)).toEqual([]);
  });
});

describe("checkDutyFacts — a cross-asset line before a silver import-cost line", () => {
  test("a neighbouring copper mention does not excuse a stale silver factor", () => {
    const t = "**CROSS-ASSET —** Gold is down 2.41% and Copper is down 4.49%, making Silver's move an outlier.\n\n**IMPORT COST —** COMEX $75.39 × ₹95.27 × 1.15 (duty+GST multiplier) = ₹8,254/oz.";
    expect(checkDutyFacts(t, C).length).toBe(1);
  });
});
