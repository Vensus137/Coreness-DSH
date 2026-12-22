/**
 * The one HTTP owner of the media feature: QwenCloud Token Plan origin, Bearer key, timeouts, response
 * parsing, error mapping, redownload-safe GETs, and the task-list recovery for a lost video task id.
 *
 * POST calls are made exactly once and never retried: a transport failure, timeout or abort while
 * waiting for a sync image POST or a video submit becomes `AMBIGUOUS_SUBMISSION`. Only idempotent GETs
 * (task polling, downloading) are retried, with a short backoff and within their time budget.
 *
 * Nothing here logs. Error messages are scrubbed of the key and of URLs, and the signed media URLs the
 * vendor returns are used only to download and are never put into an error, a record or a sidecar.
 *
 * @module @coreness/media/qwen
 */

import { scrub } from './errors.js'

/** The Token Plan host the media API is served from. */
export const ORIGIN = 'https://token-plan.maas.qwencloudapi.com'

/** The request paths. */
export const ENDPOINTS = Object.freeze({
  models: '/compatible-mode/v1/models',
  image: '/api/v1/services/aigc/multimodal-generation/generation',
  video: '/api/v1/services/aigc/video-generation/video-synthesis',
  tasks: '/api/v1/tasks/',
})

/** The time budgets in milliseconds, agreed with the tools' `timeoutMs`. */
export const TIMEOUTS = Object.freeze({
  image: 270_000,
  submit: 60_000,
  task: 30_000,
  list: 30_000,
  download: 120_000,
  models: 15_000,
})

/** The polling cadence between two task-detail GETs. */
export const POLL_INTERVAL_MS = 15_000

/** The task-list page size and the guard against a runaway pagination loop. */
export const TASK_PAGE_SIZE = 20
export const MAX_TASK_PAGES = 100

/** A coded failure of the media API layer. The message always starts with the stable code. */
export class QwenError extends Error {
  /**
   * @param {string} code the stable code
   * @param {string} message what happened and what to do
   * @param {Record<string, unknown>} [details] extra machine-readable fields
   */
  constructor(code, message, details = {}) {
    super(`${code}: ${message}`)
    this.name = 'QwenError'
    this.code = code
    for (const [key, value] of Object.entries(details)) {
      if (key !== 'code' && key !== 'message' && value !== undefined) this[key] = value
    }
  }
}

/* ------------------------------------------------------------------------------------------------
 * Pure response parsers
 * ---------------------------------------------------------------------------------------------- */

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

function epochOf(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value)
  return null
}

/**
 * Collect every generated image URL from a sync response: `output.choices[*].message.content[*].image`,
 * across all choices and all content items.
 * @param {object} json the response body
 * @returns {{images: string[], requestId: string|null, usage: object|null}} the images in response order
 */
export function parseImageResponse(json) {
  const output = isObject(json?.output) ? json.output : {}
  const images = []
  for (const choice of Array.isArray(output.choices) ? output.choices : []) {
    const content = choice?.message?.content
    if (!Array.isArray(content)) continue
    for (const part of content) {
      if (isObject(part) && typeof part.image === 'string' && part.image !== '') images.push(part.image)
    }
  }
  return {
    images,
    requestId: typeof json?.request_id === 'string' ? json.request_id : null,
    usage: isObject(json?.usage) ? json.usage : null,
  }
}

/**
 * Parse a video-submit response.
 * @param {object} json the response body
 * @returns {{taskId: string|null, status: string, requestId: string|null}} the submitted task
 */
export function parseVideoSubmit(json) {
  const output = isObject(json?.output) ? json.output : {}
  return {
    taskId: typeof output.task_id === 'string' && output.task_id !== '' ? output.task_id : null,
    status: typeof output.task_status === 'string' ? output.task_status : 'PENDING',
    requestId: typeof json?.request_id === 'string' ? json.request_id : null,
  }
}

/**
 * Parse a task-detail response. HTTP 200 is not success: `output.task_status` decides, and
 * FAILED/CANCELED/UNKNOWN are ordinary 200 bodies.
 * @param {object} json the response body
 * @returns {{taskId: string|null, status: string|null, videoUrl: string|null, code: string|null, message: string|null, origPrompt: string|null, submitTime: unknown, endTime: unknown, usage: object|null, requestId: string|null, model: string|null}} the detail
 */
