/**
 * Pure helpers for the close-brief dry run (.github/workflows/close-dryrun.yml,
 * scripts/close-dryrun.mjs). The dry run drafts and gates a close brief on a
 * GitHub runner and publishes nothing: it exists to answer Phase 3 of the
 * consolidation plan, "does an on-time close pass the gate, and is it as
 * readable as the live one".
 *
 * Nothing here touches the disk or the clock except where a function takes
 * `now`/`env` as an argument, so every rule is unit-tested.
 */

const IST_OFFSET_MS = 5.5 * 3600 * 1000

/**
 * The prepare step deletes files and rewrites the close state in the working
 * tree, which on a developer machine would destroy a real published close.
 * It only runs on a GitHub Actions runner that the dry-run workflow marked.
 * @param {Record<string, string|undefined>} env
 * @param {string} [flag] the variable only the dry-run workflow sets
 * @returns {{ ok: boolean, reason?: string }}
 */
export function assertScratchWorkspace(env, flag = 'CLOSE_DRYRUN_SCRATCH') {
  if (env.GITHUB_ACTIONS !== 'true') return { ok: false, reason: 'not running on a GitHub Actions runner' }
  if (env[flag] !== '1') return { ok: false, reason: `${flag}=1 is not set (only the dry-run workflow sets it)` }
  return { ok: true }
}

/** Hours after 21:00 IST on the session date at which `now` falls (negative = before). */
export function hoursAfterSlot(now, session) {
  const slot = new Date(`${session}T21:00:00+05:30`)
  return Math.round(((now.getTime() - slot.getTime()) / 3600000) * 10) / 10
}

const median = (values) => {
  const s = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b)
  if (!s.length) return null
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : Math.round(((s[mid - 1] + s[mid]) / 2) * 10) / 10
}

