/**
 * scripts/lib/readabilityCheck.mjs — advisory readability check for the MORNING brief.
 *
 * Non-blocking by design: the publish gate lists READABILITY-WARN in its
 * NON_BLOCKING_PREFIXES, so this can only add a line to the gate output, the gate
 * log and the telemetry digest. It never changes the exit code and an exception
 * inside it never fails the gate (see the call site in validate-brief.mjs).
 *
 * What it flags: a brief that reads like the pre-v6 style again. The limits sit
 * between the two observed populations: the 40 briefs published on prompt v5
 * all exceed them (average sentence 31 to 39 words, longest up to 92 words,
 * 724 to 972 words) and the 9 drafts written on the v6 prompt all pass (average
 * 20 to 26, longest 32 to 42, 461 to 588 words). A warning therefore means "the
 * prompt's readability rules were not followed today", not "this brief is bad".
 *
 * Counting is shared with the prompt dry run (scripts/lib/briefDryRun.mjs) so the
 * numbers here and in the dry-run report can never disagree (C-01).
 */
import { briefMetrics } from './briefDryRun.mjs'

export const READABILITY_LIMITS = {
  avgSentenceWords: 30,
  maxSentenceWords: 55,
  words: 650,
}

/** @param {string} mdx the full brief file (frontmatter included)
 *  @returns {string[]} zero or more "READABILITY-WARN: ..." lines */
export function readabilityWarnings(mdx) {
  const m = briefMetrics(mdx)
  // Nothing parsed (empty or an unexpected shape): say nothing. Structure problems are the gate's job.
  if (!m || !m.sentences) return []
  const out = []
  if (m.avgSentenceWords > READABILITY_LIMITS.avgSentenceWords) {
    out.push(`READABILITY-WARN: sentences average ${m.avgSentenceWords} words (limit ${READABILITY_LIMITS.avgSentenceWords}); the v6 prompt asks for 22 or fewer`)
  }
  if (m.maxSentenceWords > READABILITY_LIMITS.maxSentenceWords) {
    out.push(`READABILITY-WARN: longest sentence is ${m.maxSentenceWords} words (limit ${READABILITY_LIMITS.maxSentenceWords}); split it`)
  }
  if (m.words > READABILITY_LIMITS.words) {
    out.push(`READABILITY-WARN: ${m.words} words in the model-written sections (limit ${READABILITY_LIMITS.words}); the v6 prompt asks for 450 to 550`)
  }
  return out
}
