/**
 * The sweep: one pass over every registered workspace's direct `tmp`.
 *
 * The unit is a top-level entry, not a file. Its age is the newest `lstat` mtime among the entry and
 * all descendants, links included by their own stat and never followed; only an entry strictly older
 * than `days` is removed whole. That keeps a live folder whose installed dependencies or archived files
 * carry old mtimes intact.
 *
 * Every filesystem step is guarded: a workspace must be a real directory and not a filesystem root, its
 * `tmp` must be a real directory strictly inside the real workspace, the filesystem temp directory must
 * resolve and must not be the `tmp` or inside it, and an entry that cannot be read is never treated as
 * old. Deletion is an explicit lstat-based recursion that unlinks links without following them, with one
 * read-only chmod retry; failures are recorded per path and never abort the rest of the pass. A partial
 * attempt restores the times of the still-present directories it changed, so the residual stays old and
 * the next sweep retries it.
 *
 * The `node:fs/promises` methods are injectable only so the fixture can simulate read and deletion
 * failures on every runner; the default is the real filesystem.
 *
 * @module @coreness/tidy/sweep
 */

import { chmod, lstat, readdir, realpath, rmdir, unlink, utimes } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path'
import { tmpdir as osTmpdir } from 'node:os'
import { DAY_MS, MAX_DAYS, MIN_DAYS } from './config.js'

/** The real filesystem methods, also usable as the base of a fault-injecting wrapper. */
export const DEFAULT_FS = Object.freeze({ chmod, lstat, readdir, realpath, rmdir, unlink, utimes })

/** The error code a thrown value carries, or a stable fallback. */
function codeOf(error) {
  return typeof error?.code === 'string' && error.code !== '' ? error.code : 'UNKNOWN'
}

/** The reason of a thrown value, in words. */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

/** One failed path, with its error code and words — never file contents. */
function failureOf(path, error) {
  return { path: path ?? error?.path ?? null, code: codeOf(error), message: messageOf(error) }
}

/**
 * Whether a path is the root of its filesystem.
 * @param {string} path a path
 * @returns {boolean} true for `/`, a drive root or a UNC share root
 */
export function isFilesystemRoot(path) {
  if (typeof path !== 'string' || path === '') return false
  const absolute = resolve(path)
  return parse(absolute).root === absolute
}

/**
 * Whether two paths are comparable after platform normalization. Windows comparisons are
 * case-insensitive; POSIX stays exact.
 * @param {string} path a path
 * @returns {string} the comparable spelling
 */
function comparableOf(path) {
  const absolute = resolve(path)
  return process.platform === 'win32' ? absolute.toLowerCase() : absolute
}

/**
 * Whether `child` is strictly inside `parent` (not equal, not a sibling sharing a prefix).
 * @param {string} parent the containing path
 * @param {string} child the candidate path
 * @returns {boolean} true when child lies strictly below parent
 */
export function isStrictlyInside(parent, child) {
  const from = comparableOf(parent)
  const to = comparableOf(child)
  const rel = relative(from, to)
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}

/**
 * Whether `child` equals `parent` or lies strictly inside it.
 * @param {string} parent the containing path
 * @param {string} child the candidate path
 * @returns {boolean} true when parent is child or contains it
 */
export function sameOrContains(parent, child) {
  const from = comparableOf(parent)
  const to = comparableOf(child)
  return from === to || isStrictlyInside(from, to)
}

/**
 * Whether a name read from a directory is one normal path segment.
 * @param {string} name the entry name
 * @returns {boolean} true when joining it to a parent cannot move elsewhere
 */
function isSingleName(name) {
  return typeof name === 'string'
    && name !== ''
    && name !== '.'
    && name !== '..'
    && basename(name) === name
    && !name.includes('/')
    && (process.platform !== 'win32' || !name.includes('\\'))
}

/**
 * The newest `lstat` mtime of an entry: the entry itself, every descendant, and every link's own stat.
 * A link is never read through; only a real directory is listed. Any read failure propagates, because a
 * subtree that cannot be read cannot be proven old.
 * @param {string} entryPath the top-level entry
 * @param {{fs?: object}} [options] the filesystem methods (fixture fault injection)
 * @returns {Promise<number>} the newest mtime in milliseconds
 */
