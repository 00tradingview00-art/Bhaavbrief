#!/usr/bin/env node
/**
 * Morning-brief prompt dry run, command-line side. Used only by
 * .github/workflows/brief-v6-dryrun.yml, on a throwaway GitHub runner:
 *
 *   node scripts/brief-dryrun.mjs run
 *       Drafts one brief with the previous prompt (brief_v5, the control) and three
 *       with the live prompt (brief_v6) on today's live data, and runs every draft
 *       through the UNCHANGED publish gate and compliance lint. Each draft is
 *       kept under .brief-dryrun/drafts/ (the workflow uploads that folder as a
 *       run artifact) and then discarded from the working tree, so every draft
 *       starts from the same state. Refuses to run anywhere except an Actions
 *       runner marked by BRIEF_DRYRUN_SCRATCH (see assertScratchWorkspace).
 *
 *   node scripts/brief-dryrun.mjs report
 *       Writes the run summary (verdicts, readability and rule checks of each
 *       draft next to today's live brief and the last five published) to stdout
 *       and, when set, $GITHUB_STEP_SUMMARY. Never prints a draft's body. Always
 *       exits 0: a dry run reports, it never fails a build.
 *
 * How the candidate prompt reaches the generator without a code change:
 * scripts/generate-brief.js loads prompts/<PROMPT_VERSION>.md and PROMPT_VERSION
 * is 'brief_v6' since 18 Dec 2026. For the control draft this script writes the
 * v5 text over prompts/brief_v6.md IN THE RUNNER'S WORKSPACE, and puts v6 back
 * afterwards. If PROMPT_VERSION is anything other than 'brief_v6' the run
 * refuses (see liveVersionOk), so this can never again compare a prompt with
 * itself without saying so. The rules live in scripts/lib/briefDryRun.mjs (unit-tested); this
 * file only does the file, process and environment plumbing.
 */

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { todayIST } from './lib/holidays.js'
import { assertScratchWorkspace, parseGateIssues } from './lib/closeDryRun.mjs'
import {
  BRIEF_SCRATCH_FLAG, V6_BUDGETS, briefMetrics, referenceFromMetrics, draftVerdict, renderSummary, liveVersionOk,
} from './lib/briefDryRun.mjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const BRIEFS_DIR = path.join(ROOT, 'content/briefs')
const V5_PATH = path.join(ROOT, 'prompts/brief_v5.md')   // the previous prompt, kept unchanged: the control
const V6_PATH = path.join(ROOT, 'prompts/brief_v6.md')   // the live prompt: the file the generator reads
const GENERATOR = path.join(ROOT, 'scripts/generate-brief.js')
const EXPECTED_LIVE_VERSION = 'brief_v6'
const SCRATCH = path.join(ROOT, '.brief-dryrun')
const DRAFTS_DIR = path.join(SCRATCH, 'drafts')
const RESULTS_FILE = path.join(SCRATCH, 'results.json')
const LIVE_COPY = path.join(SCRATCH, 'live.mdx')
const SNAPSHOT = 'data/market-snapshot.json'
const RECENT_COUNT = 5

// The control comes first so a generator or gate problem shows on the live prompt too.
const PLAN = [
  { label: 'v5 control', prompt: 'v5' },
  { label: 'v6 #1', prompt: 'v6' },
  { label: 'v6 #2', prompt: 'v6' },
  { label: 'v6 #3', prompt: 'v6' },
]

// What a draft changes that the next draft must not inherit (same list as
// scripts/run-brief-attempts.mjs): the story-arc state and the edge ledger.
const RESTORE_BETWEEN_DRAFTS = ['data/story-arcs.json', 'data/edge-ledger.json']

const read = (f) => fs.readFileSync(f, 'utf8')
const sha12 = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 12)
const slug = (label) => label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
const editionOf = (file) => Number(file.match(/\d+/)[0])
const briefRel = (edition) => `content/briefs/edition-${String(edition).padStart(3, '0')}.mdx`

function dateIST(mdx) {
  const m = mdx.match(/^date:\s*"?([^"\n]+)"?/m)
  return m ? todayIST(new Date(m[1].trim()).getTime()) : null
}

/** Runs a command, echoes its output like the live workflow does, and returns its exit code and text. */
function sh(cmd, args, extraEnv = {}, timeoutMinutes = 5) {
  const r = spawnSync(cmd, args, {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    timeout: timeoutMinutes * 60 * 1000,
    env: { ...process.env, ...extraEnv },
  })
  const output = `${r.stdout ?? ''}${r.stderr ?? ''}`
  process.stdout.write(output)
  // A process killed by a signal or a timeout has no exit status: that is the step breaking, not a rejection.
  return { status: r.status ?? 2, output }
}

