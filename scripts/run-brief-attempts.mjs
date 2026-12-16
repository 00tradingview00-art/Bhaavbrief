#!/usr/bin/env node
/**
 * Generates the morning brief and runs it through the publish gate and the
 * banned-phrase lint, with one more draft allowed after a content rejection.
 * Replaces the three workflow steps "Generate brief MDX", "Validate brief
 * (publish gate)" and "Compliance lint" so that the retry decision lives in one
 * tested place (scripts/lib/briefAttempts.mjs) instead of workflow shell.
 *
 * Needs EDITION (the next edition number) and ANTHROPIC_API_KEY, like the three
 * scripts it runs. In GitHub Actions it writes these step outputs:
 *   rejected         "true" when the final draft was rejected by the gate or the
 *                    lint (a legitimate rejection: the workflow stays silent)
 *   validate_exit    last exit code of validate-brief.mjs ("" if it did not run)
 *   compliance_exit  last exit code of compliance-lint.mjs ("" if it did not run)
 *   attempts         how many drafts were generated
 *   outcome          passed | no-brief | rejected | gate-error | generate-failed
 *
 * Exit 0 = a draft passed, or there was nothing to publish today.
 * Exit 1 = rejected twice (silent), or the generator failed (alert).
 * Exit 2 or other = the gate or the lint could not run (alert).
 */

import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import { runBriefAttempts } from './lib/briefAttempts.mjs'

const edition = process.env.EDITION
if (!edition) {
  console.error('EDITION is not set')
  process.exit(2)
}
const briefPath = `content/briefs/edition-${String(edition).padStart(3, '0')}.mdx`
const snapshotPath = 'data/market-snapshot.json'

const COMMANDS = {
  generate: ['scripts/generate-brief.js'],
  validate: ['scripts/validate-brief.mjs', snapshotPath, briefPath],
  lint:     ['scripts/compliance-lint.mjs', snapshotPath, briefPath],
}

function run(step) {
  console.log(`\n▶ ${step}: node ${COMMANDS[step].join(' ')}\n`)
  const r = spawnSync('node', COMMANDS[step], { stdio: 'inherit', env: process.env })
  // A process killed by a signal has no exit status; that is the step breaking, not a rejection.
  return r.status ?? 2
}

// Everything a rejected draft changed that a second draft must not inherit:
// the draft itself, the story-arc state (generate-brief.js detects arcs right
// after writing the draft) and the edge ledger (it appends yesterday's
// resolution on every run, so a second run would append it twice). The gate log
// is deliberately kept: it is append-only and the rejection belongs in it.
const RESTORE_ON_RETRY = ['data/story-arcs.json', 'data/edge-ledger.json']

function discardDraft() {
  if (fs.existsSync(briefPath)) fs.unlinkSync(briefPath)
  const r = spawnSync('git', ['checkout', 'HEAD', '--', ...RESTORE_ON_RETRY], { stdio: 'inherit' })
  if (r.status !== 0) {
    throw new Error(`could not restore ${RESTORE_ON_RETRY.join(', ')} before the retry (git exit ${r.status})`)
  }
}

let result
try {
  result = runBriefAttempts({
    run,
    draftExists: () => fs.existsSync(briefPath),
    discardDraft,
    log: (m) => console.log(`\n=== ${m} ===\n`),
  })
} catch (e) {
  // Cleanup failed: do not generate on top of a half-restored tree. Treat as the
  // machinery breaking so the workflow alerts.
  console.error(`run-brief-attempts: ${e.message}`)
  result = { outcome: 'gate-error', attempts: 0, exitCode: 2, validateExit: '', complianceExit: '', rejected: false }
}

console.log(`\nOutcome: ${result.outcome} after ${result.attempts} draft(s); exit ${result.exitCode}`)

if (process.env.GITHUB_OUTPUT) {
  fs.appendFileSync(
    process.env.GITHUB_OUTPUT,
    [
      `rejected=${result.rejected}`,
      `validate_exit=${result.validateExit}`,
      `compliance_exit=${result.complianceExit}`,
      `attempts=${result.attempts}`,
      `outcome=${result.outcome}`,
    ].join('\n') + '\n',
  )
}

process.exit(result.exitCode)
