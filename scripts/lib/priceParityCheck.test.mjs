import { describe, test, expect } from "vitest";
import { checkPriceParity } from "./priceParityCheck.mjs";

describe("checkPriceParity", () => {
  test("no issue when live and snapshot agree within tolerance", () => {
    const live = { gold: { mcx: 141406 }, usdinr: 88.1 };
    const snapshot = {
      MCX_GOLD: { price: 141500 }, // ~0.07% off
      USDINR:   { price: 88.15 },  // ~0.06% off
    };
    expect(checkPriceParity(live, snapshot)).toEqual([]);
  });

  test("flags a gold divergence beyond the tight precious-metals tolerance", () => {
    const live = { gold: { mcx: 141406 } };
    const snapshot = { MCX_GOLD: { price: 144000 } }; // ~1.8% off, tolerance is 1%
    const issues = checkPriceParity(live, snapshot);
    expect(issues.length).toBe(1);
    expect(issues[0]).toContain("MCX_GOLD");
    expect(issues[0]).toContain("M-09");
  });

  test("tolerates a bigger swing on a volatile contract within its wider band", () => {
    const live = { natgas: { mcx: 256.7 } };
    const snapshot = { MCX_NATGAS: { price: 263.5 } }; // ~2.65% off, tolerance is 3%
    expect(checkPriceParity(live, snapshot)).toEqual([]);
  });

  test("flags the same swing on natgas once it clears the wider tolerance", () => {
    const live = { natgas: { mcx: 256.7 } };
    const snapshot = { MCX_NATGAS: { price: 270 } }; // ~5.2% off
    expect(checkPriceParity(live, snapshot).length).toBe(1);
  });

  test("skips an instrument whose snapshot is already marked stale", () => {
    const live = { gold: { mcx: 141406 } };
    const snapshot = { MCX_GOLD: { price: 150000, stale: true } }; // ~6% off, but stale
    expect(checkPriceParity(live, snapshot)).toEqual([]);
  });

  test("skips an instrument missing from either side", () => {
    const live = { gold: { mcx: 141406 } };
    const snapshot = {};
    expect(checkPriceParity(live, snapshot)).toEqual([]);
  });

  test("checks multiple instruments independently", () => {
    const live = { gold: { mcx: 141406 }, silver: { mcx: 217178 }, wti: 62.1 };
    const snapshot = {
      MCX_GOLD:   { price: 141500 },
      MCX_SILVER: { price: 225000 }, // ~3.6% off, tolerance is 1%
      WTI:        { price: 62.3 },
    };
    const issues = checkPriceParity(live, snapshot);
    expect(issues.length).toBe(1);
    expect(issues[0]).toContain("MCX_SILVER");
  });

  test("respects a tolerance override", () => {
    const live = { usdinr: 88.1 };
    const snapshot = { USDINR: { price: 89 } }; // ~1% off, default usdinr tolerance is 0.5%
    expect(checkPriceParity(live, snapshot).length).toBe(1);
    expect(checkPriceParity(live, snapshot, { usdinr: 2 })).toEqual([]);
  });

  test("handles missing live or snapshot objects gracefully", () => {
    expect(checkPriceParity(null, { MCX_GOLD: { price: 141500 } })).toEqual([]);
    expect(checkPriceParity({ gold: { mcx: 141406 } }, undefined)).toEqual([]);
  });
});