export async function newestMtimeOf(entryPath, { fs = DEFAULT_FS } = {}) {
  const first = await fs.lstat(entryPath)
  let newest = first.mtimeMs
  if (first.isSymbolicLink() || !first.isDirectory()) return newest
  const stack = [entryPath]
  while (stack.length > 0) {
    const dir = stack.pop()
    const entries = await fs.readdir(dir, { withFileTypes: true })
    for (const entry of entries) {
      const name = typeof entry === 'string' ? entry : entry.name
      const child = join(dir, name)
      const stat = await fs.lstat(child)
      if (stat.mtimeMs > newest) newest = stat.mtimeMs
      if (!stat.isSymbolicLink() && stat.isDirectory()) stack.push(child)
    }
  }
  return newest
}

/** The retryable error codes of a read-only attribute (Windows) or a permission refusal. */
function isRetryable(error) {
  return error?.code === 'EPERM' || error?.code === 'EACCES'
}

/**
 * Unlink one file or link; a file that fails with a read-only refusal is chmodded once and retried.
 * A link is never chmodded, because chmod follows the link on POSIX and the target must stay untouched.
 * @param {string} path the node
 * @param {object} stat its lstat result
 * @param {object} fs the filesystem methods
 * @returns {Promise<void>} settled when removed
 */
async function unlinkWithRetry(path, stat, fs) {
  try {
    await fs.unlink(path)
  } catch (error) {
    if (!isRetryable(error) || stat.isSymbolicLink()) throw error
    try {
      await fs.chmod(path, 0o666)
    } catch {
      /* the retry below reports the failure that remains */
    }
    await fs.unlink(path)
  }
}

/**
 * Remove an emptied directory; a read-only refusal is chmodded once and the rmdir retried.
 * @param {string} path the directory
 * @param {object} stat its lstat result
 * @param {object} fs the filesystem methods
 * @returns {Promise<void>} settled when removed
 */
async function rmdirWithRetry(path, stat, fs) {
  try {
    await fs.rmdir(path)
  } catch (error) {
    if (!isRetryable(error)) throw error
    try {
      await fs.chmod(path, 0o777)
    } catch {
      /* the retry below reports the failure that remains */
    }
    await fs.rmdir(path)
  }
}

/**
 * Put back a still-present directory's original atime/mtime after a partial attempt changed its
 * contents. A directory's own mtime is part of its entry's age; without this a failed deletion would
 * make the residual entry look fresh and postpone its retry for the whole age. A restore failure is
 * recorded and contained like any other failure of this attempt.
 * @param {string} path the directory
 * @param {{atimeMs: number, mtimeMs: number}} original the pre-deletion times
 * @param {object} fs the filesystem methods
 * @param {object} state the attempt state whose `failed` list receives a restore failure
 * @returns {Promise<void>} settled when restored or recorded
 */
async function restoreDirTimes(path, original, fs, state) {
  try {
    await fs.utimes(path, new Date(original.atimeMs), new Date(original.mtimeMs))
  } catch (error) {
    state.failed.push(failureOf(path, error))
  }
}

/**
 * Remove one node with an explicit lstat-based walk. Directories are listed and their children removed
 * first; links are unlinked, never followed; a failure is recorded and leaves that node for the next
 * sweep while other children continue. A cancellation stops before the next node is touched. Every
 * directory is remembered before its contents change; when the entry cannot be fully removed, each
 * still-present directory this attempt changed gets its original atime/mtime back so the residual entry
 * stays old and is retried by the next sweep.
 * @param {string} target the node
 * @param {{fs: object, isCancelled: () => boolean, state: object}} options the walk state
 * @returns {Promise<boolean>} true when this node itself was removed
 */