/** The readable text of an MDX body: images, link targets, tags, heading marks, bullets and emphasis removed. */
export function proseOf(body) {
  return body
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-+]\s+/gm, '')
    .replace(/[*_`>|]/g, '')
}

/** Paragraphs and sentences of prose from proseOf(). Decimals and rupee amounts do not split a sentence. */
export function splitProse(prose) {
  const paragraphs = prose.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)
  const sentences = paragraphs
    .flatMap((p) => p.split(/(?<=[.!?])\s+(?=[A-Z₹$"'(\d])/))
    .map((s) => s.trim())
    .filter(Boolean)
  return { paragraphs, sentences }
}

/**
 * Plain, objective readability numbers for a draft. Not a score: words, how long
 * the sentences run, and how many figures the reader has to hold.
 * @param {string} mdx
 */
export function summarizeDraft(mdx) {
  const fm = mdx.match(/^---\n([\s\S]*?)\n---\n?/)
  const title = fm?.[1].match(/^title:\s*"(.+)"\s*$/m)?.[1] ?? null
  const body = fm ? mdx.slice(fm[0].length) : mdx
  const prose = proseOf(body)
  const { paragraphs, sentences } = splitProse(prose)
  const wordCounts = sentences.map((s) => s.split(/\s+/).filter(Boolean).length)
  const words = wordCounts.reduce((a, b) => a + b, 0)
  const figures = (prose.match(/[₹$]\s?\d[\d,]*(?:\.\d+)?|\d+(?:\.\d+)?\s?%/g) ?? []).length
  const r1 = (n) => Math.round(n * 10) / 10
  return {
    title,
    words,
    sentences: sentences.length,
    paragraphs: paragraphs.length,
    avgSentenceWords: sentences.length ? r1(words / sentences.length) : 0,
    longSentencePct: sentences.length ? Math.round((wordCounts.filter((n) => n > 30).length / sentences.length) * 100) : 0,
    figures,
  }
}

/** Typical numbers of the closes already published, to read a draft against. */
export function referenceFrom(summaries) {
  return {
    n: summaries.length,
    medianWords: median(summaries.map((s) => s.words)),
    medianAvgSentenceWords: median(summaries.map((s) => s.avgSentenceWords)),
    medianFigures: median(summaries.map((s) => s.figures)),
  }
}

/**
 * Issue lines of the publish gate's output (` - CODE: text`). The verdict
 * itself comes from the gate's exit code, never from this text.
 * @param {string} text
 */
export function parseGateIssues(text) {
  return (text ?? '')
    .split('\n')
    .map((l) => l.match(/^ - ([A-Z][A-Z0-9-]*): (.*)$/))
    .filter(Boolean)
    .map((m) => ({ code: m[1], text: m[2].trim() }))
}

const GATE_VERDICT = (exit) =>
  exit === 0 ? 'PASSED the gate' : exit === 1 ? 'BLOCKED by the gate (content rejection)' : 'GATE COULD NOT RUN (internal error, exit 2)'

/**
 * The one-line outcome that heads the run summary.
 * @param {{windowOk: boolean, snapshotExit: number|null, draftPath: string|null, gateExit: number|null}} s
 */
export function outcomeOf({ windowOk, snapshotExit, draftPath, gateExit }) {
  if (!windowOk) return 'NOT RUN: outside the 21:00-06:00 IST window, or no MCX session to report on'
  if (snapshotExit != null && snapshotExit !== 0) {
    return snapshotExit === 3
      ? 'NO DRAFT: Kite session expired (snapshot exit 3)'
      : `NO DRAFT: market snapshot failed (exit ${snapshotExit})`
  }
  if (!draftPath) return 'NO DRAFT: the generator wrote no file'
  if (gateExit == null) return 'DRAFT WRITTEN, gate did not run'
  return `DRAFT ${GATE_VERDICT(gateExit)}`
}

// A pipe inside a value would end the markdown table cell early.
const esc = (v) => String(v).replace(/\|/g, '\\|')
const cell = (v) => (v == null ? 'n/a' : esc(v))

/**
 * Markdown for $GITHUB_STEP_SUMMARY. Never includes the draft's body.
 * @param {object} p
 */
export function renderSummary(p) {
  const lines = []
  lines.push(`## Close brief dry run: session ${p.session ?? 'n/a'}`)
  lines.push('')
  lines.push(`**${outcomeOf(p)}**`)
  lines.push('')
  lines.push('Publishes nothing: this job has read-only repository access and no commit step.')
  lines.push('')
  lines.push('| Check | Value |')
  lines.push('|---|---|')
  lines.push(`| Started | ${p.startedAtIST ?? 'n/a'} |`)
  lines.push(`| After the 21:00 IST slot | ${p.lateHours == null ? 'n/a' : `${p.lateHours} h`} |`)
  lines.push(`| Snapshot exit | ${cell(p.snapshotExit)} |`)
  lines.push(`| Gate exit | ${cell(p.gateExit)} |`)
  lines.push('')

  const d = p.draft
  const live = p.live
  const ref = p.reference
  if (d) {
    lines.push('### Readability: this draft against the live close')
    lines.push('')
    lines.push('| | This draft | Live close today | Median of last ' + (ref?.n ?? 0) + ' published |')
    lines.push('|---|---|---|---|')
    lines.push(`| Words | ${d.words} | ${cell(live?.words)} | ${cell(ref?.medianWords)} |`)
    lines.push(`| Words per sentence | ${d.avgSentenceWords} | ${cell(live?.avgSentenceWords)} | ${cell(ref?.medianAvgSentenceWords)} |`)
    lines.push(`| Sentences over 30 words | ${d.longSentencePct}% | ${live ? live.longSentencePct + '%' : 'n/a'} | n/a |`)
    lines.push(`| Figures (₹, $, %) | ${d.figures} | ${cell(live?.figures)} | ${cell(ref?.medianFigures)} |`)
    lines.push(`| Title | ${esc(d.title ?? 'n/a')} | ${esc(live?.title ?? 'none published yet')} | |`)
    lines.push('')
  }

  if (p.gateIssues?.length) {
    lines.push('### Gate issues')
    lines.push('')
    for (const i of p.gateIssues) lines.push(`- \`${i.code}\`: ${i.text}`)
    lines.push('')
  }
  return lines.join('\n')
}
