#!/usr/bin/env node
// Usage: node scripts/monitor-dedupe.mjs <report.json> <comments.json> [windowHours]
//
// Prints GITHUB_OUTPUT lines for the "repeat" step of synthetic-monitor.yml and
// post-deploy-smoke.yml: `signature` always, `unchanged=true` when every
// failing check was already reported in the last window (see
// scripts/lib/monitorDedupe.mjs). Never exits non-zero: if anything is
// unreadable it prints no `unchanged`, so the workflow comments as it would
// without this step.

import fs from 'fs'
import { DEFAULT_WINDOW_HOURS, shouldSuppress, signatureOf } from './lib/monitorDedupe.mjs'

const [reportPath, commentsPath, windowArg] = process.argv.slice(2)

function readJson(p, fallback) {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'))
  } catch (e) {
    console.error(`monitor-dedupe: could not read ${p}: ${e.message}`)
    return fallback
  }
}

const report = readJson(reportPath, null)
if (report) {
  const raw = readJson(commentsPath, {})
  const comments = Array.isArray(raw) ? raw : raw.comments ?? []
  const windowHours = Number(windowArg) > 0 ? Number(windowArg) : DEFAULT_WINDOW_HOURS
  const signature = signatureOf(report)
  console.log('signature<<SIGEOF')
  console.log(signature)
  console.log('SIGEOF')
  if (shouldSuppress({ report, comments, windowHours })) console.log('unchanged=true')
}