async function removeNode(target, { fs, isCancelled, state }) {
  if (isCancelled()) {
    state.cancelled = true
    return false
  }
  let stat
  try {
    stat = await fs.lstat(target)
  } catch (error) {
    state.failed.push(failureOf(target, error))
    return false
  }
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    try {
      await unlinkWithRetry(target, stat, fs)
    } catch (error) {
      state.failed.push(failureOf(target, error))
      return false
    }
    state.files += 1
    if (stat.isFile()) state.bytes += stat.size
    return true
  }

  const original = { atimeMs: stat.atimeMs, mtimeMs: stat.mtimeMs }

  let entries
  try {
    entries = await fs.readdir(target, { withFileTypes: true })
  } catch (error) {
    state.failed.push(failureOf(target, error))
    return false
  }
  let allRemoved = true
  let changed = false
  for (const entry of entries) {
    if (isCancelled()) {
      state.cancelled = true
      if (changed) await restoreDirTimes(target, original, fs, state)
      return false
    }
    const name = typeof entry === 'string' ? entry : entry.name
    if (!isSingleName(name)) {
      state.failed.push({
        path: join(target, String(name)),
        code: 'UNSAFE_NAME',
        message: `refusing to remove an entry whose name is not one path segment: ${JSON.stringify(name)}`,
      })
      allRemoved = false
      continue
    }
    const child = join(target, name)
    if (dirname(child) !== target) {
      state.failed.push({
        path: child,
        code: 'UNSAFE_PATH',
        message: 'refusing to remove a path whose parent is not the directory being walked',
      })
      allRemoved = false
      continue
    }
    const removed = await removeNode(child, { fs, isCancelled, state })
    if (removed) changed = true
    else allRemoved = false
    if (state.cancelled) {
      if (changed) await restoreDirTimes(target, original, fs, state)
      return false
    }
  }
  if (!allRemoved || isCancelled()) {
    if (isCancelled()) state.cancelled = true
    if (changed) await restoreDirTimes(target, original, fs, state)
    return false
  }
  try {
    await rmdirWithRetry(target, stat, fs)
  } catch (error) {
    state.failed.push(failureOf(target, error))
    if (changed) await restoreDirTimes(target, original, fs, state)
    return false
  }
  return true
}

/**
 * One sweep over the given workspaces. Never throws for a per-workspace, per-entry, read or deletion
 * failure: those are recorded in `failed` and the rest continues.
 * @param {Array<{path: string}>} workspaces the fresh registry list
 * @param {{now?: number, days: number, tmpdir?: string, isCancelled?: () => boolean, fs?: object}} options the pass
 * @returns {Promise<{visited: number, removedEntries: number, removedFiles: number, removedBytes: number, failed: Array<{path: string|null, code: string, message: string}>, skipped: Array<{path: string, reason: string}>}>} the summary
 */
