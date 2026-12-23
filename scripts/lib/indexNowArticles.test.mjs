import fs from 'node:fs'
import path from 'node:path'
import { describe, it, expect, vi } from 'vitest'
import { articleUrlsFromFiles, pingArticlesWhenLive } from './indexNowArticles.mjs'

const A = 'https://bhaavbrief.in/articles/a'
const B = 'https://bhaavbrief.in/articles/b'
const run = (over) => pingArticlesWhenLive({
  urls: [A, B], ping: vi.fn(async () => ({ ok: true, status: 200 })), sleep: async () => {}, attempts: 3, ...over,
})

describe('articleUrlsFromFiles', () => {
  it('maps article files to their pages and ignores everything else', () => {
    expect(articleUrlsFromFiles([
      'content/articles/2026-12-22-mcx-crude-surges-4-27.mdx',
      'content/briefs/edition-173.mdx',
      'content/articles/notes.txt',
    ])).toEqual(['https://bhaavbrief.in/articles/2026-12-22-mcx-crude-surges-4-27'])
  })
})

describe('pingArticlesWhenLive', () => {
  it('waits for the deploy, then pings all pages in one call', async () => {
    const fetchStatus = vi.fn().mockResolvedValueOnce(404).mockResolvedValueOnce(404).mockResolvedValue(200)
    const ping = vi.fn(async () => ({ ok: true, status: 202 }))
    expect(await run({ fetchStatus, ping })).toEqual({ pinged: [A, B], notLive: [] })
    expect(ping).toHaveBeenCalledTimes(1)
    expect(ping).toHaveBeenCalledWith([A, B])
  })

  it('pings only the pages that are live', async () => {
    const fetchStatus = async (url) => { if (url === B) throw new Error('timeout'); return 200 }
    expect(await run({ fetchStatus })).toEqual({ pinged: [A], notLive: [B] })
  })

  it('does not ping when nothing goes live', async () => {
    const ping = vi.fn()
    expect(await run({ fetchStatus: async () => 404, ping })).toEqual({ pinged: [], notLive: [A, B] })
    expect(ping).not.toHaveBeenCalled()
  })

  it('never throws when the ping fails', async () => {
    const ping = async () => { throw new Error('down') }
    expect(await run({ fetchStatus: async () => 200, ping })).toEqual({ pinged: [], notLive: [] })
  })
})

describe('indexnow-articles.yml', () => {
  it('follows workflow names that exist, so a rename cannot silently stop the pings', () => {
    const dir = path.join(process.cwd(), '.github/workflows')
    const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8')
    const names = fs.readdirSync(dir).map((f) => read(f).match(/^name:\s*(.+?)\s*$/m)?.[1])
    const followed = read('indexnow-articles.yml')
      .match(/workflows:\n((?:\s+- .+\n)+)/)[1].trim().split('\n').map((l) => l.replace(/^\s*- /, ''))
    expect(followed).toHaveLength(3)
    for (const name of followed) expect(names).toContain(name)
  })
})
