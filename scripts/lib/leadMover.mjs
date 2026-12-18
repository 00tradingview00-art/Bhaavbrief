/**
 * scripts/lib/leadMover.mjs — which instrument moved most today, computed in
 * code so the brief prompt can name it instead of the model guessing.
 *
 * Why: dry-run drafts of the candidate prompt (brief_v6) called gold's drop
 * "the largest MCX move" on a day silver fell further, and led with gold
 * although silver was the biggest mover. The publish gate did not catch it.
 * The ranking is arithmetic on the snapshot, so it belongs here, once.
 *
 * Only brief_v6 uses this block ({{LEAD_MOVER_BLOCK}}); brief_v5 never
 * mentions it, so the live prompt is unchanged.
 */

/** Largest absolute % move first. Ignores entries without a finite % move. */
export function rankMovers(entries) {
  return entries
    .map(([label, pct]) => [label, pct == null ? NaN : parseFloat(pct)])
    .filter(([, pct]) => Number.isFinite(pct))
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
    .map(([label, pct]) => ({ label, pct }))
}

const fmt = (pct) => `${pct >= 0 ? '+' : ''}${pct}%`

/**
 * @param {object} args
 * @param {Array<[string, string|number|null]>} args.mcx    MCX instruments and their % move today
 * @param {Array<[string, string|number|null]>} args.global International instruments and their % move
 * @param {boolean} args.preOpen MCX has not traded yet today, so its % moves are all 0 and mean nothing
 * @returns {string} text for the prompt
 */
export function buildLeadMoverBlock({ mcx, global, preOpen }) {
  const ranked = rankMovers(preOpen ? global : mcx)
  if (ranked.length === 0) {
    return 'MOVE RANKING: unavailable today. Do not say any instrument moved the most, the least, or more than another.'
  }
  const scope = preOpen
    ? 'MCX has not traded yet, so this ranks the overnight moves of international contracts'
    : 'ranked by size of today\'s % move among the MCX contracts'
  const lines = ranked.map((m, i) => `${i + 1}. ${m.label} ${fmt(m.pct)}`).join('\n')
  const top = ranked[0]
  const second = ranked[1]
  const close = second && Math.abs(Math.abs(top.pct) - Math.abs(second.pct)) < 0.1
  return [
    `MOVE RANKING (computed in code from the snapshot; ${scope}):`,
    lines,
    `LEAD MOVER = ${top.label} (${fmt(top.pct)}).${close ? ` ${second.label} is within 0.1 percentage points, so either may lead.` : ''}`,
    'This ranking is the only source for "largest", "biggest" or "most" claims. Never rank instruments any other way.',
  ].join('\n')
}
