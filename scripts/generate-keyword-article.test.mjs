// Runs the real generator against a stubbed model reply, in a throwaway copy of
// the files it needs, so nothing in the repo is written and nothing is called.
import { describe, it, expect, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { spawnSync } from 'child_process'
import { fileURLToPath } from 'url'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const dirs = []
afterEach(() => dirs.splice(0).forEach((d) => fs.rmSync(d, { recursive: true, force: true })))

function runGenerator(bodyText) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kw-article-'))
  dirs.push(dir)
  for (const file of [
    'scripts/generate-keyword-article.js',
    'scripts/lib/mdxSafe.mjs',
    'scripts/lib/dutyFactsCheck.mjs',
    'scripts/lib/releaseTimesCheck.mjs',
    'scripts/lib/upcomingEvents.mjs',
    'scripts/lib/eventRules.mjs',
    'scripts/lib/mcxHours.js',
    'data/commodity-constants.json',
  ]) {
    fs.mkdirSync(path.join(dir, path.dirname(file)), { recursive: true })
    fs.copyFileSync(path.join(ROOT, file), path.join(dir, file))
  }
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}')
  fs.writeFileSync(path.join(dir, 'data/keyword-universe.json'), JSON.stringify([
    { slug: 'test-entry', keyword: 'test keyword', targetTitle: 'Test Title', commodity: 'gold', category: 'Test', tier: 'high' },
  ]))
  const reply = `DESCRIPTION: A test description.\n---\n## Introduction\n\n${bodyText}`
  fs.writeFileSync(path.join(dir, 'stub.mjs'),
    `globalThis.fetch = async () => new Response(JSON.stringify({ content: [{ text: ${JSON.stringify(reply)} }] }))\n`)

  const run = spawnSync(process.execPath, ['--import', './stub.mjs', 'scripts/generate-keyword-article.js'], {
    cwd: dir,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, ANTHROPIC_API_KEY: 'test-placeholder' },
  })
  const articles = path.join(dir, 'content/articles')
  return {
    status: run.status,
    output: run.stdout + run.stderr,
    saved: fs.existsSync(articles) ? fs.readdirSync(articles) : [],
    coverageWritten: fs.existsSync(path.join(dir, 'data/keyword-coverage.json')),
  }
}

describe('keyword article duty gate', () => {
  it('writes nothing and fails when the draft states old gold duty rates', () => {
    const r = runGenerator('Import duty on gold is currently 15% basic customs duty plus 3% AIDC.')
    expect(r.status).toBe(1)
    expect(r.output).toContain('DUTY: stated BCD 15%')
    expect(r.saved).toEqual([])
    expect(r.coverageWritten).toBe(false)
  })

  it('saves a draft that states the current rates', () => {
    const r = runGenerator('Import duty on gold is currently 10% basic customs duty plus 4.35% AIDC.')
    expect(r.status, r.output).toBe(0)
    expect(r.saved).toHaveLength(1)
    expect(r.coverageWritten).toBe(true)
  })
})

describe('keyword article release-time gate', () => {
  it('writes nothing and fails when the draft gives an IST time for half the year only', () => {
    const r = runGenerator('The EIA inventory report arrives every Wednesday at 8:00 PM IST.')
    expect(r.status).toBe(1)
    expect(r.output).toContain('TIME: EIA')
    expect(r.saved).toEqual([])
    expect(r.coverageWritten).toBe(false)
  })

  it('saves a draft that gives both values', () => {
    const r = runGenerator('The EIA report arrives at 8:00 PM IST, or 9:00 PM from early November to mid-March.')
    expect(r.status, r.output).toBe(0)
    expect(r.saved).toHaveLength(1)
  })
})
