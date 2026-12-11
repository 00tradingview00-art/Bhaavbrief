// Single source of truth for the RBI repo rate — read by the dashboard card
// (components/markets/MarketsClient.tsx) and by the policy/geopolitical flash
// monitors (scripts/monitor-*.js) so neither can drift out of sync or let an
// LLM invent a figure. Plain .js (not .ts) so plain-Node scripts can import it
// directly — see CLAUDE.md's cross-boundary import convention.
//
// Manually updated after each RBI MPC decision (~6x/year) — not a live feed.
// Last verified: 64th MPC meeting, 2-4 Dec 2026, hiked 50 bps to 6.00% (5-1 vote,
// one member for 25 bps), stance retained at 'calibrated tightening'.
// SDF 5.75%, MSF and Bank Rate 6.25%.
export const REPO_RATE_PCT = 6.0
export const REPO_RATE_ASOF = '2026-12-04'
