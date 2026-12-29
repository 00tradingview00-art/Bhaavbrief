import fs from 'fs'
import path from 'path'
import matter from 'gray-matter'
import { describe, expect, it } from 'vitest'
import { getAllResearch } from './research'
import nextConfig from '../next.config.mjs'

const DIR = path.join(process.cwd(), 'content/research')
const hiddenNotes = fs.readdirSync(DIR)
  .filter(f => f.endsWith('-weekly-catalyst.mdx'))
  .filter(f => matter(fs.readFileSync(path.join(DIR, f), 'utf8')).data.published === false)
  .map(f => f.replace(/\.mdx$/, ''))

describe('withdrawn weekly notes', () => {
  it('redirects each one to /research and lists none of them', async () => {
    expect(hiddenNotes.length).toBeGreaterThan(0)
    const redirects: { source: string; destination: string }[] = await nextConfig.redirects()
    const to = new Map(redirects.map(r => [r.source, r.destination]))
    const listed = new Set(getAllResearch().map(r => r.slug))
    const index: { slug: string }[] = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data/content-index.json'), 'utf8'))
    const searchable = new Set(index.map(e => e.slug))
    for (const slug of hiddenNotes) {
      expect(to.get(`/research/${slug}`), slug).toBe('/research')
      expect(listed.has(slug), slug).toBe(false)
      expect(searchable.has(slug), slug).toBe(false)
    }
  })
})
