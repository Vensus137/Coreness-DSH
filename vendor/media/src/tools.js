/**
 * The four model-facing tools: `media_models`, `media_image_generate`, `media_video_generate`,
 * `media_video_get`. Each one owns its arguments and result shape; the catalog owns the rules, the
 * client owns HTTP, the files module owns names, records and sidecars.
 *
 * Every visible failure is a coded error (`CODE: ...`) raised before a request when the arguments or
 * inputs are wrong, and after it with the task id preserved when the vendor, the network or a download
 * fails. Results carry stable value fields (`cost.basis`, `files[].path`, `task_id`, `output_dir`) so the
 * page renders the same facts the text states.
 *
 * @module @coreness/media/tools
 */

import { basename } from 'node:path'
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools'
import {
  anchorOf,
  buildImageBody,
  buildMediaModelsText,
  buildVideoBody,
  costBasisOf,
  familyOf,
  imageInputRule,
  sniffImage,
  validateImageArgs,
  validateImageInputBytes,
  validateVideoArgs,
  validateVideoGetArgs,
  validateVideoInputBytes,
  videoInputRule,
} from './catalog.js'
import { settingsOf } from './config.js'
import { ArgsError, argFail, codeOf, fail, plainMessage, scrub } from './errors.js'
import {
  DEFAULT_OUTPUT_DIR,
  extensionOf,
  readTaskRecord,
  resolveOutput,
  sidecarOf,
  writeMediaFile,
  writeSidecarFile,
  writeTaskRecord,
} from './files.js'
import { createQwen } from './qwen.js'

/** The tool budgets the platform gives each call; sync image and async video differ. */
export const IMAGE_TIMEOUT_MS = 420_000
export const VIDEO_TIMEOUT_MS = 480_000
const IMAGE_DOWNLOAD_BUDGET_MS = 60_000
const VIDEO_DOWNLOAD_BUDGET_MS = 120_000
const RECENT_WINDOW_MS = 24 * 60 * 60 * 1000
/** Time kept at the end of every tool budget for serializing the result before the platform's timeout. */
const TOOL_RESERVE_MS = 8_000
/** Below this remaining budget a video download is deferred to a later media_video_get instead of started. */
const MIN_DOWNLOAD_BUDGET_MS = 1_000

/* ------------------------------------------------------------------------------------------------
 * Shared tool helpers
 * ---------------------------------------------------------------------------------------------- */

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Turn a coded argument failure into the platform's ToolArgsError with the same text and code. */
function toToolArgsError(error) {
  if (error instanceof ToolArgsError) return error
  const code = codeOf(error)
  const message = error instanceof Error ? error.message : `${code}: ${String(error)}`
  if (error instanceof ArgsError || (isObject(error) && error.name === 'ArgsError')) {
    const wrapped = new ToolArgsError([message])
    wrapped.message = message
    wrapped.code = code
    wrapped.violations = [message]
    return wrapped
  }
  return error
}

function elapsedSeconds(now, startedAt) {
  return Math.round((now() - startedAt) / 100) / 10
}

function quote(text, max = 400) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (value.length <= max) return JSON.stringify(value)
  return `${JSON.stringify(value.slice(0, max))}… (${value.length} chars)`
}

function mbOf(bytes) {
  return (bytes / (1024 * 1024)).toFixed(2).replace(/\.00$/, '')
}

function modelLabel(model, family) {
  return family === null ? `${model} (family unknown)` : `${model} (${family.label})`
}

/** Refuse non-local sessions: these tools read local input files and write local output files. */
function assertLocalHost(ctx, exec) {
  const workingDirectory = ctx.workingDirectory
  if (workingDirectory === undefined || typeof workingDirectory.host !== 'function') return
  const host = workingDirectory.host(exec?.agent?.session)
  if (host) {
    const name = typeof host === 'string' ? host : typeof host.id === 'string' ? host.id : typeof host.name === 'string' ? host.name : 'a remote host'
    throw fail('UNSUPPORTED_HOST', `media tools read local inputs and write local files, but this session targets ${name}; run the call on the local host`)
  }
}

/** Read the configured API key at call time, never at registration time. */
async function resolveKey(ctx, apiKeyEnv) {
  const ref = typeof apiKeyEnv === 'string' ? apiKeyEnv.trim() : ''
  if (ref === '') throw argFail('CREDENTIAL_MISSING', 'no credential reference is configured for the media API key; open Coreness → Media, save the QwenCloud Token Plan key, then retry')
  const credentials = ctx.get?.('credentials') ?? ctx.credentials
  if (credentials === undefined || typeof credentials.resolve !== 'function') {
    throw argFail('CREDENTIAL_MISSING', 'the credential store is not available, so the media API key cannot be read; open Coreness → Media and save the QwenCloud Token Plan key, then retry')
  }
  let hit
  try {
    hit = await credentials.resolve(ref)
  } catch (error) {
    throw argFail('CREDENTIAL_MISSING', `the media API key "${ref}" could not be read (${codeOf(error)}); open Coreness → Media and save the QwenCloud Token Plan key, then retry`)
  }
  const key = typeof hit === 'string' ? hit : typeof hit?.value === 'string' ? hit.value : ''
  if (key.trim() === '') throw argFail('CREDENTIAL_MISSING', `no media API key is set for "${ref}"; open Coreness → Media and save the QwenCloud Token Plan key, then retry`)
  return key.trim()
}

/**
 * Read one local input file: resolve against the working directory, require a regular file, enforce the
 * family's byte limit before reading, and read with that limit. Failures are INPUT_UNREADABLE or
 * INPUT_TOO_LARGE before any request.
 */
async function loadInputFile(ctx, { cwd, path, signal, label, maxBytes }) {
  let target
  try {
    target = await ctx.fs.resolve(path, { cwd, signal })
  } catch (error) {
    throw argFail('INPUT_UNREADABLE', `${label} could not be resolved: ${scrub(error?.message ?? String(error))}`)
  }
  let info
  try {
    info = await ctx.fs.stat(target, signal)
  } catch (error) {
    throw argFail('INPUT_UNREADABLE', `${label} could not be read: ${scrub(error?.message ?? String(error))}`)
  }
  if (info === undefined) throw argFail('INPUT_UNREADABLE', `${label} was not found (relative paths resolve from the session working directory); check the path and try again`)
  if (info.type !== 'file') throw argFail('INPUT_UNREADABLE', `${label} is not a regular file`)
  const limitMb = Math.round(maxBytes / (1024 * 1024))
  if (typeof info.size === 'number' && info.size > maxBytes) {
    throw argFail('INPUT_TOO_LARGE', `${label} is ${mbOf(info.size)} MB; the limit is ${limitMb} MB; shrink the file and try again`)
  }
  let bytes
  try {
    bytes = await ctx.fs.readBytes(target, signal, maxBytes)
  } catch (error) {
    if (error?.code === 'FS_TOO_LARGE') throw argFail('INPUT_TOO_LARGE', `${label} is larger than the ${limitMb} MB limit; shrink the file and try again`)
    throw argFail('INPUT_UNREADABLE', `${label} could not be read: ${scrub(error?.message ?? String(error))}; check that the file exists and is readable`)
  }
  return { target, path: ctx.fs.processPath(target), bytes }
}

/** Read and validate image inputs; return body URLs and the safe sidecar summary. */
async function readImageInputs(ctx, { cwd, inputs, family, signal }) {
  const rule = imageInputRule(family.key)
  if (rule === undefined) throw argFail('MODEL_UNSUPPORTED', `the image family "${family.label}" has no input rule`)
  const bodyUrls = []
  const summary = []
  for (let index = 0; index < inputs.length; index++) {
    const entry = inputs[index]
    if (entry.kind === 'url') {
      bodyUrls.push(entry.value)
      summary.push({ source: 'url', url: entry.value })
      continue
    }
    const label = `images[${index}] "${entry.value}"`
    const file = await loadInputFile(ctx, { cwd, path: entry.value, signal, label, maxBytes: rule.maxBytes })
    const sniffed = validateImageInputBytes(file.bytes, family.key, label)
    bodyUrls.push(`data:${sniffed.mediaType};base64,${Buffer.from(file.bytes).toString('base64')}`)
    summary.push({ source: 'file', path: file.path, bytes: file.bytes.length })
  }
  return { bodyUrls, summary }
}

