/**
 * One bounded retry for the morning brief after a content rejection.
 *
 * Why this exists. The morning brief is generated once, at 9:30 AM IST, by one
 * workflow run. When the publish gate (validate-brief.mjs) or the banned-phrase
 * lint rejects that single draft, nothing published that day until something
 * else happened to start another run. Between 20 Nov and 16 Dec the "something
 * else" was GitHub's native schedule arriving 8-23 hours late, which is the only
 * reason the 26 Nov (1 gate blocker) and 30 Nov (banned phrase) briefs appeared
 * at 6:22 PM and 7:30 PM instead of 9:31 AM. A model draft is not deterministic;
 * on both days the next draft passed. Taking away the late triggers (they also
 * cause off-hours editions and false alerts) therefore needs a deliberate retry,
 * and this is it: at most one more draft, inside the same run, in minutes.
 *
 * What it does NOT do:
 *  - It never weakens or skips a check. Every draft, including the second, goes
 *    through the full gate and the lint exactly as the first one did.
 *  - It never retries a failure of the machinery. Exit 2 from the gate or the
 *    lint (the check itself could not run), or a generator crash, ends the run
 *    and alerts, as before.
 *  - It never runs a third time. Two rejections end the run silently, as one did.
 *
 * Exit-code contract kept from validate-brief.mjs: 0 pass, 1 content rejection
 * (stay silent), 2 the gate itself broke (alert).
 *
 * Pure orchestration: the commands and the cleanup are injected so the logic is
 * tested without spawning anything.
 */

/**
 * @param {object}   p
 * @param {(step: 'generate'|'validate'|'lint') => number} p.run     exit code of a step
 * @param {() => boolean}  p.draftExists   did the generator leave a draft on disk?
 * @param {() => void}     p.discardDraft  remove the draft and undo what generation changed
 * @param {(msg: string) => void} [p.log]
 * @param {number} [p.maxAttempts=2]
 * @returns {{
 *   outcome: 'passed'|'no-brief'|'rejected'|'gate-error'|'generate-failed',
 *   attempts: number,
 *   exitCode: number,
 *   validateExit: string,
 *   complianceExit: string,
 *   rejected: boolean,
 * }}
 */
export function runBriefAttempts({ run, draftExists, discardDraft, log = () => {}, maxAttempts = 2 }) {
  let validateExit = ''
  let complianceExit = ''

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    validateExit = ''
    complianceExit = ''

    const gen = run('generate')
    if (gen !== 0) {
      return { outcome: 'generate-failed', attempts: attempt, exitCode: gen, validateExit, complianceExit, rejected: false }
    }
    // Holiday, outside the morning window, or already published today: the
    // generator exits 0 without writing a draft. Nothing to gate.
    if (!draftExists()) {
      return { outcome: 'no-brief', attempts: attempt, exitCode: 0, validateExit, complianceExit, rejected: false }
    }

    const gate = run('validate')
    validateExit = String(gate)
    let rejectedBy = null
    if (gate === 1) {
      rejectedBy = 'publish gate'
    } else if (gate !== 0) {
      return { outcome: 'gate-error', attempts: attempt, exitCode: gate, validateExit, complianceExit, rejected: false }
    } else {
      const lint = run('lint')
      complianceExit = String(lint)
      if (lint === 1) rejectedBy = 'compliance lint'
      else if (lint !== 0) {
        return { outcome: 'gate-error', attempts: attempt, exitCode: lint, validateExit, complianceExit, rejected: false }
      }
    }

    if (!rejectedBy) {
      return { outcome: 'passed', attempts: attempt, exitCode: 0, validateExit, complianceExit, rejected: false }
    }

    if (attempt < maxAttempts) {
      log(`Draft ${attempt} rejected by the ${rejectedBy}. Discarding it and generating one more draft.`)
      discardDraft()
      continue
    }
    log(`Draft ${attempt} rejected by the ${rejectedBy}. No attempts left; nothing is published.`)
    return { outcome: 'rejected', attempts: attempt, exitCode: 1, validateExit, complianceExit, rejected: true }
  }

  // maxAttempts < 1: nothing was attempted.
  return { outcome: 'generate-failed', attempts: 0, exitCode: 2, validateExit, complianceExit, rejected: false }
}
