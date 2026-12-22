/**
 * File ownership for the media tools: unique names that never overwrite, the sidecar JSON beside each
 * media file, and the per-task record under `<output_dir>/.tasks/<task_id>.json`.
 *
 * Every write goes through the injected `ctx.fs`; the output directory resolves against the session's
 * working directory (an absolute path stays absolute, `~` is not expanded). Task records are the one
 * place an overwrite is allowed, and only for the record's own task id; media files and sidecars are
 * created with `createIfAbsent`.
 *
 * @module @coreness/media/files
 */

import { randomBytes } from 'node:crypto'
import { extname, join } from 'node:path'
import { fail, scrub } from './errors.js'

export const DEFAULT_OUTPUT_DIR = 'media'
export const TASKS_DIR = '.tasks'

/**
 * UTC timestamp for a file name: `YYYYMMDD-HHmmss`.
 * @param {Date} [date] the moment
 * @returns {string} the formatted UTC timestamp
 */
export function timestampOf(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0')
  return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}-${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}`
}

/**
 * A model id as it appears in a file name: lower-case alphanumerics joined by single dashes.
 * @param {string} model the model id
 * @returns {string} the slug
 */
export function slugOf(model) {
  return String(model).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'model'
}

/**
 * Six lower-case hex characters from the platform's CSPRNG.
 * @param {number} [byteCount] bytes of randomness; three give six hex characters
 * @returns {string} the hex suffix
 */
export function randomHex(byteCount = 3) {
  return randomBytes(byteCount).toString('hex')
}

/**
 * The canonical unique media file name: `<kind>-<YYYYMMDD-HHmmss>-<model-slug>-<6 hex><suffix><ext>`.
 * @param {{kind: string, model: string, ext: string, date?: Date, hex?: string, suffix?: string}} parts the name parts
 * @returns {string} the file name (no directory)
 */
export function fileNameFor({ kind, model, ext, date = new Date(), hex = randomHex(), suffix = '' }) {
  const extension = ext.startsWith('.') ? ext : `.${ext}`
  return `${kind}-${timestampOf(date)}-${slugOf(model)}-${hex}${suffix}${extension}`
}

/**
 * The sidecar name of a media file: its base name with `.json`.
 * @param {string} fileName the media file name
 * @returns {string} the sidecar file name
 */
export function sidecarNameFor(fileName) {
  return `${fileName.slice(0, fileName.length - extname(fileName).length)}.json`
}

/**
 * The task record path relative to the session working directory.
 * @param {string} outputDir the output directory argument
 * @param {string} taskId the task id
 * @returns {string} `<outputDir>/.tasks/<taskId>.json`
 */
export function taskPathFor(outputDir, taskId) {
  return join(outputDir, TASKS_DIR, `${taskId}.json`)
}

/**
 * A task id safe to use as a file name (the validator already restricts it; this is the single guard
 * before a record path is built).
 * @param {string} taskId the task id
 * @returns {string} the unchanged id
 */
export function safeTaskId(taskId) {
  if (typeof taskId !== 'string' || !/^[A-Za-z0-9_-]+$/.test(taskId)) {
    throw fail('INVALID_ARGS', 'task_id must contain only letters, digits, dashes or underscores')
  }
  return taskId
}

/**
 * The output directory as a resolved workspace: the working directory, the argument as given, and the
 * directory target.
 * @param {object} ctx the cordis context
 * @param {{cwd: string, outputDir?: string, signal?: AbortSignal}} options the resolved cwd and directory
 * @returns {Promise<{cwd: string, outputDir: string, dirTarget: object, dirDisplay: string}>} the workspace
 */
export async function resolveOutput(ctx, { cwd, outputDir = DEFAULT_OUTPUT_DIR, signal }) {
  const dir = typeof outputDir === 'string' && outputDir.trim() !== '' ? outputDir.trim() : DEFAULT_OUTPUT_DIR
  const dirTarget = await ctx.fs.resolve(dir, { cwd, signal })
  return { cwd, outputDir: dir, dirTarget, dirDisplay: ctx.fs.processPath(dirTarget) }
}

/**
 * The sidecar object beside a media file. Only safe facts go in: no key, no Authorization header and no
 * vendor-signed URL. `inputs` lists the caller's local files (path, bytes) or public URLs.
 * @param {{model: string, kind: 'image'|'video', prompt: string, params: object, inputs?: object[], requestId?: string|null, taskId?: string|null, usage?: object|null, cost: object, createdAt: string, files: object[]}} facts the call facts
 * @returns {object} the sidecar
 */
export function sidecarOf({ model, kind, prompt, params, inputs = [], requestId = null, taskId, usage = null, cost, createdAt, files }) {
  const sidecar = {
    model,
    kind,
    prompt,
    params,
    inputs,
    request_id: requestId ?? null,
  }
  if (kind === 'video') sidecar.task_id = taskId ?? null
  sidecar.usage = usage ?? null
  sidecar.cost = cost
  sidecar.created_at = createdAt
  sidecar.files = files
  return sidecar
}

/**
 * Reserve a free media file target in the workspace: a random hex suffix first, a numeric suffix after
 * the retry budget. Existence is checked through `ctx.fs.stat`; nothing is written here.
 * @param {object} ctx the cordis context
 * @param {{workspace: object, kind: string, model: string, ext: string, signal?: AbortSignal, date?: Date, hex?: () => string}} options the name parts
 * @returns {Promise<{fileName: string, target: object, path: string}>} the free name
 */
export async function reserveMediaFile(ctx, { workspace, kind, model, ext, signal, date = new Date(), hex = randomHex }) {
  const extension = ext.startsWith('.') ? ext : `.${ext}`
  for (let attempt = 0; attempt < 16; attempt++) {
    const fileName = fileNameFor({ kind, model, ext: extension, date, hex: hex() })
    const target = await ctx.fs.resolve(join(workspace.outputDir, fileName), { cwd: workspace.cwd, signal })
    const info = await ctx.fs.stat(target, signal)
    if (info === undefined) return { fileName, target, path: ctx.fs.processPath(target) }
  }
  for (let suffix = 2; suffix < 1000; suffix++) {
    const fileName = fileNameFor({ kind, model, ext: extension, date, hex: hex(), suffix: `-${suffix}` })
    const target = await ctx.fs.resolve(join(workspace.outputDir, fileName), { cwd: workspace.cwd, signal })
    const info = await ctx.fs.stat(target, signal)
    if (info === undefined) return { fileName, target, path: ctx.fs.processPath(target) }
  }
  throw fail('WRITE_FAILED', `could not find a free file name in "${workspace.outputDir}" for a ${kind} from ${model}; check the directory and try again`)
}

/**
 * Write one media file under a fresh unique name with `createIfAbsent`. A name that a concurrent writer
 * took between the stat and the write is retried with another name; the bytes are never overwritten.
 * @param {object} ctx the cordis context
 * @param {{workspace: object, kind: string, model: string, ext: string, bytes: Uint8Array, signal?: AbortSignal, date?: Date, hex?: () => string}} options the write
 * @returns {Promise<{fileName: string, target: object, path: string, bytes: number}>} the saved file
 */
export async function writeMediaFile(ctx, { workspace, kind, model, ext, bytes, signal, date = new Date(), hex = randomHex }) {
  let lastError
  for (let attempt = 0; attempt < 8; attempt++) {
    const reserved = await reserveMediaFile(ctx, { workspace, kind, model, ext, signal, date, hex })
    try {
      await ctx.fs.writeBytes(reserved.target, bytes, { kind: 'createIfAbsent' }, signal)
      return { ...reserved, bytes: bytes.length }
    } catch (error) {
      lastError = error
      if (error?.code === 'FS_NOT_OBSERVED') continue
      throw fail('WRITE_FAILED', `could not write the media file "${reserved.path}": ${scrub(error?.message ?? String(error))}; choose a writable output_dir inside the session workspace`)
    }
  }
  throw fail('WRITE_FAILED', `could not write the media file in "${workspace.outputDir}" after retries: ${scrub(lastError?.message ?? String(lastError))}; choose a writable output_dir inside the session workspace`)
}

/**
 * Write the sidecar JSON next to a saved media file with `createIfAbsent`; an existing sidecar is never
 * overwritten.
 * @param {object} ctx the cordis context
 * @param {{workspace: object, fileName: string, sidecar: object, signal?: AbortSignal}} options the write
 * @returns {Promise<{path: string, target: object}>} the sidecar path
 */
export async function writeSidecarFile(ctx, { workspace, fileName, sidecar, signal }) {
  const name = sidecarNameFor(fileName)
  const target = await ctx.fs.resolve(join(workspace.outputDir, name), { cwd: workspace.cwd, signal })
  const path = ctx.fs.processPath(target)
  try {
    await ctx.fs.writeText(target, `${JSON.stringify(sidecar, null, 2)}\n`, { kind: 'createIfAbsent' }, signal)
  } catch (error) {
    throw fail('WRITE_FAILED', `the media file was saved but its sidecar "${path}" could not be written: ${scrub(error?.message ?? String(error))}; the media file itself is not lost`)
  }
  return { path, target }
}

/**
 * The task record target under `<output_dir>/.tasks/`.
 * @param {object} ctx the cordis context
 * @param {object} workspace the resolved output workspace
 * @param {string} taskId the task id
 * @param {AbortSignal} [signal] cancellation
 * @returns {Promise<{target: object, path: string}>} the record target
 */
export async function taskRecordTarget(ctx, workspace, taskId, signal) {
  safeTaskId(taskId)
  const target = await ctx.fs.resolve(taskPathFor(workspace.outputDir, taskId), { cwd: workspace.cwd, signal })
  return { target, path: ctx.fs.processPath(target) }
}

/**
 * Write (or update) one task's record unconditionally: only this task's own record path is written.
 * @param {object} ctx the cordis context
 * @param {object} workspace the resolved output workspace
 * @param {object} record the record
 * @param {AbortSignal} [signal] cancellation
 * @returns {Promise<{path: string}>} the record path
 */
export async function writeTaskRecord(ctx, workspace, record, signal) {
  const { target, path } = await taskRecordTarget(ctx, workspace, record.task_id, signal)
  try {
    await ctx.fs.writeText(target, `${JSON.stringify(record, null, 2)}\n`, undefined, signal)
  } catch (error) {
    throw fail('WRITE_FAILED', `could not write the task record "${path}": ${scrub(error?.message ?? String(error))}; check that output_dir is inside the session workspace and writable`)
  }
  return { path }
}

/**
 * Read one task record. A missing or unreadable record is null; the caller then works from the task
 * detail alone.
 * @param {object} ctx the cordis context
 * @param {object} workspace the resolved output workspace
 * @param {string} taskId the task id
 * @param {AbortSignal} [signal] cancellation
 * @returns {Promise<{record: object, path: string}|null>} the record, or null
 */
export async function readTaskRecord(ctx, workspace, taskId, signal) {
  try {
    const { target, path } = await taskRecordTarget(ctx, workspace, taskId, signal)
    const info = await ctx.fs.stat(target, signal)
    if (info === undefined || info.type !== 'file') return null
    const text = await ctx.fs.readText(target, signal)
    const record = JSON.parse(text)
    if (record === null || typeof record !== 'object' || Array.isArray(record)) return null
    return { record, path }
  } catch {
    return null
  }
}

/**
 * The lower-case file extension of a path, including the dot.
 * @param {string} path the path
 * @returns {string} the extension
 */
export function extensionOf(path) {
  return extname(path).toLowerCase()
}