/** Read and validate video frame/reference inputs; return `{type, url}` items and the safe summary. */
async function readVideoInputs(ctx, { cwd, media, family, signal }) {
  // A text-to-video call carries no media at all; there is nothing to read or validate, and a
  // no-input family (happyhorse-t2v) deliberately has no input rule. Any media-carrying call still
  // requires its family's rule below.
  if (media.length === 0) return { items: [], summary: [] }
  const rule = videoInputRule(family.key)
  if (rule === undefined) throw argFail('MODEL_UNSUPPORTED', `the video family "${family.label}" has no input rule`)
  const items = []
  const summary = []
  for (const entry of media) {
    const role = entry.type
    if (entry.source.kind === 'url') {
      items.push({ type: role, url: entry.source.value })
      summary.push({ source: 'url', url: entry.source.value, role })
      continue
    }
    const label = `${role} "${entry.source.value}"`
    const file = await loadInputFile(ctx, { cwd, path: entry.source.value, signal, label, maxBytes: rule.maxBytes })
    const sniffed = validateVideoInputBytes(file.bytes, family.key, label, { ext: extensionOf(entry.source.value) })
    items.push({ type: role, url: `data:${sniffed.mediaType};base64,${Buffer.from(file.bytes).toString('base64')}` })
    summary.push({ source: 'file', path: file.path, bytes: file.bytes.length, role })
  }
  return { items, summary }
}

/* ------------------------------------------------------------------------------------------------
 * Text renderers
 * ---------------------------------------------------------------------------------------------- */

function costLine(model, kind, effective, cost) {
  let line
  if (cost.basis === 'measured') {
    const anchor = anchorOf(model)
    line = `Cost: measured ${cost.credits} credits for this configuration (measured anchor of ${anchor?.measuredAt ?? 'the catalog'}).`
  } else {
    line = 'Cost: not measured for this configuration.'
    const anchor = anchorOf(model)
    if (anchor !== null) {
      line += ` Measured anchor for ${model}: ${anchor.credits} credits for ${anchor.description} (measured at ${anchor.measuredAt}); this call's configuration differs from it or the model is unknown.`
    }
  }
  return `${line} Credits are spent from the QwenCloud Token Plan quota; the balance is in the QwenCloud console.`
}

function imageParamsText(effective) {
  const parts = [`n=${effective.n}`, `size=${effective.size ?? 'auto (omitted)'}`, `watermark=${effective.watermark}`, `input_images=${effective.images}`]
  if (effective.prompt_extend !== undefined) parts.push(`prompt_extend=${effective.prompt_extend}`)
  if (effective.prompt_extend_mode !== undefined) parts.push(`prompt_extend_mode=${effective.prompt_extend_mode}`)
  if (effective.enable_thinking !== undefined) parts.push(`enable_thinking=${effective.enable_thinking}`)
  if (effective.thinking_mode !== undefined) parts.push(`thinking_mode=${effective.thinking_mode}`)
  if (effective.seed !== undefined) parts.push(`seed=${effective.seed}`)
  if (effective.negative_prompt !== undefined) parts.push(`negative_prompt=${JSON.stringify(effective.negative_prompt)}`)
  return parts.join(', ')
}

function videoParamsText(effective) {
  const media = isObject(effective.media) ? effective.media : {}
  const parts = [
    `first_frame=${media.first_frame ?? 0}`,
    `last_frame=${media.last_frame ?? 0}`,
    `reference_images=${media.reference_images ?? 0}`,
    `prompt=${typeof effective.prompt === 'string' && effective.prompt.trim() !== '' ? 'provided' : 'omitted'}`,
    `duration=${effective.duration}`,
    `resolution=${effective.resolution}`,
  ]
  if (effective.ratio !== undefined) parts.push(`ratio=${effective.ratio}`)
  if (effective.audio !== undefined) parts.push(`audio=${effective.audio}`)
  if (effective.prompt_extend !== undefined) parts.push(`prompt_extend=${effective.prompt_extend}`)
  if (effective.seed !== undefined) parts.push(`seed=${effective.seed}`)
  parts.push(`watermark=${effective.watermark}`)
  return parts.join(', ')
}

function inputsText(inputs) {
  if (!Array.isArray(inputs) || inputs.length === 0) return 'Inputs: none (text-only request).'
  const parts = inputs.map((entry) => {
    if (entry.source === 'url') return `${entry.role ? `${entry.role}: ` : ''}URL ${entry.url}`
    return `${entry.role ? `${entry.role}: ` : ''}${entry.path} (${entry.bytes} bytes)`
  })
  return `Inputs: ${parts.join('; ')}.`
}

/* ------------------------------------------------------------------------------------------------
 * Output schemas (author DSL: property-map roots, object nodes carry additionalProperties, arrays
 * carry items, `required: true` sits on exactly those properties that are always present)
 * ---------------------------------------------------------------------------------------------- */

function attachmentSchema() {
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      attachmentId: { type: 'string', required: true },
      mediaType: { type: 'string', required: true },
      width: { type: 'integer', required: true },
      height: { type: 'integer', required: true },
      bytes: { type: 'integer', required: true },
      name: { type: 'string' },
    },
  }
}

function imageFileSchema() {
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      path: { type: 'string', required: true },
      sidecar: { type: 'string', required: true },
      bytes: { type: 'integer', required: true },
      media_type: { type: 'string', required: true },
      width: { type: 'integer' },
      height: { type: 'integer' },
      attachment: attachmentSchema(),
    },
  }
}

function videoFileSchema() {
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      path: { type: 'string', required: true },
      sidecar: { type: 'string', required: true },
      bytes: { type: 'integer', required: true },
      media_type: { type: 'string', required: true },
    },
  }
}

function costSchema() {
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      basis: { type: 'string', required: true },
      credits: { type: 'number' },
    },
  }
}

function imageOutputSchema() {
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      kind: { type: 'string', required: true },
      text: { type: 'string', required: true },
      model: { type: 'string', required: true },
      prompt: { type: 'string', required: true },
      params: { type: 'json', required: true },
      inputs: { type: 'json', required: true },
      files: { type: 'array', required: true, items: imageFileSchema() },
      cost: {
        type: 'object',
        additionalProperties: false,
        properties: {
          basis: { type: 'string', required: true },
          credits: { type: 'number' },
        },
        required: true,
      },
      usage: { type: 'json' },
      request_id: { type: 'string' },
      elapsed_seconds: { type: 'number', required: true },
    },
  }
}

function recentTaskSchema() {
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      task_id: { type: 'string', required: true },
      model: { type: 'string', required: true },
      status: { type: 'string', required: true },
      created_at: { type: 'string', required: true },
      prompt: { type: 'string' },
    },
  }
}

function videoOutputSchema() {
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      kind: { type: 'string', required: true },
      text: { type: 'string', required: true },
      status: { type: 'string' },
      model: { type: 'string' },
      prompt: { type: 'string' },
      task_id: { type: 'string' },
      output_dir: { type: 'string' },
      params: { type: 'json' },
      files: { type: 'array', items: videoFileSchema() },
      cost: costSchema(),
      usage: { type: 'json' },
      request_id: { type: 'string' },
      elapsed_seconds: { type: 'number' },
      tasks: { type: 'array', items: recentTaskSchema() },
      totals: { type: 'json' },
    },
  }
}

/* ------------------------------------------------------------------------------------------------
 * media_models
 * ---------------------------------------------------------------------------------------------- */