export function parseTaskDetail(json) {
  const output = isObject(json?.output) ? json.output : {}
  return {
    taskId: typeof output.task_id === 'string' ? output.task_id : null,
    status: typeof output.task_status === 'string' ? output.task_status : null,
    videoUrl: typeof output.video_url === 'string' && output.video_url !== '' ? output.video_url : null,
    code: typeof output.code === 'string' ? output.code : typeof json?.code === 'string' ? json.code : null,
    message: typeof output.message === 'string' ? output.message : typeof json?.message === 'string' ? json.message : null,
    origPrompt: typeof output.orig_prompt === 'string' ? output.orig_prompt : null,
    submitTime: output.submit_time ?? null,
    endTime: output.end_time ?? null,
    usage: isObject(json?.usage) ? json.usage : null,
    requestId: typeof json?.request_id === 'string' ? json.request_id : null,
    model: typeof json?.model === 'string' ? json.model : typeof output.model === 'string' ? output.model : null,
  }
}

/**
 * Parse one page of the task list.
 * @param {object} json the response body
 * @returns {{tasks: Array<{taskId: string, model: string|null, status: string|null, gmtCreate: number|null, requestId: string|null}>, total: number|null, totalPage: number|null, pageNo: number|null, pageSize: number|null, requestId: string|null}} the page
 */
export function parseTaskList(json) {
  const num = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : null)
  const tasks = []
  for (const item of Array.isArray(json?.data) ? json.data : []) {
    if (!isObject(item) || typeof item.task_id !== 'string' || item.task_id === '') continue
    tasks.push({
      taskId: item.task_id,
      model: typeof item.model_name === 'string' ? item.model_name : null,
      status: typeof item.status === 'string' ? item.status : null,
      gmtCreate: epochOf(item.gmt_create),
      requestId: typeof item.request_id === 'string' ? item.request_id : null,
    })
  }
  return {
    tasks,
    total: num(json?.total),
    totalPage: num(json?.total_page),
    pageNo: num(json?.page_no),
    pageSize: num(json?.page_size),
    requestId: typeof json?.request_id === 'string' ? json.request_id : null,
  }
}

/**
 * Extract the model ids from the vendor's compatible-mode model list.
 * @param {object} json the response body
 * @returns {string[]} the ids in response order, without duplicates handling (the caller merges)
 */
export function parseModelsList(json) {
  const out = []
  for (const item of Array.isArray(json?.data) ? json.data : []) {
    const id = typeof item === 'string' ? item : typeof item?.id === 'string' ? item.id : ''
    if (id !== '') out.push(id)
  }
  return out
}

/**
 * Whether a 400 error is QwenCloud's content moderation: `DataInspectionFailed` or
 * `InvalidParameter.DataInspection`.
 * @param {string} code the API code
 * @param {string} [message] the API message
 * @returns {boolean} true for moderation
 */
export function isContentModeration(code, message = '') {
  return /DataInspection/i.test(String(code)) || /DataInspection/i.test(String(message))
}

function apiErrorOf(body, rawText) {
  let code = ''
  let message = ''
  let requestId = ''
  if (isObject(body)) {
    const inner = isObject(body.error) ? body.error : body
    if (typeof inner.code === 'string') code = inner.code
    if (typeof inner.message === 'string') message = inner.message
    if (typeof body.request_id === 'string') requestId = body.request_id
    else if (typeof inner.request_id === 'string') requestId = inner.request_id
  }
  if (message === '' && typeof rawText === 'string' && rawText.trim() !== '' && !rawText.trim().startsWith('<')) {
    message = rawText.trim().slice(0, 400)
  }
  return { code, message, requestId }
}

function failureFromHttp(status, body, rawText, secret) {
  const { code, message, requestId } = apiErrorOf(body, rawText)
  const apiMessage = scrub(message, secret)
  const tail = `${code !== '' ? `, API code ${code}` : ''}${requestId !== '' ? `, request_id ${requestId}` : ''}`
  const detail = apiMessage !== '' ? `: ${apiMessage}` : ''
  const base = `HTTP ${status}${tail}${detail}`
  const meta = { httpStatus: status, apiCode: code || undefined, requestId: requestId || undefined }
  if (status === 401 || status === 403) {
    return new QwenError('AUTH_FAILED', `QwenCloud did not accept the API key, the Token Plan plan or the model (${base}). Check the key in Coreness → Media and that the plan and the chosen model are available; a 403 can also mean the model is not included for this key or that an async header was sent to a sync-only model. Nothing was retried.`, meta)
  }
  if (status === 429) {
    const quota = /insufficient[_\s-]?quota/i.test(code) || /insufficient[_\s-]?quota/i.test(apiMessage)
    if (quota) {
      return new QwenError('QUOTA_EXCEEDED', `the QwenCloud Token Plan quota is exhausted (${base}). Do not retry the request; wait for the quota to reset or check the plan in the QwenCloud console. Nothing was retried.`, meta)
    }
    return new QwenError('RATE_LIMITED', `QwenCloud rate-limited the request (${base}). Wait briefly before another call; nothing was retried automatically.`, meta)
  }
  if (status === 400) {
    if (isContentModeration(code, apiMessage)) {
      return new QwenError('CONTENT_REJECTED', `QwenCloud content moderation rejected the prompt or an input image (${base}). Change the prompt or the input and try again; nothing was retried, and whether credits were charged is unknown.`, meta)
    }
    if (/^InvalidParameter/i.test(code)) {
      return new QwenError('INVALID_ARGS', `QwenCloud rejected the request parameters (${base}). Fix the arguments and try again; nothing was retried.`, meta)
    }
    return new QwenError('UPSTREAM', `QwenCloud returned HTTP 400 (${base}). Read the API message and fix what it names if it is an argument; nothing was retried.`, meta)
  }
  return new QwenError('UPSTREAM', `QwenCloud returned an error (${base}). Nothing was retried; if this was a POST, do not resubmit blindly — check the task list or the QwenCloud console before another attempt.`, meta)
}