function runDrafts() {
  const guard = assertScratchWorkspace(process.env, BRIEF_SCRATCH_FLAG)
  if (!guard.ok) {
    console.error(`brief-dryrun run refused: ${guard.reason}. Nothing was changed.`)
    process.exit(1)
  }
  const live = liveVersionOk(read(GENERATOR), EXPECTED_LIVE_VERSION)
  if (!live.ok) {
    console.error(`brief-dryrun run refused: ${live.reason}. Nothing was changed.`)
    process.exit(1)
  }
  fs.mkdirSync(DRAFTS_DIR, { recursive: true })

  const today = todayIST()
  const files = fs.readdirSync(BRIEFS_DIR).filter((f) => /^edition-\d+\.mdx$/.test(f)).sort()
  const lastFile = files.at(-1)
  const liveFile = lastFile && dateIST(read(path.join(BRIEFS_DIR, lastFile))) === today ? lastFile : null
  const edition = liveFile ? editionOf(liveFile) : (lastFile ? editionOf(lastFile) + 1 : 1)

  // The reference: the last published briefs before this edition.
  const reference = referenceFromMetrics(
    files
      .filter((f) => editionOf(f) < edition)
      .slice(-RECENT_COUNT)
      .map((f) => briefMetrics(read(path.join(BRIEFS_DIR, f)))),
  )

  // Today's brief as the live pipeline published it: keep a copy for the
  // report, then remove it from this workspace so the generator drafts its own.
  if (liveFile) {
    fs.copyFileSync(path.join(BRIEFS_DIR, liveFile), LIVE_COPY)
    fs.rmSync(path.join(BRIEFS_DIR, liveFile))
  }

  const v5Text = read(V5_PATH)
  const v6Text = read(V6_PATH)
  const results = {
    edition,
    today,
    liveFile,
    reference,
    promptHashes: { v5: sha12(v5Text), v6: sha12(v6Text) },
    drafts: [],
    fatal: null,
  }
  console.log(`Dry run for edition ${edition} (${today}); live brief ${liveFile ?? 'not published yet'}; reference: ${reference.n} briefs.`)

  const target = path.join(ROOT, briefRel(edition))
  try {
    for (const spec of PLAN) {
      console.log(`\n=== ${spec.label} (prompt ${spec.prompt}) ===\n`)
      fs.writeFileSync(V6_PATH, spec.prompt === 'v6' ? v6Text : v5Text)
      // FORCE skips the morning-window and already-published guards only; holidays still skip.
      const gen = sh('node', ['scripts/generate-brief.js'], { EDITION: String(edition), FORCE: '1' }, 8)
      const rec = { ...spec, generateExit: gen.status, draftPath: null, gateExit: null, lintExit: null, gateIssues: [], lintIssues: [] }

      if (fs.existsSync(target)) {
        const dest = path.join(DRAFTS_DIR, `${slug(spec.label)}.mdx`)
        fs.copyFileSync(target, dest)
        rec.draftPath = path.relative(ROOT, dest)
        console.log(`\n--- publish gate: ${spec.label} ---`)
        const gate = sh('node', ['scripts/validate-brief.mjs', SNAPSHOT, briefRel(edition)])
        rec.gateExit = gate.status
        rec.gateIssues = parseGateIssues(gate.output)
        console.log(`\n--- compliance lint: ${spec.label} ---`)
        const lint = sh('node', ['scripts/compliance-lint.mjs', SNAPSHOT, briefRel(edition)])
        rec.lintExit = lint.status
        rec.lintIssues = parseGateIssues(lint.output)
      }
      rec.verdict = draftVerdict(rec)
      results.drafts.push(rec)

      // Back to the same starting state for the next draft.
      if (fs.existsSync(target)) fs.rmSync(target)
      const restore = spawnSync('git', ['checkout', 'HEAD', '--', ...RESTORE_BETWEEN_DRAFTS], { cwd: ROOT, stdio: 'inherit' })
      if (restore.status !== 0) throw new Error(`could not restore ${RESTORE_BETWEEN_DRAFTS.join(', ')} (git exit ${restore.status})`)
    }
  } catch (e) {
    results.fatal = e.message
    console.error(`brief-dryrun stopped early: ${e.message}`)
  } finally {
    fs.writeFileSync(V6_PATH, v6Text)
    fs.writeFileSync(RESULTS_FILE, JSON.stringify(results, null, 2))
  }
}

function report() {
  const env = process.env
  let results = null
  try { results = JSON.parse(read(RESULTS_FILE)) } catch { /* run did not start or found nothing */ }
  let snapshot = null
  try { snapshot = JSON.parse(read(path.join(ROOT, SNAPSHOT))) } catch { /* edge check shows n/a */ }

  const drafts = (results?.drafts ?? []).map((d) => {
    const file = d.draftPath ? path.join(ROOT, d.draftPath) : null
    const metrics = file && fs.existsSync(file)
      ? briefMetrics(read(file), { snapshot, budgets: d.prompt === 'v6' ? V6_BUDGETS : null })
      : null
    return { ...d, metrics }
  })
  const live = fs.existsSync(LIVE_COPY) ? briefMetrics(read(LIVE_COPY), { snapshot }) : null

  const num = (v) => (v === undefined || v === '' ? null : Number(v))
  const startedAt = env.STARTED_AT ? new Date(env.STARTED_AT) : new Date()
  const startedAtIST = new Date(startedAt.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' IST'

  const md = renderSummary({
    edition: results?.edition ?? null,
    dateIST: results?.today ?? null,
    startedAtIST,
    snapshotExit: num(env.SNAPSHOT_EXIT),
    promptHashes: results?.promptHashes ?? null,
    live,
    reference: results?.reference ?? null,
    drafts,
    fatal: results?.fatal ?? null,
  })

  // In the job log as well as the job summary: the summary page only renders for a signed-in viewer.
  console.log(md)
  if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY, md + '\n')
}

const cmd = process.argv[2]
if (cmd === 'run') runDrafts()
else if (cmd === 'report') { try { report() } catch (e) { console.error(`brief-dryrun report failed (non-fatal): ${e.message}`) } }
else { console.error('usage: brief-dryrun.mjs run|report'); process.exit(2) }