function buildMediaModelsTool(ctx, config) {
  return defineTool({
    name: 'media_models',
    description: 'List the image and video models active in Coreness → Media, with their families, accepted arguments and ranges, input limits, measured credit anchors, and the workflow for generating and presenting media. Call this before generating media when you do not know which models or arguments are available. No network request is made. Only the listed model ids can be called.',
    parameters: {},
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          text: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    isConcurrencySafe: () => true,
    async execute() {
      const settings = settingsOf(config)
      // Only an active kind (switch on AND a non-empty list) contributes models; the saved list of a
      // switched-off kind is kept for later but is not shown or callable.
      const imageActive = settings.imageEnabled === true && settings.imageModels.length > 0
      const videoActive = settings.videoEnabled === true && settings.videoModels.length > 0
      return {
        text: buildMediaModelsText({
          imageModels: imageActive ? [...new Set(settings.imageModels)] : [],
          videoModels: videoActive ? [...new Set(settings.videoModels)] : [],
        }),
      }
    },
  })
}

/* ------------------------------------------------------------------------------------------------
 * media_image_generate
 * ---------------------------------------------------------------------------------------------- */

function buildImageTool(ctx, config, qwen, now) {
  return defineTool({
    name: 'media_image_generate',
    description: 'Generate or edit images with the active image models (text-to-image with no images, or editing with local paths / http(s) URLs). Synchronous: the result carries saved file paths, sidecar paths, measured-or-not cost and image previews. Before calling: model is optional (defaults to the first active image model); prompt is required. Prompt, images and parameters are validated before any request. Workflow: inspect the returned previews, adjust the prompt/parameters and call again if they are not right, then present the final file paths. output_dir defaults to "media"; choose by purpose ("tmp/media" for drafts, a project folder for files that should be kept). On AMBIGUOUS_SUBMISSION the POST may have been charged: check the QwenCloud console before any retry; never resend blindly. On CONTENT_REJECTED change the prompt or input. On 429 quota errors do not retry.',
    parameters: {
      model: { type: 'string', description: 'One of the active image model ids (see media_models); omit to use the first active image model.' },
      prompt: { type: 'string', required: true, description: 'What to generate or how to edit the images; non-empty.' },
      images: {
        type: 'array',
        description: 'Optional input images for editing or reference: local paths (relative to the session working directory, ~ is not expanded) or http(s) URLs. 0 entries = text-to-image. Limits differ by family; see media_models.',
        items: { type: 'string' },
      },
      size: { type: 'string', description: 'Output size: "W*H" (e.g. "1280*720") or, for the wan-image family, "1K"/"2K" (and "4K" for wan2.7-image-pro text-to-image only); omit for automatic size.' },
      n: { type: 'integer', description: 'Number of images: 1–6 (qwen-image) or 1–4 (wan-image); default 1.' },
      seed: { type: 'integer', description: 'Optional seed 0–2147483647; leave unset for random.' },
      negative_prompt: { type: 'string', description: 'qwen-image only: what to avoid in the image.' },
      prompt_extend: { type: 'boolean', description: 'qwen-image only: rewrite/expand the prompt (default true).' },
      prompt_extend_mode: { type: 'string', description: 'qwen-image only: "direct" (default) or "agent" (text-to-image only).' },
      enable_thinking: { type: 'boolean', description: 'qwen-image only: enable thinking when prompt_extend is true (default true).' },
      thinking_mode: { type: 'boolean', description: 'wan-image only: enable thinking (default true).' },
      watermark: { type: 'boolean', description: 'Add an AI-generated watermark (default false; false is always sent explicitly).' },
      output_dir: { type: 'string', description: 'Directory for the saved image and sidecar, relative to the session working directory or absolute; default "media". Use "tmp/media" for drafts, a project folder for files to keep.' },
    },
    output: {
      schema: imageOutputSchema(),
      render: (_args, value) => [
        { type: 'text', text: value.text },
        ...(Array.isArray(value.files) ? value.files : [])
          .filter((file) => file.attachment !== undefined)
          .map((file) => ({ type: 'image', attachment: file.attachment })),
      ],
    },
    timeoutMs: IMAGE_TIMEOUT_MS,
    async execute(args, exec) {
      try {
        return await runImageTool({ ctx, config, qwen, now, args: args ?? {}, exec })
      } catch (error) {
        throw toToolArgsError(error)
      }
    },
  })
}

/**
 * Refuse a call whose kind is not active: its switch is off, or it has no selected model. Registration
 * already hides the tool in both cases; this guard keeps a direct call honest too.
 * @param {object} settings the live settings
 * @param {'image'|'video'} kind the kind the tool serves
 * @returns {void}
 */
function assertKindActive(settings, kind) {
  const image = kind === 'image'
  const label = image ? 'Image' : 'Video'
  const on = image ? settings.imageEnabled === true : settings.videoEnabled === true
  const models = image ? settings.imageModels : settings.videoModels
  if (!on) throw argFail('MODEL_NOT_ENABLED', `${kind} generation is off; open Coreness → Media, turn on ${label} generation and choose at least one ${kind} model, then retry`)
  if (models.length === 0) throw argFail('MODEL_NOT_ENABLED', `no ${kind} model is selected; open Coreness → Media, turn on ${label} generation and choose at least one ${kind} model, then retry`)
}