export async function sweepWorkspaces(workspaces, options = {}) {
  const {
    now = Date.now(),
    days,
    tmpdir: systemTmp = osTmpdir(),
    isCancelled = () => false,
    fs = DEFAULT_FS,
  } = options
  const summary = { visited: 0, removedEntries: 0, removedFiles: 0, removedBytes: 0, failed: [], skipped: [] }
  if (!Number.isInteger(days) || days < MIN_DAYS || days > MAX_DAYS) {
    summary.failed.push({ path: null, code: 'INVALID_DAYS', message: `"days" must be a whole number from ${MIN_DAYS} to ${MAX_DAYS}` })
    return summary
  }
  const thresholdMs = days * DAY_MS
  const list = Array.isArray(workspaces) ? workspaces : []
  let realOsTmp
  let realOsTmpKnown = false
  let hostTempFailure = null
  const hostTemp = async () => {
    if (!realOsTmpKnown) {
      realOsTmpKnown = true
      try {
        realOsTmp = await fs.realpath(systemTmp)
      } catch (error) {
        hostTempFailure = {
          path: systemTmp,
          code: 'HOST_TEMP_UNKNOWN',
          message: `the host temporary directory could not be resolved: ${messageOf(error)}`,
        }
      }
    }
    return realOsTmp
  }

  for (const workspace of list) {
    summary.visited += 1
    const rootInput = typeof workspace?.path === 'string' ? workspace.path.trim() : ''
    if (rootInput === '') {
      summary.skipped.push({ path: String(workspace?.path ?? ''), reason: 'workspace-missing' })
      continue
    }
    const rootPath = resolve(rootInput)
    if (isFilesystemRoot(rootPath)) {
      summary.skipped.push({ path: rootPath, reason: 'workspace-root' })
      continue
    }

    let rootStat
    try {
      rootStat = await fs.lstat(rootPath)
    } catch (error) {
      if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') summary.skipped.push({ path: rootPath, reason: 'workspace-missing' })
      else summary.failed.push(failureOf(rootPath, error))
      continue
    }
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
      summary.skipped.push({ path: rootPath, reason: 'workspace-not-directory' })
      continue
    }
    let realRoot
    try {
      realRoot = await fs.realpath(rootPath)
    } catch (error) {
      summary.failed.push(failureOf(rootPath, error))
      continue
    }

    const tmpPath = join(rootPath, 'tmp')
    let tmpStat
    try {
      tmpStat = await fs.lstat(tmpPath)
    } catch (error) {
      if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') summary.skipped.push({ path: tmpPath, reason: 'tmp-missing' })
      else summary.failed.push(failureOf(tmpPath, error))
      continue
    }
    if (tmpStat.isSymbolicLink()) {
      summary.skipped.push({ path: tmpPath, reason: 'tmp-link' })
      continue
    }
    if (!tmpStat.isDirectory()) {
      summary.skipped.push({ path: tmpPath, reason: 'tmp-not-directory' })
      continue
    }
    let realTmp
    try {
      realTmp = await fs.realpath(tmpPath)
    } catch (error) {
      summary.failed.push(failureOf(tmpPath, error))
      continue
    }
    if (!isStrictlyInside(realRoot, realTmp)) {
      summary.skipped.push({ path: realTmp, reason: 'tmp-outside-workspace' })
      continue
    }
    await hostTemp()
    if (hostTempFailure !== null) {
      summary.failed.push(hostTempFailure)
      return summary
    }
    if (sameOrContains(realTmp, realOsTmp)) {
      summary.skipped.push({ path: realTmp, reason: 'tmp-host-temp' })
      continue
    }

    let entries
    try {
      entries = await fs.readdir(realTmp, { withFileTypes: true })
    } catch (error) {
      summary.failed.push(failureOf(realTmp, error))
      continue
    }
    entries = entries.slice().sort((left, right) => {
      const a = typeof left === 'string' ? left : left.name
      const b = typeof right === 'string' ? right : right.name
      return a < b ? -1 : a > b ? 1 : 0
    })

    for (const entry of entries) {
      if (isCancelled()) {
        summary.skipped.push({ path: realTmp, reason: 'cancelled' })
        break
      }
      const name = typeof entry === 'string' ? entry : entry.name
      if (!isSingleName(name)) {
        summary.failed.push({
          path: join(realTmp, String(name)),
          code: 'UNSAFE_NAME',
          message: `refusing to consider an entry whose name is not one path segment: ${JSON.stringify(name)}`,
        })
        continue
      }
      const candidate = join(realTmp, name)
      if (dirname(candidate) !== realTmp || basename(candidate) !== name) {
        summary.failed.push({ path: candidate, code: 'UNSAFE_PATH', message: 'refusing to consider a candidate outside the resolved tmp' })
        continue
      }
      let stat
      try {
        stat = await fs.lstat(candidate)
      } catch (error) {
        summary.failed.push(failureOf(candidate, error))
        continue
      }
      if (stat.isSymbolicLink()) {
        summary.skipped.push({ path: candidate, reason: 'link' })
        continue
      }

      let newest
      try {
        newest = await newestMtimeOf(candidate, { fs })
      } catch (error) {
        summary.failed.push(failureOf(error?.path ?? candidate, error))
        summary.skipped.push({ path: candidate, reason: 'unreadable' })
        continue
      }
      if (!(now - newest > thresholdMs)) {
        summary.skipped.push({ path: candidate, reason: 'fresh' })
        continue
      }
      if (isCancelled()) {
        summary.skipped.push({ path: candidate, reason: 'cancelled' })
        break
      }
      if (dirname(candidate) !== realTmp || basename(candidate) !== name) {
        summary.failed.push({ path: candidate, code: 'UNSAFE_PATH', message: 'refusing to remove a candidate outside the resolved tmp' })
        continue
      }

      const removal = { files: 0, bytes: 0, failed: [], cancelled: false }
      const removed = await removeNode(candidate, { fs, isCancelled, state: removal })
      summary.removedFiles += removal.files
      summary.removedBytes += removal.bytes
      for (const failure of removal.failed) summary.failed.push(failure)
      if (removal.cancelled) {
        summary.skipped.push({ path: candidate, reason: 'cancelled' })
        break
      }
      if (removed) summary.removedEntries += 1
    }
  }
  return summary
}
