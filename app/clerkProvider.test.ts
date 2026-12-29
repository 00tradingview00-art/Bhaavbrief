import { describe, expect, it } from 'vitest'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

// Clerk's browser hooks and components crash the whole page unless a layout
// above it mounts AppClerkProvider. The root layout leaves it out for speed, so
// each section has to add it: My Account was down for signed-in users for weeks
// after a sign-out button was added without it. Nothing else catches this,
// because the build passes and signed-out checks never render the button.

const ROOT = process.cwd()
const PROVIDER = resolve(ROOT, 'components/AppClerkProvider.tsx')

function pages(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? pages(join(dir, e.name)) : e.name === 'page.tsx' ? [join(dir, e.name)] : [])
}

function importsOf(file: string): string[] {
  return [...readFileSync(file, 'utf8').matchAll(/(?:from\s+|import\s*\(\s*|import\s+)['"]([^'"]+)['"]/g)].map(m => m[1])
}

function toFile(from: string, spec: string): string | null {
  const base = spec.startsWith('@/') ? resolve(ROOT, spec.slice(2)) : spec.startsWith('.') ? resolve(dirname(from), spec) : null
  if (!base) return null
  return ['', '.tsx', '.ts', '/index.tsx', '/index.ts'].map(x => base + x).find(p => existsSync(p) && statSync(p).isFile()) ?? null
}

function usesClerkInBrowser(page: string): boolean {
  const seen = new Set<string>()
  const queue = [page]
  for (let file = queue.pop(); file; file = queue.pop()) {
    if (seen.has(file) || file === PROVIDER || !/\.tsx?$/.test(file)) continue
    seen.add(file)
    for (const spec of importsOf(file)) {
      if (spec === '@clerk/nextjs') return true
      const next = toFile(file, spec)
      if (next) queue.push(next)
    }
  }
  return false
}

function hasProvider(page: string): boolean {
  for (let dir = dirname(page); dir.startsWith(join(ROOT, 'app')); dir = dirname(dir)) {
    const layout = join(dir, 'layout.tsx')
    if (existsSync(layout) && importsOf(layout).some(s => toFile(layout, s) === PROVIDER)) return true
  }
  return false
}

describe('pages that use Clerk in the browser', () => {
  const using = pages(join(ROOT, 'app')).filter(usesClerkInBrowser)

  it('are found at all', () => {
    expect(using.map(p => p.slice(ROOT.length + 1))).toEqual(expect.arrayContaining(['app/account/page.tsx', 'app/pro/page.tsx']))
  })

  it('all sit under a layout that mounts the provider', () => {
    expect(using.filter(p => !hasProvider(p)).map(p => p.slice(ROOT.length + 1))).toEqual([])
  })
})