async function runImageTool({ ctx, config, qwen, now, args, exec }) {
  assertLocalHost(ctx, exec)
  const toolStarted = now()
  const deadline = toolStarted + IMAGE_TIMEOUT_MS - TOOL_RESERVE_MS
  const settings = settingsOf(config)
  assertKindActive(settings, 'image')
  const requested = typeof args.model === 'string' ? args.model.trim() : ''
  const model = requested !== '' ? requested : settings.imageModels[0]
  if (!settings.imageModels.includes(model)) {
    throw argFail('MODEL_NOT_ENABLED', `model "${model}" is not selected for images; selected image models: ${settings.imageModels.join(', ')}. Open Coreness → Media to change the selection`)
  }
  const family = familyOf(model)
  if (family === null) {
    throw argFail('MODEL_UNSUPPORTED', `model "${model}" is selected, but its id matches no media family this version knows; open Coreness → Media and choose a listed model, or update Coreness. Selected image models: ${settings.imageModels.join(', ')}`)
  }
  if (family.kind !== 'image') {
    throw argFail('MODEL_UNSUPPORTED', `model "${model}" is a ${family.kind} model; media_image_generate needs an image model. Selected image models: ${settings.imageModels.join(', ')}`)
  }
  const plan = validateImageArgs(model, args)
  const cwd = await ctx.workingDirectory.ensure(exec.agent, exec.signal)
  const read = await readImageInputs(ctx, { cwd, inputs: plan.inputs, family, signal: exec.signal })
  const key = await resolveKey(ctx, settings.apiKeyEnv)
  // Resolve the output directory before the paid POST: a directory that cannot even be resolved, or
  // that is an existing file, fails here with "nothing was sent" instead of after the images exist.
  let workspace
  try {
    workspace = await resolveOutput(ctx, { cwd, outputDir: plan.outputDir, signal: exec.signal })
    const info = await ctx.fs.stat(workspace.dirTarget, exec.signal)
    if (info !== undefined && info.type !== 'directory') {
      throw new Error(`output_dir ${JSON.stringify(workspace.outputDir)} is ${info.type === 'file' ? 'an existing file' : 'not a directory'}`)
    }
  } catch (error) {
    if (error?.code === 'ABORTED') throw error
    throw fail('WRITE_FAILED', `the output directory ${JSON.stringify(plan.outputDir ?? 'media')} could not be prepared (${scrub(error?.message ?? String(error), key)}); nothing was sent to QwenCloud and nothing was charged. Choose a writable output_dir inside the session workspace and retry`)
  }
  const body = buildImageBody({ model, prompt: plan.prompt, inputs: read.bodyUrls, effective: plan.effective })
  const createdAt = new Date().toISOString()
  const cost = costBasisOf(model, 'image', plan.effective)

  const response = await qwen.generateImage(key, body, { signal: exec.signal })

  // Download each returned image within its own 60 s slice of the remaining tool budget.
  const downloads = []
  const failures = []
  for (const url of response.images) {
    const remaining = deadline - now()
    if (remaining <= 1000) {
      failures.push(new Error('the tool time budget was exhausted before this image could be downloaded'))
      continue
    }
    try {
      const download = await qwen.download(url, { signal: exec.signal, timeoutMs: Math.min(IMAGE_DOWNLOAD_BUDGET_MS, remaining) })
      downloads.push(download)
    } catch (error) {
      failures.push(error)
    }
  }

  const saved = []
  const saveFailures = []
  for (const download of downloads) {
    const bytes = download.bytes
    const info = sniffImage(bytes)
    const mediaType = info?.mediaType ?? 'image/png'
    const ext = info?.ext ?? '.png'
    const entry = { fileEntry: { path: '', sidecar: '', bytes: bytes.length, media_type: mediaType }, bytes }
    if (info?.width !== undefined) entry.fileEntry.width = info.width
    if (info?.height !== undefined) entry.fileEntry.height = info.height
    try {
      const savedFile = await writeMediaFile(ctx, { workspace, kind: 'image', model, ext, bytes, signal: exec.signal, date: new Date() })
      entry.fileEntry.path = savedFile.path
      saved.push(entry)
      const sidecar = sidecarOf({
        model,
        kind: 'image',
        prompt: plan.prompt,
        params: plan.effective,
        inputs: read.summary,
        requestId: response.requestId,
        usage: response.usage,
        cost,
        createdAt,
        files: [{
          path: savedFile.path,
          bytes: bytes.length,
          media_type: mediaType,
          ...(info?.width !== undefined ? { width: info.width } : {}),
          ...(info?.height !== undefined ? { height: info.height } : {}),
        }],
      })
      const sidecarSaved = await writeSidecarFile(ctx, { workspace, fileName: savedFile.fileName, sidecar, signal: exec.signal })
      entry.fileEntry.sidecar = sidecarSaved.path
    } catch (error) {
      if (error?.code === 'ABORTED') throw error
      saveFailures.push(error)
    }
  }

  // A write failure comes after the paid POST: the images exist at QwenCloud even when no local file
  // was written, so the error must name the request, the saved paths and the charge/resend advice.
  if (saveFailures.length > 0) {
    const savedPaths = saved.map((entry) => entry.fileEntry.path)
    const unsaved = Math.max(0, downloads.length - savedPaths.length)
    const first = saveFailures[0]
    const outcome = unsaved > 0
      ? `${unsaved} could not be saved${savedPaths.length > 0 ? `; ${savedPaths.length} already saved: ${savedPaths.join(', ')}` : '; no image file was written'}`
      : `all ${savedPaths.length} image file(s) were written (${savedPaths.join(', ')}), but a sidecar or follow-up write failed`
    const downloadNote = failures.length > 0 ? ` ${failures.length} image(s) could not be downloaded (${plainMessage(failures[0], key)}).` : ''
    throw fail('WRITE_FAILED', `${response.images.length} image(s) were generated (request_id ${response.requestId ?? 'unknown'}), but ${outcome}.${downloadNote} The call may have been charged — do not resend blindly; check the QwenCloud console before another attempt, and choose a writable output_dir inside the session workspace. ${plainMessage(first, key)}`)
  }

  if (failures.length > 0) {
    const savedPaths = saved.map((entry) => entry.fileEntry.path)
    const first = failures[0]
    throw fail('DOWNLOAD_FAILED', `${response.images.length} image(s) were generated (request_id ${response.requestId ?? 'unknown'}) but ${failures.length} could not be downloaded${savedPaths.length > 0 ? `; ${savedPaths.length} already saved: ${savedPaths.join(', ')}` : ''}. The call may have been charged; do not resend blindly — check the QwenCloud console before another attempt. ${scrub(first instanceof Error ? first.message : String(first), key)}`)
  }

  // Attach previews when the attachments service is available; a failure here never loses the files.
  const warnings = []
  const attachments = ctx.get?.('attachments')
  if (attachments === undefined || attachments === null || typeof attachments.saveImage !== 'function') {
    warnings.push('Preview images are not attached because the attachments service is unavailable in this session; the files are saved at the paths above.')
  } else {
    for (const entry of saved) {
      try {
        const ref = await attachments.saveImage({ data: entry.bytes, mediaType: entry.fileEntry.media_type, name: basename(entry.fileEntry.path) })
        const attachment = {
          attachmentId: ref.attachmentId,
          mediaType: ref.mediaType ?? entry.fileEntry.media_type,
          width: ref.width ?? entry.fileEntry.width ?? 0,
          height: ref.height ?? entry.fileEntry.height ?? 0,
          bytes: ref.bytes ?? entry.fileEntry.bytes,
        }
        if (typeof ref.name === 'string' && ref.name !== '') attachment.name = ref.name
        entry.fileEntry.attachment = attachment
      } catch (error) {
        warnings.push(`At least one image preview could not be attached (${scrub(error?.message ?? String(error), key)}); its file is saved at the path above.`)
      }
    }
  }

  const files = saved.map((entry) => entry.fileEntry)
  const previewsAttached = files.some((file) => file.attachment !== undefined)
  const lines = [
    `Image generation complete — model: ${modelLabel(model, family)}`,
    `Prompt: ${quote(plan.prompt)}`,
    `Effective parameters: ${imageParamsText(plan.effective)}`,
    inputsText(read.summary),
    `Saved ${files.length} image(s) (${response.images.length} returned):`,
  ]
  for (const file of files) {
    lines.push(`- ${file.path} — ${file.media_type}${file.width !== undefined ? `, ${file.width}x${file.height} px` : ''}, ${file.bytes} bytes; sidecar: ${file.sidecar}`)
  }
  if (response.requestId !== null) lines.push(`request_id: ${response.requestId}`)
  if (response.usage !== null) lines.push(`usage: ${JSON.stringify(response.usage)}`)
  lines.push(costLine(model, 'image', plan.effective, cost))
  for (const warning of warnings) lines.push(`Warning: ${warning}`)
  lines.push(previewsAttached
    ? 'Inspect the returned image preview(s) before describing the result; if they are not right, adjust the prompt or parameters and call media_image_generate again. Use present with the final file paths to show the files to the user.'
    : 'The previews are not attached: inspect the saved image files with your own tools before describing them; if they are not right, adjust the prompt or parameters and call media_image_generate again. Use present with the final file paths to show the files to the user.')

  const value = {
    kind: 'image',
    text: lines.join('\n'),
    model,
    prompt: plan.prompt,
    params: plan.effective,
    inputs: read.summary,
    files,
    cost,
    elapsed_seconds: elapsedSeconds(now, toolStarted),
  }
  if (response.requestId !== null) value.request_id = response.requestId
  if (response.usage !== null) value.usage = response.usage
  return value
}

/* ------------------------------------------------------------------------------------------------
 * Video shared helpers
 * ---------------------------------------------------------------------------------------------- */

async function updateRecordBestEffort(ctx, workspace, record, warnings, signal) {
  try {
    const saved = await writeTaskRecord(ctx, workspace, record, signal)
    return saved.path
  } catch (error) {
    warnings.push(`Warning: the task record could not be updated (${plainMessage(error)}); the task_id and any saved files remain valid.`)
    return null
  }
}

