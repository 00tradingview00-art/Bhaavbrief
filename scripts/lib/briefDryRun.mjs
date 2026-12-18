/**
 * Pure helpers for the morning-brief prompt dry run
 * (.github/workflows/brief-v6-dryrun.yml, scripts/brief-dryrun.mjs).
 *
 * The dry run drafts briefs on a throwaway GitHub runner with the candidate
 * prompt (prompts/brief_v6.md) and with the live one (brief_v5) as a control,
 * runs each draft through the UNCHANGED publish gate and compliance lint, and
 * publishes nothing. These helpers turn a draft into plain numbers so the two
 * prompts can be read side by side. Nothing here touches the disk or the clock.
 *
 * Only the sections the model writes are measured. The injected Key Number
 * line, "Yesterday's Edge" block and Price Bridge table are not the prompt's
 * work and would distort sentence counts.
 */

import { proseOf, splitProse } from './closeDryRun.mjs'

export const BRIEF_SCRATCH_FLAG = 'BRIEF_DRYRUN_SCRATCH'

/** Per-section word limits stated in prompts/brief_v6.md (Edge and Tomorrow count the text after the label). */
export const V6_BUDGETS = {
  'Macro Thread': 60,
  'Narrative': 50,
  'The Market Is Saying': 110,
  'Historical Context': 70,
  'What Kills It': 50,
  'Who Is Affected': 90,
  'Edge of the Day': 35,
  'Tomorrow': 40,
}

export const EXPECTED_SECTIONS = Object.keys(V6_BUDGETS)

// Order matters: the first match wins; any other "## ..." heading is the day's narrative section.
const HEADING_KEYS = [
  [/macro thread/i, 'Macro Thread'],
  [/the market is saying/i, 'The Market Is Saying'],
  [/historical context/i, 'Historical Context'],
  [/what kills it/i, 'What Kills It'],
  [/who is affected/i, 'Who Is Affected'],
]

/** Terms v6 asks the model not to reuse across sections. */
const WATCHED_TERMS = ['premium', 'signal', 'narrative', 'unwind', 'historically']

const median = (values) => {
  const s = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b)
  if (!s.length) return null
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : Math.round(((s[mid - 1] + s[mid]) / 2) * 10) / 10
}
const r1 = (n) => Math.round(n * 10) / 10
const pct = (part, whole) => (whole ? Math.round((part / whole) * 100) : 0)
const FIGURE = /[₹$]\s?\d[\d,]*(?:\.\d+)?|\d+(?:\.\d+)?\s?%/g

