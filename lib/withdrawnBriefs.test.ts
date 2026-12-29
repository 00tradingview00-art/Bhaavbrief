import fs from 'fs'
import path from 'path'
import matter from 'gray-matter'
import { describe, expect, it } from 'vitest'
import { getAllBriefs } from './briefs'
import { scoreEntries } from './searchIndex'
import nextConfig from '../next.config.mjs'

const DIR = path.join(process.cwd(), 'content/briefs')
const hidden = fs.readdirSync(DIR)
  .filter(f => f.endsWith('.mdx'))
  .map(f => ({ slug: f.replace(/\.mdx$/, ''), data: matter(fs.readFileSync(path.join(DIR, f), 'utf8')).data }))
  .filter(b => b.data.published === false)

describe('withdrawn briefs', () => {
  it('sends both addresses of every hidden brief to /briefs', async () => {
    expect(hidden.length).toBeGreaterThan(0)
    const redirects: { source: string; destination: string }[] = await nextConfig.redirects()
    const to = new Map(redirects.map(r => [r.source, r.destination]))
    // Editions 1-8 were hidden earlier, without redirects.
    for (const b of hidden.filter(h => h.data.edition > 8)) {
      expect(to.get(`/briefs/${b.slug}`), b.slug).toBe('/briefs')
      expect(to.get(`/briefs/${b.data.urlSlug}`), b.slug).toBe('/briefs')
    }
  })

  it('never lists a hidden brief on the site, in search or in the built index', async () => {
    const index = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data/content-index.json'), 'utf8'))
    const built = new Set(index.map((e: { slug: string }) => e.slug))
    const listed = new Set((await getAllBriefs()).map(b => b.slug))
    for (const b of hidden) {
      expect(built.has(b.slug), b.slug).toBe(false)
      expect(listed.has(b.slug), b.slug).toBe(false)
      expect(scoreEntries(String(b.data.title), 50).some(r => r.slug === b.slug), b.slug).toBe(false)
    }
  })
})