function pendingVideoText({ model, family, prompt, effective, taskId, outputDir, recordPath, status, waitedSeconds, cost, notes, budgetCut = false, budgetExhausted = false, recordFound = true }) {
  const lines = []
  const waitNote = waitedSeconds > 0 ? ` (up to ${waitedSeconds} s of waiting was allowed)` : ''
  if (budgetExhausted === true) lines.push(`Video task is ${status} — the time budget ended before the task status could be read${waitNote} — model: ${modelLabel(model, family)}`)
  else if (budgetCut === true) lines.push(`Video task is ${status} — the tool time budget ended before the wait finished${waitNote} — model: ${modelLabel(model, family)}`)
  else if (waitedSeconds === 0) lines.push(`Video task is ${status} — submitted without waiting (wait_seconds=0) — model: ${modelLabel(model, family)}`)
  else lines.push(`Video task is ${status} after waiting up to ${waitedSeconds} s — model: ${modelLabel(model, family)}`)
  if (isObject(effective) && Object.keys(effective).length > 0) lines.push(`Effective parameters: ${videoParamsText(effective)}`)
  else if (budgetExhausted === true) lines.push(recordFound === false
    ? 'Effective parameters: not recorded (no local task record was found and the task detail could not be read within the time budget); cost is not measured.'
    : 'Effective parameters: not recorded (no recorded parameters were available: the local task record had none and the task detail could not be read within the time budget); cost is not measured.')
  else lines.push(recordFound === false
    ? 'Effective parameters: not recorded (the task was found without a local task record); cost is not measured.'
    : 'Effective parameters: not recorded (the local task record has no recorded parameters); cost is not measured.')
  if (typeof prompt === 'string' && prompt.trim() !== '') lines.push(`Prompt: ${quote(prompt)}`)
  lines.push(`task_id: ${taskId}`)
  lines.push(`output_dir: ${outputDir}`)
  if (typeof recordPath === 'string' && recordPath !== '') lines.push(`Task record: ${recordPath}`)
  lines.push(costLine(model, 'video', isObject(effective) ? effective : {}, cost))
  for (const note of notes ?? []) lines.push(`Note: ${note}`)
  if (budgetExhausted === true) lines.push(`The task status could not be read before the time budget ended. Continue with media_video_get {"task_id":${JSON.stringify(taskId)},"output_dir":${JSON.stringify(outputDir)}} (wait_seconds up to 240) within 24 h; do not call media_video_generate again for this task, because it was already submitted exactly once.`)
  else lines.push(`The video is not finished yet. Continue with media_video_get {"task_id":${JSON.stringify(taskId)},"output_dir":${JSON.stringify(outputDir)}} (wait_seconds up to 240) within 24 h; do not call media_video_generate again for this task, because it was already submitted exactly once.`)
  return lines.join('\n')
}

function pendingVideoValue({ status, model, prompt, taskId, outputDir, params, cost, requestId, elapsed, text }) {
  const value = {
    kind: 'video',
    status,
    model,
    prompt,
    task_id: taskId,
    output_dir: outputDir,
    params,
    cost,
    elapsed_seconds: elapsed,
    text,
  }
  if (typeof requestId === 'string' && requestId !== '') value.request_id = requestId
  return value
}

async function completeVideo({ ctx, qwen, key, exec, workspace, model, family, prompt, params, inputs, taskId, detail, record, requestId, createdAt, startedAt, now, warnings, deadline }) {
  if (typeof detail.videoUrl !== 'string' || detail.videoUrl === '') {
    throw fail('UPSTREAM', `task ${taskId} reported SUCCEEDED but QwenCloud returned no video URL. The task is preserved — call media_video_get with this task_id within 24 h; do not resubmit`)
  }
  const cost = costBasisOf(model, 'video', isObject(params) ? params : {})
  const remaining = typeof deadline === 'number' && Number.isFinite(deadline) ? deadline - now() : Infinity
  if (remaining <= MIN_DOWNLOAD_BUDGET_MS) {
    // The task is done, but the tool budget is spent: return the task id and the resume advice as a
    // normal result instead of starting a download that would push the call into the platform timeout.
    if (record !== null) {
      await updateRecordBestEffort(ctx, workspace, { ...record, status: 'SUCCEEDED', usage: detail.usage ?? record.usage ?? null }, [], exec.signal)
    }
    const resume = `{"task_id":${JSON.stringify(taskId)},"output_dir":${JSON.stringify(workspace.outputDir)}}`
    const text = [
      `Video task ${taskId} SUCCEEDED — model: ${modelLabel(model, family)} — but the tool time budget ran out before the video could be downloaded and saved.`,
      `task_id: ${taskId}`,
      `output_dir: ${workspace.outputDir}`,
      `The video is preserved by QwenCloud for 24 h: call media_video_get ${resume} to download and save it; do not call media_video_generate again for this task.`,
    ].join('\n')
    const value = {
      kind: 'video',
      status: 'SUCCEEDED',
      text,
      model,
      prompt,
      task_id: taskId,
      output_dir: workspace.outputDir,
      params: isObject(params) ? params : {},
      cost,
      elapsed_seconds: elapsedSeconds(now, startedAt),
    }
    const rid = (typeof requestId === 'string' && requestId !== '' ? requestId : null) ?? detail.requestId ?? null
    if (rid !== null) value.request_id = rid
    return value
  }
  let download
  try {
    download = await qwen.download(detail.videoUrl, { signal: exec.signal, timeoutMs: Math.min(VIDEO_DOWNLOAD_BUDGET_MS, remaining) })
  } catch (error) {
    if (record !== null) {
      const updated = { ...record, status: 'SUCCEEDED', usage: detail.usage ?? record.usage ?? null }
      await updateRecordBestEffort(ctx, workspace, updated, [], exec.signal)
    }
    if (error?.code === 'ABORTED') throw error
    throw fail('DOWNLOAD_FAILED', `task ${taskId} succeeded but its video could not be downloaded: ${plainMessage(error)}. task_id ${taskId} is preserved — call media_video_get with this task_id and output_dir ${JSON.stringify(workspace.outputDir)} within 24 h to retry the download; do not resubmit the video`)
  }
  let saved
  try {
    saved = await writeMediaFile(ctx, { workspace, kind: 'video', model, ext: '.mp4', bytes: download.bytes, signal: exec.signal, date: new Date() })
  } catch (error) {
    throw fail('WRITE_FAILED', `task ${taskId} succeeded but the video file could not be saved: ${plainMessage(error)}. task_id ${taskId} is preserved — fix output_dir and call media_video_get with this task_id within 24 h`)
  }
  const mediaType = 'video/mp4'
  const fileEntry = { path: saved.path, sidecar: '', bytes: download.bytes.length, media_type: mediaType }
  const createdAtValue = typeof createdAt === 'string' && createdAt !== '' ? createdAt : new Date().toISOString()
  const sidecar = sidecarOf({
    model,
    kind: 'video',
    prompt,
    params: isObject(params) ? params : {},
    inputs,
    requestId: typeof requestId === 'string' ? requestId : detail.requestId,
    taskId,
    usage: detail.usage,
    cost,
    createdAt: createdAtValue,
    files: [{ path: saved.path, bytes: download.bytes.length, media_type: mediaType }],
  })
  let sidecarSaved
  try {
    sidecarSaved = await writeSidecarFile(ctx, { workspace, fileName: saved.fileName, sidecar, signal: exec.signal })
  } catch (error) {
    throw fail('WRITE_FAILED', `task ${taskId} succeeded and the video is saved at ${saved.path}, but its sidecar could not be written: ${plainMessage(error)}. task_id ${taskId} is preserved — call media_video_get with this task_id within 24 h to retry saving the sidecar; do not resubmit the video`)
  }
  fileEntry.sidecar = sidecarSaved.path

  // A task can be downloaded again by a later media_video_get; the record keeps every saved copy
  // (deduplicated by path) instead of forgetting the earlier files.
  const previousFiles = Array.isArray(record?.files)
    ? record.files.filter((entry) => entry !== null && typeof entry === 'object' && typeof entry.path === 'string')
    : []
  const nextFiles = [...previousFiles.filter((entry) => entry.path !== fileEntry.path), fileEntry]
  const nextRecord = {
    task_id: taskId,
    model,
    kind: 'video',
    prompt: typeof prompt === 'string' ? prompt : '',
    params: isObject(params) ? params : {},
    inputs: Array.isArray(inputs) ? inputs : [],
    output_dir: workspace.outputDir,
    request_id: typeof requestId === 'string' && requestId !== '' ? requestId : (record?.request_id ?? detail.requestId ?? null),
    created_at: createdAtValue,
    status: 'SUCCEEDED',
    files: nextFiles,
    cost,
    usage: detail.usage ?? null,
  }
  await updateRecordBestEffort(ctx, workspace, nextRecord, warnings, exec.signal)

  const lines = [`Video task ${taskId} SUCCEEDED — model: ${modelLabel(model, family)}`]
  if (isObject(params) && Object.keys(params).length > 0) lines.push(`Effective parameters: ${videoParamsText(params)}`)
  else lines.push('Effective parameters: not recorded — no local task record params were available; cost is not measured.')
  if (typeof prompt === 'string' && prompt.trim() !== '') lines.push(`Prompt: ${quote(prompt)}`)
  lines.push(`output_dir: ${workspace.outputDir}`)
  lines.push(`Saved video: ${fileEntry.path} — ${mediaType}, ${fileEntry.bytes} bytes; sidecar: ${fileEntry.sidecar}`)
  if (typeof requestId === 'string' && requestId !== '') lines.push(`request_id: ${requestId}`)
  if (detail.usage !== null) lines.push(`usage: ${JSON.stringify(detail.usage)}`)
  lines.push(costLine(model, 'video', isObject(params) ? params : {}, cost))
  for (const warning of warnings) lines.push(`Warning: ${warning}`)
  lines.push('Use present with the final video file path to show it to the user. No frames, contact sheet or video preview are produced by this tool: if motion or audio must be reviewed, extract frames with your own tools and say what could not be checked.')

  const value = {
    kind: 'video',
    text: lines.join('\n'),
    status: 'SUCCEEDED',
    model,
    prompt: typeof prompt === 'string' ? prompt : '',
    task_id: taskId,
    output_dir: workspace.outputDir,
    params: isObject(params) ? params : {},
    files: [fileEntry],
    cost,
    elapsed_seconds: elapsedSeconds(now, startedAt),
  }
  if (detail.usage !== null) value.usage = detail.usage
  if (typeof requestId === 'string' && requestId !== '') value.request_id = requestId
  return value
}