/* ------------------------------------------------------------------------------------------------
 * The client
 * ---------------------------------------------------------------------------------------------- */

function defaultSleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new QwenError('ABORTED', 'the wait was cancelled', { aborted: true }))
      return
    }
    const onAbort = () => {
      clearTimeout(timer)
      reject(new QwenError('ABORTED', 'the wait was cancelled', { aborted: true }))
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Create one media API client. `fetch`, `origin`, the timeouts, the clock and the sleep function are
 * injectable for fixtures; none of them is a config field.
 * @param {{fetch?: typeof fetch, origin?: string, timeouts?: object, pollIntervalMs?: number, maxTaskPages?: number, now?: () => number, sleep?: (ms: number, signal?: AbortSignal) => Promise<void>}} [options] client options
 * @returns {object} the client
 */
export function createQwen(options = {}) {
  const fetchImpl = options.fetch ?? globalThis.fetch
  const origin = String(options.origin ?? ORIGIN).replace(/\/+$/, '')
  const timeouts = { ...TIMEOUTS, ...(options.timeouts ?? {}) }
  const now = options.now ?? (() => Date.now())
  const sleep = options.sleep ?? defaultSleep
  const pollIntervalMs = options.pollIntervalMs ?? POLL_INTERVAL_MS
  const maxTaskPages = options.maxTaskPages ?? MAX_TASK_PAGES

  async function call({ method, path, key, body, timeoutMs, signal, headers = {} }) {
    if (typeof fetchImpl !== 'function') throw new QwenError('UPSTREAM', 'this runtime has no fetch implementation; nothing was sent')
    if (signal?.aborted) throw new QwenError('ABORTED', 'the call was cancelled before it was sent; nothing was sent', { aborted: true, kind: 'abort-before' })
    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, timeoutMs)
    const onAbort = () => controller.abort()
    signal?.addEventListener('abort', onAbort, { once: true })
    let response
    let text
    try {
      response = await fetchImpl(`${origin}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${key}`,
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...headers,
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: controller.signal,
        redirect: 'manual',
      })
      text = await response.text()
    } catch (error) {
      if (timedOut) throw new QwenError('UPSTREAM', `the request timed out after ${Math.round(timeoutMs / 1000)} s; nothing was retried`, { kind: 'timeout', timedOut: true })
      if (signal?.aborted) throw new QwenError('ABORTED', 'the call was cancelled while waiting for the response', { kind: 'abort', aborted: true })
      throw new QwenError('UPSTREAM', `the request failed: ${scrub(error?.message ?? String(error), key)}; nothing was retried`, { kind: 'transport' })
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
    let json = null
    if (text !== '') {
      try {
        json = JSON.parse(text)
      } catch {
        json = null
      }
    }
    if (response.status >= 300 && response.status < 400) {
      throw new QwenError('UPSTREAM', `QwenCloud answered with a redirect (HTTP ${response.status}); the request was not followed and nothing was retried`, { httpStatus: response.status })
    }
    if (response.status < 200 || response.status >= 300) {
      throw failureFromHttp(response.status, json, text, key)
    }
    if (!isObject(json)) {
      throw new QwenError('UPSTREAM', `QwenCloud returned a success response that was not a JSON object (HTTP ${response.status}); nothing was retried`, { kind: 'malformed', malformed: true, httpStatus: response.status })
    }
    return json
  }

  function ambiguousOf(error, what, timeoutMs) {
    if (error instanceof QwenError && (error.kind === 'timeout' || error.kind === 'transport' || error.kind === 'abort' || error.kind === 'malformed')) {
      const why = error.kind === 'timeout'
        ? `timed out after ${Math.round(timeoutMs / 1000)} s`
        : error.kind === 'abort'
          ? 'was cancelled while waiting for the response'
          : error.kind === 'malformed'
            ? 'returned a success response that could not be read'
            : 'lost its response'
      const where = what === 'video'
        ? 'Do not resend it: call media_video_get without task_id to look for the task in the recent list (or wait and check the QwenCloud console) before another attempt'
        : 'Do not resend it blindly: check the QwenCloud console before another attempt'
      return new QwenError('AMBIGUOUS_SUBMISSION', `the ${what} request ${why}; it may have reached QwenCloud and been charged. ${where}; nothing was retried.`, { uncertain: true, kind: error.kind, cause: error })
    }
    return error
  }

  async function generateImage(key, body, { signal } = {}) {
    let json
    try {
      json = await call({ method: 'POST', path: ENDPOINTS.image, key, body, timeoutMs: timeouts.image, signal })
    } catch (error) {
      throw ambiguousOf(error, 'image', timeouts.image)
    }
    const parsed = parseImageResponse(json)
    if (parsed.images.length === 0) {
      const rid = parsed.requestId !== null ? ` (request_id ${parsed.requestId})` : ''
      throw new QwenError('UPSTREAM', `QwenCloud accepted the image request but returned no image URL${rid}. The request may have been charged; do not resend blindly — check the QwenCloud console before another attempt.`, { requestId: parsed.requestId ?? undefined })
    }
    return parsed
  }

  async function submitVideo(key, body, { signal } = {}) {
    let json
    try {
      json = await call({ method: 'POST', path: ENDPOINTS.video, key, body, timeoutMs: timeouts.submit, signal, headers: { 'x-dashscope-async': 'enable' } })
    } catch (error) {
      throw ambiguousOf(error, 'video', timeouts.submit)
    }
    const parsed = parseVideoSubmit(json)
    if (parsed.taskId === null) {
      const rid = parsed.requestId !== null ? ` (request_id ${parsed.requestId})` : ''
      throw new QwenError('UPSTREAM', `QwenCloud accepted the video submission but returned no task_id${rid}; check media_video_get without task_id before resubmitting, because a task may exist and may have been charged.`, { uncertain: true, requestId: parsed.requestId ?? undefined })
    }
    return parsed
  }

  async function getTask(key, taskId, { signal, timeoutMs } = {}) {
    const budget = typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : timeouts.task
    const json = await call({ method: 'GET', path: `/api/v1/tasks/${encodeURIComponent(taskId)}`, key, timeoutMs: budget, signal })
    return parseTaskDetail(json)
  }

  async function listTasks(key, { model, pageNo = 1, pageSize = TASK_PAGE_SIZE, signal, timeoutMs } = {}) {
    const params = new URLSearchParams()
    if (typeof model === 'string' && model !== '') params.set('model_name', model)
    params.set('page_no', String(pageNo))
    params.set('page_size', String(pageSize))
    const budget = typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : timeouts.list
    const json = await call({ method: 'GET', path: `${ENDPOINTS.tasks}?${params.toString()}`, key, timeoutMs: budget, signal })
    return parseTaskList(json)
  }

  async function listModels(key, { signal } = {}) {
    const json = await call({ method: 'GET', path: ENDPOINTS.models, key, timeoutMs: timeouts.models, signal })
    return parseModelsList(json)
  }

  /**
   * Walk every page of the task list for one model: `page_no` from 1 to `total_page`, stopping on an
   * empty or short page, with a hard page guard. Tasks are deduplicated by id. An absolute `deadline`
   * budgets every page GET and stops the walk when the budget ends (`timeBounded`, `truncated`).
   */
  async function enumerateTasks(key, { model, signal, deadline } = {}) {
    const bounded = typeof deadline === 'number' && Number.isFinite(deadline)
    const byId = new Map()
    let total = null
    let totalPage = null
    let pageNo = 0
    let truncated = false
    let timeBounded = false
    for (pageNo = 1; pageNo <= maxTaskPages; pageNo++) {
      let timeoutMs = timeouts.list
      if (bounded) {
        const remaining = deadline - now()
        if (remaining <= 0) {
          truncated = true
          timeBounded = true
          break
        }
        timeoutMs = Math.min(timeouts.list, remaining)
      }
      let page
      try {
        page = await listTasks(key, { model, pageNo, pageSize: TASK_PAGE_SIZE, signal, timeoutMs })
      } catch (error) {
        if (bounded && error?.code !== 'ABORTED' && now() >= deadline) {
          truncated = true
          timeBounded = true
          break
        }
        throw error
      }
      if (page.total !== null) total = page.total
      if (page.totalPage !== null) totalPage = page.totalPage
      for (const entry of page.tasks) if (!byId.has(entry.taskId)) byId.set(entry.taskId, entry)
      if (page.tasks.length === 0 || page.tasks.length < TASK_PAGE_SIZE) break
      if (totalPage !== null) {
        if (pageNo >= totalPage) break
      } else if (total !== null && byId.size >= total) {
        break
      }
      if (bounded && deadline - now() <= 0) {
        truncated = true
        timeBounded = true
        break
      }
      if (pageNo === maxTaskPages) truncated = true
    }
    const tasks = [...byId.values()]
    tasks.sort((a, b) => ((b.gmtCreate ?? 0) - (a.gmtCreate ?? 0)) || String(a.taskId).localeCompare(String(b.taskId)))
    return { tasks, total, totalPage, truncated, timeBounded }
  }

  /**
   * Fetch one task detail, retrying transient GET failures a couple of times within the poll budget.
   * With an absolute `deadline`, each attempt's timeout is capped to the remaining budget, a retry that
   * cannot afford both its backoff and a useful GET is skipped, and an exhausted budget returns null so
   * the caller can report the task's last known PENDING/RUNNING state instead of a timeout error.
   */
  async function pollOnce(key, taskId, { signal, deadline } = {}) {
    const bounded = typeof deadline === 'number' && Number.isFinite(deadline)
    let lastError
    for (let attempt = 0; attempt <= 2; attempt++) {
      if (signal?.aborted) throw new QwenError('ABORTED', `the wait for task ${taskId} was cancelled; the task was not resubmitted`, { aborted: true, taskId })
      let timeoutMs = timeouts.task
      if (bounded) {
        const remaining = deadline - now()
        if (remaining <= 0) return null
        timeoutMs = Math.min(timeouts.task, remaining)
      }
      try {
        return await getTask(key, taskId, { signal, timeoutMs })
      } catch (error) {
        lastError = error
        if (error.code === 'ABORTED') throw new QwenError('ABORTED', `the wait for task ${taskId} was cancelled; the task was not resubmitted`, { aborted: true, taskId })
        if (!(error.code === 'UPSTREAM' || error.code === 'RATE_LIMITED')) throw withTaskContext(error, taskId)
        if (attempt < 2) {
          const pause = 500 * (attempt + 1)
          if (bounded) {
            const remaining = deadline - now()
            if (remaining <= 0) return null
            if (remaining <= pause + 1000) return null
          }
          try {
            await sleep(pause, signal)
          } catch {
            throw new QwenError('ABORTED', `the wait for task ${taskId} was cancelled; the task was not resubmitted`, { aborted: true, taskId })
          }
          if (bounded && deadline - now() <= 0) return null
        }
      }
    }
    if (bounded && deadline - now() <= 0) return null
    throw withTaskContext(lastError, taskId)
  }

  function withTaskContext(error, taskId) {
    if (error instanceof QwenError && (error.code === 'TASK_FAILED' || error.code === 'TASK_CANCELED' || error.code === 'TASK_EXPIRED')) return error
    const code = typeof error?.code === 'string' && error.code !== '' ? error.code : 'UPSTREAM'
    const colon = error?.message?.indexOf(': ') ?? -1
    const raw = error instanceof Error && colon > 0 && /^[A-Z][A-Z0-9_]*$/.test(error.message.slice(0, colon)) ? error.message.slice(colon + 2) : String(error?.message ?? error)
    return new QwenError(code, `${raw} — task_id ${taskId} is preserved; the task was not resubmitted. Call media_video_get with this task_id within 24 h to continue.`, { taskId, cause: error })
  }

  function taskErrorOf(detail, taskId, key) {
    if (detail.status === 'FAILED') {
      const apiCode = detail.code ?? 'unknown'
      const apiMessage = detail.message ?? ''
      const detailText = `${apiCode}${apiMessage !== '' ? ` — ${scrub(apiMessage, key)}` : ''}`
      return new QwenError('TASK_FAILED', `task ${taskId} ended FAILED: ${detailText}. The task was not resubmitted; whether credits were charged is unknown — check the QwenCloud console. Fix the parameters before submitting a new task.`, { taskId, apiCode: detail.code ?? undefined, requestId: detail.requestId ?? undefined })
    }
    if (detail.status === 'CANCELED') {
      const apiCode = detail.code ?? null
      const apiMessage = detail.message ?? ''
      const detailText = apiCode !== null || apiMessage !== ''
        ? ` (${apiCode ?? 'no code'}${apiMessage !== '' ? ` — ${scrub(apiMessage, key)}` : ''})`
        : ''
      return new QwenError('TASK_CANCELED', `task ${taskId} was CANCELED${detailText}. It was not resubmitted and no new task was created; whether credits were charged is unknown.`, { taskId, apiCode: detail.code ?? undefined, requestId: detail.requestId ?? undefined })
    }
    if (detail.status === 'UNKNOWN') {
      return new QwenError('TASK_EXPIRED', `task ${taskId} was not found or is older than 24 h (QwenCloud returned UNKNOWN). No new task was submitted; media_video_get without task_id lists the recent tasks if you need to find another id.`, { taskId })
    }
    return new QwenError('UPSTREAM', `task ${taskId} reported an unexpected status "${String(detail.status)}"; it was not resubmitted. Call media_video_get with this task_id later, or check the QwenCloud console.`, { taskId })
  }

  /**
   * Poll one task until it reaches a terminal status, the wait budget ends, or the tool-level `deadline`
   * ends. The wait clock starts before the first poll, every GET is capped to the remaining budget, and
   * a budget-limited poll returns the last known non-terminal detail (or a minimal PENDING detail when
   * no GET could finish) so the caller can return the resumable task with its task_id.
   * @returns {Promise<{status: 'SUCCEEDED'|'PENDING'|'RUNNING', detail: object}>} the terminal-or-last detail
   */
  async function pollVideoTask(key, taskId, { waitSeconds = 240, signal, deadline } = {}) {
    const started = now()
    const waitEnd = started + waitSeconds * 1000
    const toolEnd = typeof deadline === 'number' && Number.isFinite(deadline) ? deadline : Infinity
    let detail = null
    let first = true
    for (;;) {
      if (signal?.aborted) throw new QwenError('ABORTED', `the wait for task ${taskId} was cancelled; it is preserved and was not resubmitted — call media_video_get with this task_id within 24 h.`, { aborted: true, taskId })
      const pollEnd = first && waitSeconds === 0 ? toolEnd : Math.min(waitEnd, toolEnd)
      if (Number.isFinite(pollEnd) && now() >= pollEnd) break
      const polled = await pollOnce(key, taskId, { signal, deadline: Number.isFinite(pollEnd) ? pollEnd : undefined })
      if (polled === null) break
      detail = polled
      first = false
      if (detail.status === 'SUCCEEDED') return { status: 'SUCCEEDED', detail }
      if (detail.status === 'FAILED' || detail.status === 'CANCELED' || detail.status === 'UNKNOWN') throw taskErrorOf(detail, taskId, key)
      if (detail.status !== 'PENDING' && detail.status !== 'RUNNING') throw taskErrorOf(detail, taskId, key)
      const pauseEnd = Math.min(waitEnd, toolEnd)
      const remaining = pauseEnd - now()
      if (remaining <= 0) break
      const pause = Math.min(pollIntervalMs, remaining)
      if (pause > 0) {
        try {
          await sleep(pause, signal)
        } catch (error) {
          throw new QwenError('ABORTED', `the wait for task ${taskId} was cancelled after the task was submitted; it is preserved and was not resubmitted — call media_video_get with this task_id within 24 h.`, { aborted: true, taskId, cause: error })
        }
      }
      if (now() >= pauseEnd) break
    }
    const cutShort = toolEnd < waitEnd && now() >= toolEnd
    if (detail === null) {
      return {
        status: 'PENDING',
        detail: { taskId, status: 'PENDING', videoUrl: null, code: null, message: null, origPrompt: null, submitTime: null, endTime: null, usage: null, requestId: null, model: null },
        budgetExhausted: true,
        cutShort,
      }
    }
    return { status: detail.status, detail, ...(cutShort ? { cutShort: true } : {}) }
  }

  async function download(url, { signal, timeoutMs = timeouts.download } = {}) {
    if (typeof url !== 'string' || url === '') throw new QwenError('DOWNLOAD_FAILED', 'the vendor returned no URL to download; the file was not saved and nothing was retried')
    let parsed
    try {
      parsed = new URL(url)
    } catch {
      throw new QwenError('DOWNLOAD_FAILED', 'the vendor returned a malformed download URL; the file was not saved and nothing was retried')
    }
    if (parsed.protocol !== 'https:') throw new QwenError('DOWNLOAD_FAILED', 'the download URL is not https; only https downloads are accepted, the file was not saved and nothing was retried')
    if (typeof fetchImpl !== 'function') throw new QwenError('DOWNLOAD_FAILED', 'this runtime has no fetch implementation; the file was not saved')
    const started = now()
    const deadline = started + timeoutMs
    let lastError
    for (let attempt = 0; attempt < 3; attempt++) {
      if (signal?.aborted) throw new QwenError('ABORTED', 'the download was cancelled; the file was not saved', { aborted: true })
      const remaining = deadline - now()
      if (remaining <= 0) break
      const controller = new AbortController()
      let timedOut = false
      const timer = setTimeout(() => {
        timedOut = true
        controller.abort()
      }, remaining)
      const onAbort = () => controller.abort()
      signal?.addEventListener('abort', onAbort, { once: true })
      try {
        const response = await fetchImpl(url, { method: 'GET', redirect: 'follow', signal: controller.signal })
        if (response.status < 200 || response.status >= 300) {
          lastError = new QwenError('DOWNLOAD_FAILED', `the download failed with HTTP ${response.status}; the file was not saved`)
          if (response.status >= 400 && response.status < 500 && response.status !== 429) break
        } else {
          const buffer = new Uint8Array(await response.arrayBuffer())
          if (buffer.length > 0) return { bytes: buffer, contentType: response.headers?.get?.('content-type') ?? '' }
          lastError = new QwenError('DOWNLOAD_FAILED', 'the download returned an empty body; the file was not saved')
        }
      } catch (error) {
        if (timedOut) lastError = new QwenError('DOWNLOAD_FAILED', `the download timed out after ${Math.round(timeoutMs / 1000)} s; the file was not saved`)
        else if (signal?.aborted) throw new QwenError('ABORTED', 'the download was cancelled; the file was not saved', { aborted: true })
        else lastError = new QwenError('DOWNLOAD_FAILED', `the download failed: ${scrub(error?.message ?? String(error))}; the file was not saved`)
      } finally {
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
      }
      if (attempt < 2) {
        const pause = Math.min(300 * (attempt + 1), Math.max(0, deadline - now() - 1))
        if (pause > 0) {
          try {
            await sleep(pause, signal)
          } catch {
            throw new QwenError('ABORTED', 'the download was cancelled; the file was not saved', { aborted: true })
          }
        }
        if (now() >= deadline) break
      }
    }
    throw lastError ?? new QwenError('DOWNLOAD_FAILED', 'the download could not be completed within its time budget; the file was not saved')
  }

  /**
   * The recovery for a lost video-submit response: enumerate every page for the model, keep tasks whose
   * `gmt_create` lies in [submitStart−60 s, now], read each candidate's detail for `orig_prompt`, and
   * adopt the task only when exactly one candidate remains (all of them when the call had no prompt).
   * Inside this window a candidate is never silently dropped: zero or more than one ends in
   * `AMBIGUOUS_SUBMISSION` with the candidate ids and the advice to use media_video_get without task_id.
   */
  async function recoverLostVideoTask(key, { model, prompt, submitStart, now: upperNow, signal, deadline } = {}) {
    const bounded = typeof deadline === 'number' && Number.isFinite(deadline)
    const upper = upperNow ?? now()
    const lower = submitStart - 60_000
    let enumeration
    try {
      enumeration = await enumerateTasks(key, { model, signal, deadline: bounded ? deadline : undefined })
    } catch (error) {
      if (error?.code === 'ABORTED') {
        throw new QwenError('AMBIGUOUS_SUBMISSION', `the video submission response was lost and the task-list check was cancelled; the task may exist and may have been charged. Do not resubmit; call media_video_get without task_id within 24 h to look for it.`, { uncertain: true, candidates: [], cause: error })
      }
      throw new QwenError('AMBIGUOUS_SUBMISSION', `the video submission response was lost and the task list could not be read (${error?.code ?? 'UNKNOWN'}: ${scrub(error?.message ?? String(error), key)}); the task may exist and may have been charged. Do not resubmit; call media_video_get without task_id within 24 h to look for it.`, { uncertain: true, candidates: [], cause: error })
    }
    const inWindow = enumeration.tasks.filter((entry) => (entry.model === null || entry.model === model) && entry.gmtCreate !== null && entry.gmtCreate >= lower && entry.gmtCreate <= upper)
    const checked = []
    let detailsTimeBounded = false
    for (const entry of inWindow) {
      if (signal?.aborted) {
        throw new QwenError('AMBIGUOUS_SUBMISSION', `the video submission response was lost and the candidate check was cancelled; candidates in the window: ${inWindow.map((item) => item.taskId).join(', ') || 'none'}. Do not resubmit; call media_video_get without task_id within 24 h.`, { uncertain: true, candidates: inWindow.map((item) => item.taskId), cause: undefined })
      }
      let detail = null
      let timeoutMs = timeouts.task
      if (bounded) {
        const remaining = deadline - now()
        if (remaining > 0) {
          timeoutMs = Math.min(timeouts.task, remaining)
        } else {
          detailsTimeBounded = true
          checked.push({ ...entry, detail: null, origPrompt: null, status: entry.status })
          continue
        }
      }
      try {
        detail = await getTask(key, entry.taskId, { signal, timeoutMs })
      } catch (error) {
        if (error?.code === 'ABORTED') {
          throw new QwenError('AMBIGUOUS_SUBMISSION', `the video submission response was lost and the candidate check was cancelled; candidates in the window: ${inWindow.map((item) => item.taskId).join(', ') || 'none'}. Do not resubmit; call media_video_get without task_id within 24 h.`, { uncertain: true, candidates: inWindow.map((item) => item.taskId) })
        }
        detail = null
      }
      checked.push({ ...entry, detail, origPrompt: detail?.origPrompt ?? null, status: detail?.status ?? entry.status })
    }
    const wantedPrompt = typeof prompt === 'string' ? prompt.trim() : ''
    const unresolved = checked.filter((entry) => entry.detail === null)
    const matches = wantedPrompt === ''
      ? checked
      : checked.filter((entry) => entry.detail !== null && entry.origPrompt !== null && entry.origPrompt.trim() === wantedPrompt)
    if (enumeration.truncated === true || unresolved.length > 0 || matches.length !== 1) {
      const ids = (matches.length > 0 && unresolved.length === 0 ? matches : checked).map((entry) => entry.taskId)
      const allIds = ids.length > 0 ? ids.join(', ') : 'none'
      const stopNote = enumeration.timeBounded === true || detailsTimeBounded
        ? ' (the tool time budget ended before the candidate check finished)'
        : enumeration.truncated === true
          ? ' (the page guard was reached before the list ended)'
          : ''
      throw new QwenError('AMBIGUOUS_SUBMISSION', `the video submission response was lost; the task list was searched for model ${model} and the window [${new Date(lower).toISOString()}, ${new Date(upper).toISOString()}] ${wantedPrompt === '' ? 'found' : 'matched'} ${matches.length} candidate(s)${unresolved.length > 0 ? ` and ${unresolved.length} candidate detail(s) could not be read` : ''}${stopNote}. Candidates: ${allIds}. The task may exist and may have been charged — do not resubmit; call media_video_get without task_id to see the recent tasks within 24 h.`, { uncertain: true, candidates: ids })
    }
    const only = matches[0]
    return { taskId: only.taskId, detail: only.detail, requestId: only.detail?.requestId ?? only.requestId ?? null, status: only.status, origPrompt: only.origPrompt }
  }

  /**
 * The recent-tasks list for the active video models: every page per model, client-side 24 h filter
   * and `gmt_create` descending sort, the newest `limitPerModel` per model (with the full recent count),
   * and each task's detail read for `orig_prompt` when available.
   */
  async function listRecentTasks(key, { models, since, signal, limitPerModel = 20, deadline } = {}) {
    const bounded = typeof deadline === 'number' && Number.isFinite(deadline)
    const tasks = []
    const groups = []
    let truncated = false
    let timeBounded = false
    for (const model of models) {
      if (bounded && deadline - now() <= 0) {
        truncated = true
        timeBounded = true
        groups.push({ model, total: null, shown: 0, unread: true })
        continue
      }
      const enumeration = await enumerateTasks(key, { model, signal, deadline: bounded ? deadline : undefined })
      if (enumeration.truncated) truncated = true
      if (enumeration.timeBounded === true) timeBounded = true
      const recent = enumeration.tasks.filter((entry) => (entry.model === null || entry.model === model) && entry.gmtCreate !== null && entry.gmtCreate >= since)
      for (const entry of recent) if (entry.model === null) entry.model = model
      recent.sort((a, b) => ((b.gmtCreate ?? 0) - (a.gmtCreate ?? 0)) || String(a.taskId).localeCompare(String(b.taskId)))
      const shown = recent.slice(0, limitPerModel)
      // A walk that stopped early with nothing recent in the pages it did read cannot claim this
      // model has no recent tasks: mark the group unread (unknown total) instead of a zero count.
      if (enumeration.truncated === true && recent.length === 0) {
        groups.push({ model, total: null, shown: 0, unread: true })
        continue
      }
      groups.push({ model, total: recent.length, shown: shown.length })
      for (const entry of shown) tasks.push({ ...entry, total: recent.length })
    }
    let detailsIncomplete = false
    for (const entry of tasks) {
      if (signal?.aborted) throw new QwenError('ABORTED', 'the recent-task list was cancelled', { aborted: true })
      let timeoutMs = timeouts.task
      if (bounded) {
        const remaining = deadline - now()
        if (remaining <= 0) {
          detailsIncomplete = true
          break
        }
        timeoutMs = Math.min(timeouts.task, remaining)
      }
      try {
        const detail = await getTask(key, entry.taskId, { signal, timeoutMs })
        entry.origPrompt = detail.origPrompt
        if (detail.status !== null) entry.status = detail.status
      } catch (error) {
        if (error?.code === 'ABORTED') throw error
        entry.origPrompt = null
        if (bounded && now() >= deadline) {
          detailsIncomplete = true
          break
        }
      }
    }
    if (detailsIncomplete) {
      truncated = true
      timeBounded = true
    }
    return { tasks, groups, truncated, timeBounded }
  }

  return { generateImage, submitVideo, getTask, listTasks, listModels, download, pollVideoTask, recoverLostVideoTask, listRecentTasks, enumerateTasks }
}