/** The model-written part of a brief: from "## Macro Thread" to just before the trailing "[Related: ...]" link. */
export function narrativeOf(mdx) {
  const start = mdx.search(/^##\s*Macro Thread\b/im)
  if (start < 0) return null
  let text = mdx.slice(start)
  const end = text.search(/^\[Related:/m)
  if (end >= 0) text = text.slice(0, end)
  return text.trim()
}

/**
 * The model-written sections in order: { key, heading, text, words }.
 * `text` excludes the heading line and the "Edge of the Day:" / "Tomorrow:" label.
 */
export function sectionsOf(mdx) {
  const narrative = narrativeOf(mdx)
  if (!narrative) return []
  const sections = []
  let current = null
  const open = (key, heading, first = '') => {
    current = { key, heading, lines: first ? [first] : [] }
    sections.push(current)
  }
  for (const line of narrative.split('\n')) {
    let m
    if ((m = line.match(/^##\s+(.*)$/))) {
      const heading = m[1].trim()
      open(HEADING_KEYS.find(([re]) => re.test(heading))?.[1] ?? 'Narrative', heading)
    } else if ((m = line.match(/^\*\*Edge of the Day:\*\*\s*(.*)$/))) {
      open('Edge of the Day', 'Edge of the Day', m[1])
    } else if ((m = line.match(/^\*\*Tomorrow:\*\*\s*(.*)$/))) {
      open('Tomorrow', 'Tomorrow', m[1])
    } else if (current) {
      current.lines.push(line)
    }
  }
  return sections.map((s) => {
    const text = s.lines.join('\n').trim()
    return { key: s.key, heading: s.heading, text, words: proseOf(text).split(/\s+/).filter(Boolean).length }
  })
}

function frontmatterValue(mdx, name) {
  const fm = mdx.match(/^---\n([\s\S]*?)\n---/)
  return fm?.[1].match(new RegExp(`^${name}:\\s*"?([^"\\n]*)"?\\s*$`, 'm'))?.[1] ?? null
}

/**
 * How far the brief's "Edge of the Day" level sits from the live price, in the
 * direction the edge asks about (above: level over price; below: level under
 * price). v6 requires at least 1%.
 * @returns {{present: boolean, metric?: string, level?: number, condition?: string, price?: number|null, distancePct?: number|null, ok?: boolean|null}}
 */
export function edgeCheck(mdx, snapshot) {
  const metric = frontmatterValue(mdx, 'edgeMetric')
  const levelRaw = frontmatterValue(mdx, 'edgeLevel')
  const condition = frontmatterValue(mdx, 'edgeCondition')
  const level = levelRaw == null || levelRaw === '' ? NaN : Number(levelRaw)
  if (!metric || !Number.isFinite(level) || !condition) return { present: false }
  const price = snapshot?.instruments?.[metric]?.price
  if (!(price > 0) || (condition !== 'above' && condition !== 'below')) {
    return { present: true, metric, level, condition, price: price > 0 ? price : null, distancePct: null, ok: null }
  }
  const raw = ((condition === 'above' ? level - price : price - level) / price) * 100
  // The 1% test uses the unrounded distance (0.95% must not round up into a pass),
  // with a tiny tolerance because 80.8 - 80 is 0.79999... in floating point.
  return { present: true, metric, level, condition, price, distancePct: r1(raw), ok: raw + 1e-9 >= 1 }
}

/**
 * Plain, objective numbers for one brief's model-written sections.
 * @param {string} mdx
 * @param {{snapshot?: object, budgets?: Record<string, number>|null}} [opts]
 */
export function briefMetrics(mdx, { snapshot = null, budgets = null } = {}) {
  const sections = sectionsOf(mdx)
  const text = sections.map((s) => s.text).join('\n\n')
  const { sentences } = splitProse(proseOf(text))
  const lengths = sentences.map((s) => s.split(/\s+/).filter(Boolean).length)
  const words = lengths.reduce((a, b) => a + b, 0)
  const macro = sections.find((s) => s.key === 'Macro Thread')
  const firstSentence = macro ? (splitProse(proseOf(macro.text)).sentences[0] ?? '') : ''
  const lower = (s) => s.text.toLowerCase()
  const reusedTerms = WATCHED_TERMS
    .map((term) => ({ term, sections: sections.filter((s) => lower(s).includes(term)).length }))
    .filter((t) => t.sections > 1)
  const foundKeys = new Set(sections.map((s) => s.key))
  return {
    title: frontmatterValue(mdx, 'title'),
    words,
    sentences: lengths.length,
    avgSentenceWords: lengths.length ? r1(words / lengths.length) : 0,
    medianSentenceWords: median(lengths),
    maxSentenceWords: lengths.length ? Math.max(...lengths) : 0,
    pctOver22: pct(lengths.filter((n) => n > 22).length, lengths.length),
    pctOver28: pct(lengths.filter((n) => n > 28).length, lengths.length),
    figures: (proseOf(text).match(FIGURE) ?? []).length,
    sentencesOver2Figures: sentences.filter((s) => (s.match(FIGURE) ?? []).length > 2).length,
    leadsWithFigure: /\d/.test(firstSentence.split(/\s+/).slice(0, 6).join(' ')),
    contraryRead: (text.match(/contrary read|twist worth watching/gi) ?? []).length,
    reusedTerms,
    headingAnnotations: sections.filter((s) => /\(\s*max\s*\d+\s*words?\s*\)/i.test(s.heading)).map((s) => s.heading),
    missingSections: EXPECTED_SECTIONS.filter((k) => !foundKeys.has(k)),
    sections: sections.map((s) => ({
      key: s.key,
      words: s.words,
      budget: budgets?.[s.key] ?? null,
      over: budgets?.[s.key] != null && s.words > budgets[s.key],
    })),
    edge: edgeCheck(mdx, snapshot),
  }
}

/** Typical numbers of the briefs already published, to read a draft against. */
export function referenceFromMetrics(list) {
  return {
    n: list.length,
    medianWords: median(list.map((m) => m.words)),
    medianAvgSentenceWords: median(list.map((m) => m.avgSentenceWords)),
    medianPctOver22: median(list.map((m) => m.pctOver22)),
    medianMaxSentenceWords: median(list.map((m) => m.maxSentenceWords)),
    medianSentencesOver2Figures: median(list.map((m) => m.sentencesOver2Figures)),
  }
}

/**
 * One draft's verdict from the exit codes of the generator, the publish gate
 * and the compliance lint (0 pass, 1 content rejection, 2 or other = the check
 * itself could not run).
 */
export function draftVerdict({ draftPath, generateExit, gateExit, lintExit }) {
  if (!draftPath) return generateExit ? `NO DRAFT (generator exit ${generateExit})` : 'NO DRAFT (generator wrote no file)'
  if (gateExit == null) return 'gate did not run'
  if (gateExit >= 2 || (lintExit != null && lintExit >= 2)) return 'GATE OR LINT COULD NOT RUN'
  if (gateExit === 1 && lintExit === 1) return 'BLOCKED by gate and lint'
  if (gateExit === 1) return 'BLOCKED by gate'
  if (lintExit === 1) return 'BLOCKED by lint'
  return 'PASS'
}

/** The one line that heads the run summary. */
export function headline({ snapshotExit, drafts }) {
  if (snapshotExit != null && snapshotExit !== 0) {
    return snapshotExit === 3
      ? 'NO DRAFTS: Kite session expired (snapshot exit 3)'
      : `NO DRAFTS: market snapshot failed (exit ${snapshotExit})`
  }
  if (!drafts?.length) return 'NO DRAFTS: the dry run did not produce any'
  const group = (prompt) => drafts.filter((d) => d.prompt === prompt)
  const passed = (list) => list.filter((d) => d.verdict === 'PASS').length
  const v6 = group('v6')
  const v5 = group('v5')
  const v5Text = v5.length ? `; v5 control: ${v5.map((d) => (d.verdict === 'PASS' ? 'passed' : d.verdict.toLowerCase())).join(', ')}` : ''
  return `v6: ${passed(v6)} of ${v6.length} drafts passed gate and lint${v5Text}`
}

// A pipe inside a value would end the markdown table cell early.
const esc = (v) => String(v).replace(/\|/g, '\\|')
const cell = (v) => (v == null ? 'n/a' : esc(v))
const yesNo = (v) => (v == null ? 'n/a' : v ? 'yes' : 'no')

/**
 * Markdown for the job summary and the job log. Never contains a draft's body.
 * @param {object} p
 */
export function renderSummary(p) {
  const L = []
  const drafts = p.drafts ?? []
  L.push(`## Brief prompt dry run: edition ${p.edition ?? 'n/a'}, ${p.dateIST ?? 'n/a'}`)
  L.push('')
  L.push(`**${headline(p)}**`)
  L.push('')
  L.push('Publishes nothing: read-only repository access, no commit step. Draft bodies are in the run artifact, not in this log.')
  L.push('')
  if (p.fatal) {
    L.push(`**Stopped early:** ${esc(p.fatal)}`)
    L.push('')
  }
  L.push('| Check | Value |')
  L.push('|---|---|')
  L.push(`| Started | ${p.startedAtIST ?? 'n/a'} |`)
  L.push(`| Snapshot exit | ${cell(p.snapshotExit)} |`)
  L.push(`| v6 prompt file (sha256, first 12) | ${cell(p.promptHashes?.v6)} |`)
  L.push(`| v5 prompt file (sha256, first 12) | ${cell(p.promptHashes?.v5)} |`)
  L.push('')
  if (!drafts.length) return L.join('\n')

  L.push('### Gate and lint, per draft')
  L.push('')
  L.push('| Draft | Prompt | Generator exit | Gate exit | Lint exit | Verdict |')
  L.push('|---|---|---|---|---|---|')
  for (const d of drafts) {
    L.push(`| ${esc(d.label)} | ${d.prompt} | ${cell(d.generateExit)} | ${cell(d.gateExit)} | ${cell(d.lintExit)} | ${esc(d.verdict)} |`)
  }
  L.push('')

  const measured = drafts.filter((d) => d.metrics)
  if (measured.length) {
    const cols = [
      ...(p.live ? [{ name: `Live #${p.edition} (v5)`, m: p.live }] : []),
      ...measured.map((d) => ({ name: d.label, m: d.metrics })),
    ]
    const ref = p.reference
    const row = (label, pick, refValue) =>
      `| ${label} | ${cols.map((c) => cell(pick(c.m))).join(' | ')} | ${cell(refValue)} |`
    L.push('### Readability and rules (model-written sections only)')
    L.push('')
    L.push(`| | ${cols.map((c) => esc(c.name)).join(' | ')} | Median of last ${ref?.n ?? 0} published |`)
    L.push(`|---|${cols.map(() => '---').join('|')}|---|`)
    L.push(row('Words', (m) => m.words, ref?.medianWords))
    L.push(row('Words per sentence', (m) => m.avgSentenceWords, ref?.medianAvgSentenceWords))
    L.push(row('Median sentence (words)', (m) => m.medianSentenceWords, null))
    L.push(row('Longest sentence (words)', (m) => m.maxSentenceWords, ref?.medianMaxSentenceWords))
    L.push(row('Sentences over 22 words (v6 cap)', (m) => `${m.pctOver22}%`, ref?.medianPctOver22 == null ? null : `${ref.medianPctOver22}%`))
    L.push(row('Sentences over 28 words (v6 ceiling)', (m) => `${m.pctOver28}%`, null))
    L.push(row('Sentences with 3+ figures (v6: max 2)', (m) => m.sentencesOver2Figures, ref?.medianSentencesOver2Figures))
    L.push(row('First sentence leads with a figure', (m) => yesNo(m.leadsWithFigure), null))
    L.push(row('"Contrary read" / "twist" phrases', (m) => m.contraryRead, null))
    L.push(row('Watched terms reused across sections', (m) => (m.reusedTerms.length ? m.reusedTerms.map((t) => `${t.term} x${t.sections}`).join(', ') : 'none'), null))
    L.push(row('Heading carries "(max N words)"', (m) => yesNo(m.headingAnnotations.length > 0), null))
    L.push(row('Missing sections', (m) => (m.missingSections.length ? m.missingSections.join(', ') : 'none'), null))
    L.push(row('Edge level 1%+ from live price', (m) => (m.edge.present ? (m.edge.ok == null ? 'n/a' : `${yesNo(m.edge.ok)} (${m.edge.distancePct}%)`) : 'no edge fields'), null))
    L.push(row('Title', (m) => m.title, null))
    L.push('')

    const withBudget = measured.filter((d) => d.metrics.sections.some((s) => s.budget != null))
    if (withBudget.length) {
      L.push('### Section words against the v6 budget')
      L.push('')
      L.push(`| Section | Budget | ${withBudget.map((d) => esc(d.label)).join(' | ')} |`)
      L.push(`|---|---|${withBudget.map(() => '---').join('|')}|`)
      for (const key of EXPECTED_SECTIONS) {
        const vals = withBudget.map((d) => {
          const s = d.metrics.sections.find((x) => x.key === key)
          return s ? `${s.words}${s.over ? ' (over)' : ''}` : 'missing'
        })
        L.push(`| ${key} | ${V6_BUDGETS[key]} | ${vals.join(' | ')} |`)
      }
      L.push('')
    }
  }

  const issues = drafts.filter((d) => d.gateIssues?.length || d.lintIssues?.length)
  if (issues.length) {
    L.push('### Gate and lint issues')
    L.push('')
    for (const d of issues) {
      L.push(`**${esc(d.label)}**`)
      for (const i of d.gateIssues ?? []) L.push(`- gate \`${i.code}\`: ${i.text}`)
      for (const i of d.lintIssues ?? []) L.push(`- lint \`${i.code}\`: ${i.text}`)
      L.push('')
    }
  }
  return L.join('\n')
}

/**
 * The dry run swaps the control prompt into the file the generator reads, so it is only correct
 * for one live version. Refuses to run when scripts/generate-brief.js points at another one.
 */
export function liveVersionOk(generatorSource, expected) {
  const m = generatorSource.match(/const PROMPT_VERSION = '([^']+)'/)
  if (!m) return { ok: false, reason: 'could not read PROMPT_VERSION from scripts/generate-brief.js' }
  if (m[1] !== expected) {
    return { ok: false, reason: `PROMPT_VERSION is '${m[1]}', not '${expected}'; update scripts/brief-dryrun.mjs before running a dry run` }
  }
  return { ok: true }
}
