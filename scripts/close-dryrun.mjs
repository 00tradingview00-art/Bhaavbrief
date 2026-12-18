#!/usr/bin/env node
/**
 * Close-brief dry run, command-line side. Used only by
 * .github/workflows/close-dryrun.yml, on a throwaway GitHub runner:
 *
 *   node scripts/close-dryrun.mjs prepare
 *       Records the close already published for this session (if any) and its
 *       recent predecessors, then removes today's close and resets the close
 *       state IN THE RUNNER'S WORKSPACE so the unchanged generator drafts its
 *       own. Refuses to run anywhere else (see assertScratchWorkspace).
 *
 *   node scripts/close-dryrun.mjs report
 *       Writes the run summary (outcome, readability against the live close,
 *       gate issues) to stdout (the job log) and, when set, to
 *       $GITHUB_STEP_SUMMARY. Never prints the draft's body. Always exits 0: a
 *       dry run reports, it never fails a build.
 *
 * The rules live in scripts/lib/closeDryRun.mjs (unit-tested); this file only
 * does the file and environment plumbing.
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { tradingSessionDate } from './lib/mcxSession.js'
import { isCloseBriefFile } from './lib/closeBriefDates.mjs'
import {
  assertScratchWorkspace, summarizeDraft, referenceFrom, parseGateIssues, hoursAfterSlot, renderSummary,
} from './lib/closeDryRun.mjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const ARTICLES = path.join(ROOT, 'content/articles')
const STATE_FILE = path.join(ROOT, 'data/evening-brief-state.json')
const SCRATCH = path.join(ROOT, '.close-dryrun')
const CONTEXT_FILE = path.join(SCRATCH, 'context.json')
const RECENT_COUNT = 5

const setOutput = (k, v) => { if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${v}\n`) }
const readText = (f) => fs.readFileSync(f, 'utf8')

function prepare() {
  const guard = assertScratchWorkspace(process.env)
  if (!guard.ok) {
    console.error(`close-dryrun prepare refused: ${guard.reason}. Nothing was changed.`)
    process.exit(1)
  }

  const session = tradingSessionDate()
  setOutput('session', session ?? '')
  if (!session) {
    console.log('No MCX session to report on: nothing to prepare.')
    return
  }

  fs.mkdirSync(SCRATCH, { recursive: true })
  const files = fs.readdirSync(ARTICLES)

  // Closes already published, newest first, for the readability reference. The
  // generator always names them <session>-mcx-close-...; the session being
  // drafted is excluded.
  const recent = files
    .filter((f) => f.includes('-mcx-close-') && !isCloseBriefFile(f, session))
    .sort()
    .reverse()
    .slice(0, RECENT_COUNT)
    .map((f) => summarizeDraft(readText(path.join(ARTICLES, f))))

  // The close the live pipeline already published for this session, if any.
  const existing = files.filter((f) => isCloseBriefFile(f, session))
  const live = existing.length ? summarizeDraft(readText(path.join(ARTICLES, existing[0]))) : null

  fs.writeFileSync(CONTEXT_FILE, JSON.stringify({ session, live, reference: referenceFrom(recent) }, null, 2))

  // Reset exactly what the generator's "already published" guard reads, in this
  // workspace only, so the dry run drafts its own brief.
  for (const f of existing) fs.rmSync(path.join(ARTICLES, f))
  fs.writeFileSync(STATE_FILE, JSON.stringify({ lastEveningDate: null }, null, 2))
  console.log(`Prepared session ${session}: ${existing.length} existing close file(s) removed from this runner's workspace; ${recent.length} recent closes recorded.`)
}

function report() {
  let context = {}
  try { context = JSON.parse(readText(CONTEXT_FILE)) } catch { /* prepare did not run or found no session */ }

  const env = process.env
  const session = env.SESSION || context.session || null
  const windowOk = env.WINDOW_OK === 'true'
  const num = (v) => (v === undefined || v === '' ? null : Number(v))
  const draftPath = env.DRAFT && fs.existsSync(path.join(ROOT, env.DRAFT)) ? env.DRAFT : null
  const draft = draftPath ? summarizeDraft(readText(path.join(ROOT, draftPath))) : null

  let gateText = ''
  if (env.GATE_LOG && fs.existsSync(env.GATE_LOG)) gateText = readText(env.GATE_LOG)

  const startedAt = env.STARTED_AT ? new Date(env.STARTED_AT) : new Date()
  const startedAtIST = new Date(startedAt.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' IST'

  const md = renderSummary({
    session,
    startedAtIST,
    lateHours: session ? hoursAfterSlot(startedAt, session) : null,
    windowOk,
    snapshotExit: num(env.SNAPSHOT_EXIT),
    gateExit: num(env.GATE_EXIT),
    draftPath,
    draft,
    live: context.live ?? null,
    reference: context.reference ?? null,
    gateIssues: parseGateIssues(gateText),
  })

  // Always in the job log as well as the job summary: the summary page only
  // renders for a signed-in viewer, while the log is readable with `gh run view --log`.
  console.log(md)
  if (env.GITHUB_STEP_SUMMARY) fs.appendFileSync(env.GITHUB_STEP_SUMMARY, md + '\n')
}

const cmd = process.argv[2]
if (cmd === 'prepare') prepare()
else if (cmd === 'report') { try { report() } catch (e) { console.error(`close-dryrun report failed (non-fatal): ${e.message}`) } }
else { console.error('usage: close-dryrun.mjs prepare|report'); process.exit(2) }
