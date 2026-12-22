/**
 * The day schedule and its last-run anchor.
 *
 * A sweep never runs more than once per 24 hours from its own start, except when the user switches the
 * feature on or saves a changed age while it is enabled; both are explicit requests that run now and
 * re-anchor the day. The anchor is `coreness/tidy/last-run.json` under the DSH home — a missing,
 * unreadable, malformed, negative or future stamp counts as due. The clock, timer functions, workspace
 * list and sweep are injectable so the fixture can prove the due boundaries, coalescing, cancellation
 * and disposal without waiting or touching a live workspace.
 *
 * Only one pass is in flight at a time. A trigger during a pass becomes one follow-up pass; disabling
 * clears the timer and marks the active pass cancelled, which the sweep observes at the next entry or
 * node boundary. Disposal does the same and awaits the in-flight promise.
 *
 * @module @coreness/tidy/schedule
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { ageDaysOf, live, SWEEP_MS, MIN_DAYS, MAX_DAYS } from './config.js'
import { homeOf, lastRunPath, tidyHome } from './home.js'
import { sweepWorkspaces } from './sweep.js'

/** The most raw value words a log line may quote for a bad age. */
function rawOf(value) {
  if (value === undefined) return 'missing'
  if (typeof value === 'number') return Number.isNaN(value) ? 'NaN' : String(value)
  if (typeof value === 'string') return JSON.stringify(value)
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}

/**
 * Read the last-run stamp: its integer epoch milliseconds, or null for a missing, unreadable,
 * malformed or negative file. A future stamp is readable, and `dueOf` treats it as due.
 * @param {string} [home] the DSH home
 * @returns {Promise<number|null>} the stamp or null
 */
export async function readLastRun(home = homeOf()) {
  let text
  try {
    text = await readFile(lastRunPath(home), 'utf8')
  } catch {
    return null
  }
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  const at = parsed?.at
  return Number.isInteger(at) && at >= 0 ? at : null
}

/**
 * Write the last-run stamp. The directory is created on demand; a write failure is the caller's to log.
 * @param {string} home the DSH home
 * @param {number} at the sweep's start time in epoch milliseconds
 * @returns {Promise<void>} settled when written
 */
export async function writeLastRun(home, at) {
  await mkdir(tidyHome(home), { recursive: true, mode: 0o700 })
  await writeFile(lastRunPath(home), `${JSON.stringify({ at })}\n`, 'utf8')
}

/**
 * Whether a stamp makes the next sweep due, and how long remains when it does not.
 *
 * Missing, non-integer, negative and future stamps are due. The boundary is inclusive on the due side:
 * exactly 24 hours after the stamp is due; one millisecond less is not.
 * @param {number|null|undefined} stamp the stored start time
 * @param {number} now the current epoch milliseconds
 * @returns {{due: boolean, waitMs: number}} the decision and remaining delay
 */
export function dueOf(stamp, now) {
  if (!Number.isInteger(stamp) || stamp < 0 || stamp > now) return { due: true, waitMs: 0 }
  const waitMs = stamp + SWEEP_MS - now
  return waitMs <= 0 ? { due: true, waitMs: 0 } : { due: false, waitMs }
}

/**
 * The one log line of a completed sweep: visited workspaces, removed top-level entries, files and bytes,
 * failed and skipped counts, and each failed path with its error code and words (whitespace flattened so
 * the record stays one line and no file contents can enter it).
 * @param {object} summary the sweep summary
 * @returns {string} the line
 */
export function sweepLine(summary = {}) {
  const one = (value) => String(value ?? '').replace(/\s+/g, ' ').trim()
  const failed = Array.isArray(summary.failed) ? summary.failed : []
  const skipped = Array.isArray(summary.skipped) ? summary.skipped : []
  const base = `sweep: visited ${summary.visited ?? 0} workspace(s); removed ${summary.removedEntries ?? 0} top-level entry(ies), ${summary.removedFiles ?? 0} file(s), ${summary.removedBytes ?? 0} byte(s); failed ${failed.length}, skipped ${skipped.length}`
  if (failed.length === 0) return base
  const details = failed.map((oneFailure) => `${one(oneFailure.path) || '(unknown path)'} [${one(oneFailure.code) || 'UNKNOWN'}: ${one(oneFailure.message)}]`)
  return `${base}; failures: ${details.join('; ')}`
}

