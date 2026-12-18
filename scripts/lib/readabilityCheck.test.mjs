import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { readabilityWarnings, READABILITY_LIMITS } from './readabilityCheck.mjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

// The sentence splitter breaks before a capital letter, so each test sentence starts with one.
const sentence = (n) => Array.from({ length: n }, (_, i) => (i === 0 ? 'Alpha' : `word${i}`)).join(' ') + '.'
const brief = (sections) => `---
title: "Test"
edition: 170
---

## Macro Thread

${sections}

## Middle East Fear Is Easing — FADING

${sentence(10)}
`

describe('readabilityWarnings', () => {
  it('is silent on a short, plain brief', () => {
    expect(readabilityWarnings(brief(`${sentence(15)} ${sentence(18)} ${sentence(12)}`))).toEqual([])
  })

  it('warns on a long average sentence', () => {
    const w = readabilityWarnings(brief(`${sentence(40)} ${sentence(38)} ${sentence(36)}`))
    expect(w.some((x) => x.startsWith('READABILITY-WARN: sentences average'))).toBe(true)
  })

  it('warns on one very long sentence even when the average is fine', () => {
    const w = readabilityWarnings(brief(`${sentence(10)} ${sentence(10)} ${sentence(10)} ${sentence(10)} ${sentence(60)}`))
    expect(w.some((x) => x.includes('longest sentence is 60 words'))).toBe(true)
    expect(w.some((x) => x.includes('sentences average'))).toBe(false)
  })

  it('warns when the brief is too long overall', () => {
    const many = Array.from({ length: 40 }, () => sentence(18)).join(' ')
    const w = readabilityWarnings(brief(many))
    expect(w.some((x) => x.includes('words in the model-written sections'))).toBe(true)
  })

  it('every line carries the non-blocking prefix', () => {
    const w = readabilityWarnings(brief(`${sentence(70)} ${sentence(70)}`))
    expect(w.length).toBeGreaterThan(0)
    expect(w.every((x) => x.startsWith('READABILITY-WARN: '))).toBe(true)
  })

  it('says nothing when nothing parses', () => {
    expect(readabilityWarnings('')).toEqual([])
    expect(readabilityWarnings('---\ntitle: x\n---\n')).toEqual([])
  })

  it('limits are the documented ones', () => {
    expect(READABILITY_LIMITS).toEqual({ avgSentenceWords: 30, maxSentenceWords: 55, words: 650 })
  })
})

describe('the gate keeps it advisory', () => {
  const gate = fs.readFileSync(path.join(ROOT, 'scripts/validate-brief.mjs'), 'utf8')

  it('lists the prefix as non-blocking', () => {
    const line = gate.split('\n').find((l) => l.includes('const NON_BLOCKING_PREFIXES'))
    expect(line).toContain('READABILITY-WARN')
  })

  it('runs only for the morning brief and cannot raise a gate error', () => {
    const at = gate.indexOf('readabilityWarnings(')
    expect(at).toBeGreaterThan(0)
    const block = gate.slice(Math.max(0, at - 260), at + 260)
    expect(block).toContain('!isEveningClose')
    expect(block).not.toContain('pushInternalError')
  })
})