/* ------------------------------------------------------------------------------------------------
 * media_video_generate
 * ---------------------------------------------------------------------------------------------- */

function buildVideoGenerateTool(ctx, config, qwen, now) {
  return defineTool({
    name: 'media_video_generate',
    description: 'Submit one asynchronous video generation task with an active video model (text-to-video, first/last frame, or reference images depending on the family), wait up to wait_seconds for it (0–240, default 240) and, when it finishes, download and save the MP4 plus a sidecar. model is optional (defaults to the first active video model). Returns immediately with task_id/output_dir while PENDING or RUNNING: continue with media_video_get {"task_id":...} within 24 h and never resubmit. wait_seconds=0 submits and returns at once. On AMBIGUOUS_SUBMISSION the submit POST is never repeated: the tool searches the task list for the model/prompt inside the submit-time window and adopts exactly one candidate, otherwise it reports the candidate ids; use media_video_get without task_id to inspect recent tasks. Errors keep the task_id. No frames or contact sheet are produced; present the final video file path. output_dir defaults to "media" ("tmp/media" for drafts).',
    parameters: {
      model: { type: 'string', description: 'One of the active video model ids (see media_models); omit to use the first active video model.' },
      prompt: {
        type: 'string',
        description: 'The video description. Required for text-to-video and reference-to-video; optional when a frame or reference image is given, subject to each family\'s rules (happyhorse-r2v must refer to references as [Image N]).',
      },
      first_frame: { type: 'string', description: 'Local image path or http(s) URL used as the first frame (happywan, wan-video: at most 1; happyhorse-i2v: exactly 1 required; not accepted by t2v/r2v).' },
      last_frame: { type: 'string', description: 'Local image path or http(s) URL used as the last frame (happywan, wan-video only; at most 1).' },
      reference_images: { type: 'array', description: 'Reference images: local paths or http(s) URLs. Limits: happywan ≤50, wan-video ≤10, happyhorse-r2v 1–9 (with [Image N] in the prompt); not accepted by t2v/i2v; cannot be combined with first/last frame.', items: { type: 'string' } },
      duration: { type: 'integer', description: 'Seconds: happywan 2–45, wan-video 2–30 (both also accept -1 for automatic); happyhorse 3–15. Default 4.' },
      resolution: { type: 'string', description: '"480P", "720P" or "1080P"; default "720P".' },
      ratio: { type: 'string', description: 'Aspect ratio: "adaptive" or "21:9"/"16:9"/"4:3"/"1:1"/"3:4"/"9:16" for happywan and wan-video; "16:9"/"9:16"/"1:1"/"4:3"/"3:4"/"4:5"/"5:4"/"9:21"/"21:9" for happyhorse t2v/r2v; not accepted by i2v (follows the first frame). Default "16:9".' },
      audio: { type: 'boolean', description: 'Generate audio for happywan and wan-video (default true; always sent). HappyHorse is automatic and does not accept this argument.' },
      seed: { type: 'integer', description: 'Seed: -1 or 0–2147483647 for wan-video; 0–2147483647 for HappyHorse; not accepted by happywan.' },
      prompt_extend: { type: 'boolean', description: 'wan-video only: rewrite/expand the prompt (default true; always sent).' },
      watermark: { type: 'boolean', description: 'Add an AI-generated watermark (default false; false is always sent explicitly, including HappyHorse where the API default is true).' },
      wait_seconds: { type: 'integer', description: 'How long to wait for completion inside this call: 0–240, default 240. 0 submits and returns PENDING immediately. The call always polls at least once when wait_seconds > 0.' },
      output_dir: { type: 'string', description: 'Directory for the task record (<output_dir>/.tasks/<task_id>.json), the saved video and its sidecar, relative to the session working directory or absolute; default "media". Use "tmp/media" for drafts, a project folder for files to keep.' },
    },
    output: {
      schema: videoOutputSchema(),
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    timeoutMs: VIDEO_TIMEOUT_MS,
    async execute(args, exec) {
      try {
        return await runVideoGenerate({ ctx, config, qwen, now, args: args ?? {}, exec })
      } catch (error) {
        throw toToolArgsError(error)
      }
    },
  })
}

async function runVideoGenerate({ ctx, config, qwen, now, args, exec }) {
  assertLocalHost(ctx, exec)
  const toolStarted = now()
  const deadline = toolStarted + VIDEO_TIMEOUT_MS - TOOL_RESERVE_MS
  const settings = settingsOf(config)
  assertKindActive(settings, 'video')
  const requested = typeof args.model === 'string' ? args.model.trim() : ''
  const model = requested !== '' ? requested : settings.videoModels[0]
  if (!settings.videoModels.includes(model)) {
    throw argFail('MODEL_NOT_ENABLED', `model "${model}" is not selected for video; selected video models: ${settings.videoModels.join(', ')}. Open Coreness → Media to change the selection`)
  }
  const family = familyOf(model)
  if (family === null) {
    throw argFail('MODEL_UNSUPPORTED', `model "${model}" is selected, but its id matches no media family this version knows; open Coreness → Media and choose a listed model, or update Coreness. Selected video models: ${settings.videoModels.join(', ')}`)
  }
  if (family.kind !== 'video') {
    throw argFail('MODEL_UNSUPPORTED', `model "${model}" is an image model; media_video_generate needs a video model. Selected video models: ${settings.videoModels.join(', ')}`)
  }
  const plan = validateVideoArgs(model, args)
  const cwd = await ctx.workingDirectory.ensure(exec.agent, exec.signal)
  const read = await readVideoInputs(ctx, { cwd, media: plan.media, family, signal: exec.signal })
  const key = await resolveKey(ctx, settings.apiKeyEnv)
  const body = buildVideoBody({ model, prompt: plan.prompt, inputs: read.items, effective: plan.effective })
  const workspace = await resolveOutput(ctx, { cwd, outputDir: plan.outputDir, signal: exec.signal })
  const submitStart = now()

  let submit
  try {
    submit = await qwen.submitVideo(key, body, { signal: exec.signal })
  } catch (error) {
    if (error?.code === 'AMBIGUOUS_SUBMISSION' && (!isObject(error) || error.taskId === undefined)) {
      let recovered
      try {
        recovered = await qwen.recoverLostVideoTask(key, { model, prompt: plan.prompt, submitStart, now: now(), signal: exec.signal, deadline })
      } catch (recoveryError) {
        if (recoveryError?.code === 'AMBIGUOUS_SUBMISSION') throw recoveryError
        throw fail('AMBIGUOUS_SUBMISSION', `the video submission response was lost, and the task-list recovery failed (${plainMessage(recoveryError)}). The task may exist and may have been charged. Do not resubmit; call media_video_get without task_id within 24 h to look for it`)
      }
      submit = { taskId: recovered.taskId, requestId: recovered.requestId ?? null, status: recovered.status ?? 'PENDING' }
    } else {
      throw error
    }
  }
  const taskId = submit.taskId
  const createdAt = new Date().toISOString()
  const cost = costBasisOf(model, 'video', plan.effective)
  const record = {
    task_id: taskId,
    model,
    kind: 'video',
    prompt: plan.prompt,
    params: plan.effective,
    inputs: read.summary,
    output_dir: workspace.outputDir,
    request_id: submit.requestId ?? null,
    created_at: createdAt,
    status: 'PENDING',
    files: [],
    cost,
  }
  let recordPath
  try {
    recordPath = (await writeTaskRecord(ctx, workspace, record, exec.signal)).path
  } catch (error) {
    throw fail('WRITE_FAILED', `task ${taskId} was submitted and may run and spend credits, but its task record could not be written: ${plainMessage(error)}. Do not resubmit; call media_video_get with task_id ${JSON.stringify(taskId)} and a writable output_dir`)
  }

  if (plan.waitSeconds === 0) {
    return pendingVideoValue({
      status: 'PENDING',
      model,
      prompt: plan.prompt,
      taskId,
      outputDir: workspace.outputDir,
      params: plan.effective,
      cost,
      requestId: submit.requestId,
      elapsed: elapsedSeconds(now, toolStarted),
      text: pendingVideoText({ model, family, prompt: plan.prompt, effective: plan.effective, taskId, outputDir: workspace.outputDir, recordPath, status: 'PENDING', waitedSeconds: 0, cost, notes: [] }),
    })
  }

  let poll
  try {
    poll = await qwen.pollVideoTask(key, taskId, { waitSeconds: plan.waitSeconds, signal: exec.signal, deadline })
  } catch (error) {
    if (error?.code === 'ABORTED') {
      const text = pendingVideoText({
        model, family, prompt: plan.prompt, effective: plan.effective, taskId, outputDir: workspace.outputDir, recordPath,
        status: 'PENDING', waitedSeconds: plan.waitSeconds, cost,
        notes: ['Waiting was interrupted before the task finished. The task was submitted and is preserved — call media_video_get with this task_id within 24 h.'],
      })
      return pendingVideoValue({ status: 'PENDING', model, prompt: plan.prompt, taskId, outputDir: workspace.outputDir, params: plan.effective, cost, requestId: submit.requestId, elapsed: elapsedSeconds(now, toolStarted), text })
    }
    if (error?.code === 'TASK_FAILED' || error?.code === 'TASK_CANCELED' || error?.code === 'TASK_EXPIRED') {
      const status = error.code === 'TASK_FAILED' ? 'FAILED' : error.code === 'TASK_CANCELED' ? 'CANCELED' : 'UNKNOWN'
      await updateRecordBestEffort(ctx, workspace, { ...record, status }, [], exec.signal)
    }
    throw error
  }

  const warnings = []
  if (poll.status === 'SUCCEEDED') {
    return completeVideo({
      ctx, qwen, key, exec, workspace, model, family,
      prompt: plan.prompt,
      params: plan.effective,
      inputs: read.summary,
      taskId,
      detail: poll.detail,
      record,
      requestId: submit.requestId ?? null,
      createdAt,
      startedAt: toolStarted,
      now,
      warnings,
      deadline,
    })
  }
  // PENDING / RUNNING after the wait: keep the record's status fresh and return the task id.
  if (record.status !== poll.status) await updateRecordBestEffort(ctx, workspace, { ...record, status: poll.status }, warnings, exec.signal)
  return pendingVideoValue({
    status: poll.status,
    model,
    prompt: plan.prompt,
    taskId,
    outputDir: workspace.outputDir,
    params: plan.effective,
    cost,
    requestId: submit.requestId,
    elapsed: elapsedSeconds(now, toolStarted),
    text: pendingVideoText({ model, family, prompt: plan.prompt, effective: plan.effective, taskId, outputDir: workspace.outputDir, recordPath, status: poll.status, waitedSeconds: plan.waitSeconds, cost, notes: warnings, budgetCut: poll.cutShort === true, budgetExhausted: poll.budgetExhausted === true }),
  })
}

/* ------------------------------------------------------------------------------------------------
 * media_video_get
 * ---------------------------------------------------------------------------------------------- */

function buildVideoGetTool(ctx, config, qwen, now) {
  return defineTool({
    name: 'media_video_get',
    description: 'Two uses. (1) With task_id: look up one task (never checks whether its model is still selected), poll it for up to wait_seconds (0–240, default 240; 0 reads the status once), and when SUCCEEDED download and save the MP4 plus a sidecar. The task record is read only from <output_dir>/.tasks/<task_id>.json when output_dir is passed, otherwise only from <cwd>/media/.tasks/<task_id>.json; a found record supplies the prompt, parameters and original output_dir (used for saving unless output_dir was passed). Without a record the prompt/model/usage come from the task detail and cost is "not measured". FAILED/CANCELED keep the task id and the API code/message; only UNKNOWN means TASK_EXPIRED. (2) Without task_id: list the recent video tasks of the active video models (last 24 h, newest first per model, up to 20 per model with the count of tasks read; a model the task-list walk did not reach is marked unread, not as zero tasks) — use this to find a task after AMBIGUOUS_SUBMISSION. It never submits or retries a task. Errors keep the task_id; a download failure can be retried with media_video_get within 24 h.',
    parameters: {
      task_id: { type: 'string', description: 'The task id from media_video_generate. Omit (or empty) to list the recent video tasks of the active video models.' },
      output_dir: { type: 'string', description: 'Directory that holds the task record and receives the video and sidecar. When passed, the record is looked up only there; when omitted, only <cwd>/media/.tasks is searched and a found record\'s original output_dir is used for saving.' },
      wait_seconds: { type: 'integer', description: 'With task_id: how long to poll: 0–240, default 240. 0 reads the status once. (The recent list ignores it.)' },
    },
    output: {
      schema: videoOutputSchema(),
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    timeoutMs: VIDEO_TIMEOUT_MS,
    async execute(args, exec) {
      try {
        return await runVideoGet({ ctx, config, qwen, now, args: args ?? {}, exec })
      } catch (error) {
        throw toToolArgsError(error)
      }
    },
  })
}

async function runVideoGet({ ctx, config, qwen, now, args, exec }) {
  assertLocalHost(ctx, exec)
  const toolStarted = now()
  const deadline = toolStarted + VIDEO_TIMEOUT_MS - TOOL_RESERVE_MS
  const plan = validateVideoGetArgs(args)
  const settings = settingsOf(config)
  // Both uses serve the video kind: with the switch off or no video model selected the tool must
  // refuse even if a caller still holds it; an explicit task_id only skips the model-selection check.
  assertKindActive(settings, 'video')
  const cwd = await ctx.workingDirectory.ensure(exec.agent, exec.signal)
  if (plan.taskId === null) return listRecentVideoTasks({ ctx, config, qwen, now, exec, settings, cwd, toolStarted, outputDir: plan.outputDir, deadline })

  const key = await resolveKey(ctx, settings.apiKeyEnv)

  // Record lookup has exactly two doors: the passed output_dir, or <cwd>/media.
  let record = null
  let workspace
  if (plan.outputDir !== undefined) {
    workspace = await resolveOutput(ctx, { cwd, outputDir: plan.outputDir, signal: exec.signal })
    const found = await readTaskRecord(ctx, workspace, plan.taskId, exec.signal)
    record = found?.record ?? null
  } else {
    const defaultWorkspace = await resolveOutput(ctx, { cwd, outputDir: DEFAULT_OUTPUT_DIR, signal: exec.signal })
    const found = await readTaskRecord(ctx, defaultWorkspace, plan.taskId, exec.signal)
    record = found?.record ?? null
    const recordDir = record !== null && typeof record.output_dir === 'string' && record.output_dir.trim() !== '' ? record.output_dir.trim() : DEFAULT_OUTPUT_DIR
    workspace = recordDir === DEFAULT_OUTPUT_DIR ? defaultWorkspace : await resolveOutput(ctx, { cwd, outputDir: recordDir, signal: exec.signal })
  }

  const startedAt = toolStarted
  let poll
  try {
    poll = await qwen.pollVideoTask(key, plan.taskId, { waitSeconds: plan.waitSeconds, signal: exec.signal, deadline })
  } catch (error) {
    if (record !== null && (error?.code === 'TASK_FAILED' || error?.code === 'TASK_CANCELED' || error?.code === 'TASK_EXPIRED')) {
      const status = error.code === 'TASK_FAILED' ? 'FAILED' : error.code === 'TASK_CANCELED' ? 'CANCELED' : 'UNKNOWN'
      await updateRecordBestEffort(ctx, workspace, { ...record, status }, [], exec.signal)
    }
    throw error
  }

  const detail = poll.detail
  const recordModel = typeof record?.model === 'string' && record.model !== '' ? record.model : null
  const detailModel = typeof detail.model === 'string' && detail.model !== '' ? detail.model : null
  const model = recordModel ?? detailModel ?? 'unknown'
  const family = familyOf(model)
  const params = isObject(record?.params) ? record.params : {}
  const cost = costBasisOf(model, 'video', params)
  const prompt = typeof record?.prompt === 'string' ? record.prompt : (detail.origPrompt ?? '')
  const inputs = Array.isArray(record?.inputs) ? record.inputs : []
  const createdAt = typeof record?.created_at === 'string' && record.created_at !== '' ? record.created_at : new Date().toISOString()
  const requestId = (typeof record?.request_id === 'string' && record.request_id !== '' ? record.request_id : null) ?? detail.requestId ?? null
  const outputDir = workspace.outputDir
  const warnings = []

  if (poll.status === 'SUCCEEDED') {
    return completeVideo({
      ctx, qwen, key, exec, workspace, model, family, prompt, params, inputs,
      taskId: plan.taskId, detail, record, requestId, createdAt, startedAt, now, warnings,
      deadline,
    })
  }

  // PENDING / RUNNING: make sure the record exists with the fresh status (best effort), then report.
  // A budget-exhausted synthetic PENDING read no status and carries no prompt/model/params, so it
  // neither creates a record nor overwrites the status of an existing one.
  let recordPath = null
  if (poll.budgetExhausted !== true) {
    if (record === null) {
      recordPath = await updateRecordBestEffort(ctx, workspace, {
        task_id: plan.taskId,
        model,
        kind: 'video',
        prompt,
        params: {},
        inputs: [],
        output_dir: outputDir,
        request_id: requestId,
        created_at: createdAt,
        status: poll.status,
        files: [],
        cost: { basis: 'not measured' },
      }, warnings, exec.signal)
    } else if (record.status !== poll.status) {
      recordPath = await updateRecordBestEffort(ctx, workspace, { ...record, status: poll.status }, warnings, exec.signal)
    }
  }

  return pendingVideoValue({
    status: poll.status,
    model,
    prompt,
    taskId: plan.taskId,
    outputDir,
    params,
    cost,
    requestId,
    elapsed: elapsedSeconds(now, startedAt),
    text: pendingVideoText({
      model,
      family,
      prompt,
      effective: params,
      taskId: plan.taskId,
      outputDir,
      recordPath,
      status: poll.status,
      waitedSeconds: plan.waitSeconds,
      cost,
      notes: warnings,
      budgetCut: poll.cutShort === true,
      budgetExhausted: poll.budgetExhausted === true,
      recordFound: record !== null,
    }),
  })
}

async function listRecentVideoTasks({ ctx, config, qwen, now, exec, settings, cwd, toolStarted, outputDir, deadline }) {
  // The recent list serves the video kind only: it refuses when the Video generation switch is off or
  // no video model is selected, while an explicit task_id stays independent of the selection.
  assertKindActive(settings, 'video')
  const models = [...new Set(settings.videoModels)]
  const key = await resolveKey(ctx, settings.apiKeyEnv)
  const since = now() - RECENT_WINDOW_MS
  let recent
  try {
    recent = await qwen.listRecentTasks(key, { models, since, signal: exec.signal, deadline })
  } catch (error) {
    if (error?.code === 'UPSTREAM' && !/task_id/.test(error.message ?? '')) {
      throw fail('UPSTREAM', `${plainMessage(error)} — the recent-task list could not be loaded; retry media_video_get without task_id shortly`)
    }
    throw error
  }
  const tasks = recent.tasks.map((entry) => {
    const task = {
      task_id: entry.taskId,
      model: entry.model ?? 'unknown',
      status: entry.status ?? 'UNKNOWN',
      created_at: new Date(typeof entry.gmtCreate === 'number' ? entry.gmtCreate : since).toISOString(),
    }
    if (typeof entry.origPrompt === 'string' && entry.origPrompt !== '') task.prompt = entry.origPrompt
    return task
  })
  const truncated = recent.truncated === true
  const lines = [truncated
    ? 'Recent video tasks from the last 24 h for the active video models (newest first per model, at most 20 newest per model are listed; the list walk was cut short, so per-model counts and prompts may be missing).'
    : 'Recent video tasks from the last 24 h for the active video models (newest first per model, at most 20 newest per model are listed; the full per-model count is shown).']
  if (models.length > 0 && truncated !== true && recent.groups.every((group) => group.total === 0)) lines.push('No tasks from the active video models were found in the last 24 hours.')
  for (const group of recent.groups) {
    if (group.unread === true) {
      lines.push(`Model ${group.model}: not read — the tool time budget (or the task-list page guard) ended the walk before this model's tasks could be listed.`)
      continue
    }
    if (group.total === 0) {
      lines.push(`Model ${group.model}: no tasks in the last 24 hours.`)
      continue
    }
    lines.push(`Model ${group.model}: showing ${group.shown} newest of ${group.total} task(s) found in the last 24 hours.`)
    for (const entry of recent.tasks.filter((item) => (item.model ?? group.model) === group.model)) {
      const promptText = typeof entry.origPrompt === 'string' && entry.origPrompt !== '' ? quote(entry.origPrompt, 180) : '(prompt unavailable)'
      lines.push(`- task_id: ${entry.taskId} | status: ${entry.status ?? 'UNKNOWN'} | created: ${new Date(typeof entry.gmtCreate === 'number' ? entry.gmtCreate : since).toISOString()} | model: ${entry.model ?? group.model} | prompt: ${promptText}`)
    }
  }
  if (truncated) lines.push('Warning: the task list was not read completely (page guard or tool time budget), so totals and prompts may be missing — retry media_video_get without task_id if you need the full list.')
  lines.push('This is a read-only listing: no task was submitted, retried or modified. Continue a task with media_video_get {"task_id":"<id>","output_dir":"<its output_dir>"}; omitting output_dir searches only the local task record in <cwd>/media/.tasks, and a task found only here (no record) is saved to the output_dir you pass (default "media").')

  return {
    kind: 'video_recent',
    text: lines.join('\n'),
    tasks,
    totals: recent.groups.map((group) => ({
      model: group.model,
      total: group.total,
      shown: group.shown,
      ...(group.unread === true ? { unread: true } : {}),
    })),
  }
}

/* ------------------------------------------------------------------------------------------------
 * The tool map
 * ---------------------------------------------------------------------------------------------- */

/**
 * Create the four tools bound to a context and a resolved config. `options.qwen` and `options.now`
 * are fixture seams; the plugin passes neither.
 * @param {object} ctx the cordis context
 * @param {object} config the plugin's resolved config (live fields)
 * @param {{qwen?: object, now?: () => number}} [options] injectable collaborators
 * @returns {Record<string, object>} the tools by name
 */
export function createTools(ctx, config, options = {}) {
  const qwen = options.qwen ?? createQwen()
  const now = options.now ?? (() => Date.now())
  return {
    media_models: buildMediaModelsTool(ctx, config),
    media_image_generate: buildImageTool(ctx, config, qwen, now),
    media_video_generate: buildVideoGenerateTool(ctx, config, qwen, now),
    media_video_get: buildVideoGetTool(ctx, config, qwen, now),
  }
}