/**
 * Create the scheduler for one mounted plugin.
 *
 * The scheduler owns the timer, the single in-flight promise, the pending follow-up flag and the last
 * observed pair of live settings. It never reads the config at construction beyond that first
 * observation; `start`, `refresh`, `trigger` and every pass re-read the live fields.
 * @param {object} options the scheduler seams
 * @param {object} options.config the resolved config with volatile fields
 * @param {() => Array<{path: string}>} [options.listWorkspaces] a fresh workspace list per pass
 * @param {string} [options.home] the DSH home (the stamp lives under it)
 * @param {() => number} [options.now] the clock
 * @param {(fn: Function, ms: number) => unknown} [options.setTimer] the timer factory
 * @param {(handle: unknown) => void} [options.clearTimer] the timer canceller
 * @param {Function} [options.sweep] the sweep function
 * @param {Function} [options.writeStamp] the last-run stamp writer (the fixture gates it to prove the
 *   disable/re-enable window around the state write)
 * @param {(line: string) => void} [options.log] the completed-sweep log line sink
 * @param {(line: string) => void} [options.warn] the refusal/failure log sink
 * @returns {{start: Function, refresh: Function, trigger: Function, cancel: Function, dispose: Function, idle: Function}} the scheduler
 */
export function createScheduler({
  config,
  listWorkspaces = () => [],
  home = homeOf(),
  now = () => Date.now(),
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  sweep = sweepWorkspaces,
  writeStamp = writeLastRun,
  log = () => {},
  warn = () => {},
} = {}) {
  let observed = snapshot()
  let timer = null
  let running = null
  let pending = false
  let active = null
  let disposed = false

  function snapshot() {
    return { enabled: live(config?.enabled) === true, days: live(config?.days) }
  }

  function warnInvalidDays() {
    warn(`no sweep: "days" is ${rawOf(live(config?.days))}; it must be a whole number from ${MIN_DAYS} to ${MAX_DAYS}`)
  }

  function disarm() {
    if (timer === null) return
    const handle = timer
    timer = null
    try {
      clearTimer(handle)
    } catch {
      /* a timer that cannot be cleared is already gone */
    }
  }

  /** Whether a cancelled pass must give way to one coalesced follow-up that is now wanted. */
  function followUpWanted() {
    return !disposed && pending && live(config?.enabled) === true && ageDaysOf(config) !== null
  }

  function arm(delayMs) {
    disarm()
    if (disposed) return
    const handle = setTimer(() => {
      if (timer === handle) timer = null
      if (disposed) return
      if (live(config?.enabled) !== true) return
      requestNow()
    }, Math.max(0, delayMs))
    timer = handle
    if (handle !== null && typeof handle === 'object' && typeof handle.unref === 'function') handle.unref()
  }

  function requestNow() {
    if (disposed) return
    if (live(config?.enabled) !== true) return
    if (running !== null) {
      pending = true
      return
    }
    disarm()
    const promise = runPasses().catch((error) => {
      warn(`the sweep stopped unexpectedly: ${error instanceof Error ? error.message : String(error)}`)
    })
    running = promise
    promise.then(
      () => {
        if (running === promise) running = null
      },
      () => {
        if (running === promise) running = null
      },
    )
  }

  async function runPasses() {
    while (true) {
      pending = false
      if (disposed || live(config?.enabled) !== true) break
      const days = ageDaysOf(config)
      if (days === null) {
        warnInvalidDays()
        break
      }
      const startedAt = now()
      const token = { cancelled: false }
      active = token

      try {
        let workspaces
        try {
          workspaces = listWorkspaces()
          if (!Array.isArray(workspaces)) workspaces = []
        } catch (error) {
          warn(`the workspace list could not be read: ${error instanceof Error ? error.message : String(error)}`)
          workspaces = []
        }

        let summary
        try {
          summary = await sweep(workspaces, {
            now: startedAt,
            days,
            isCancelled: () => token.cancelled || disposed,
          })
        } catch (error) {
          /* sweepWorkspaces contains its own failures; a throw here can only be a broken seam, and it
             must not reject the effect or lose the rest of the schedule. */
          warn(`the sweep ended unexpectedly: ${error instanceof Error ? error.message : String(error)}`)
          summary = {
            visited: workspaces.length,
            removedEntries: 0,
            removedFiles: 0,
            removedBytes: 0,
            failed: [{ path: null, code: 'SWEEP_FAILED', message: error instanceof Error ? error.message : String(error) }],
            skipped: [],
          }
        }
        if (token.cancelled || disposed) {
          /* A disable followed by a re-enable while the old pass is still unwinding leaves its
             cancellation set and one pending request: honour that request with a fresh pass instead of
             dropping it when the old pass exits. */
          if (followUpWanted()) continue
          break
        }

        try {
          await writeStamp(home, startedAt)
        } catch (error) {
          warn(`the last-run stamp could not be written: ${error instanceof Error ? error.message : String(error)}`)
        }
        if (disposed) break
        /* The sweep's entries and files are done; this completed pass still records itself even if the
           switch was turned off while its stamp was being written. */
        log(sweepLine(summary))
        if (token.cancelled || disposed) {
          /* The same rule on the far side of the state write: a request queued while the write was in
             flight is not lost at this exit either. */
          if (followUpWanted()) continue
          break
        }
        if (followUpWanted()) continue
        /* Even when the stamp write failed, the next automatic pass is anchored to this start so a
           read-only home does not turn into a sweep on every timer or change. */
        if (live(config?.enabled) === true && ageDaysOf(config) !== null) {
          arm(startedAt + SWEEP_MS - now())
        }
        break
      } finally {
        if (active === token) active = null
      }
    }
    pending = false
  }

  /**
   * The mount decision: read the stamp once; due and enabled starts a pass without waiting for it,
   * otherwise arm the remaining delay. A disabled scheduler only reads the stamp and does nothing.
   * An invalid age logs and never sweeps.
   */
  async function start() {
    if (disposed) return
    observed = snapshot()
    let stamp = null
    try {
      stamp = await readLastRun(home)
    } catch {
      stamp = null
    }
    if (disposed) return
    if (ageDaysOf(config) === null) {
      warnInvalidDays()
      return
    }
    if (live(config?.enabled) !== true) return
    if (running !== null || timer !== null) return
    const decision = dueOf(stamp, now())
    if (decision.due) requestNow()
    else arm(decision.waitMs)
  }

  /**
   * The live-settings reconciliation: compare the pair with the last observed one. Disabling cancels
   * the timer and the in-flight pass; becoming enabled or a changed age triggers one immediate pass.
   * A changed invalid age logs and clears the timer without starting a pass.
   */
  function refresh() {
    if (disposed) return
    const previous = observed
    const next = snapshot()
    observed = next
    const turnedOn = next.enabled && !previous.enabled
    const changed = next.days !== previous.days
    if (ageDaysOf(config) === null) {
      if (turnedOn || changed) warnInvalidDays()
      disarm()
      pending = false
      if (!next.enabled && active !== null) active.cancelled = true
      return
    }
    if (!next.enabled) {
      cancel()
      return
    }
    if (turnedOn || changed) requestNow()
  }

  /** Cancel the timer, the pending follow-up and the active pass's next safe boundary. */
  function cancel() {
    disarm()
    pending = false
    if (active !== null) active.cancelled = true
  }

  /** Request an immediate pass; a request during a pass becomes one coalesced follow-up pass. */
  function trigger() {
    if (disposed) return
    if (live(config?.enabled) !== true) return
    requestNow()
  }

  /** Await the in-flight pass (and any coalesced follow-up), if one exists. */
  async function idle() {
    while (running !== null) await running
  }

  /** Clear the timer, cancel and await the in-flight pass. Further triggers and refreshes are no-ops. */
  async function dispose() {
    if (disposed) {
      if (running !== null) await running
      return
    }
    disposed = true
    disarm()
    pending = false
    if (active !== null) active.cancelled = true
    if (running !== null) {
      try {
        await running
      } catch {
        /* runPasses contains its own failures; disposal never rejects the effect */
      }
    }
  }

  return { start, refresh, trigger, cancel, dispose, idle }
}
