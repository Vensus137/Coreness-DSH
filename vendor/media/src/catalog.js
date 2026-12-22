/**
 * The media catalog and its pure rules: the eight known models, the family regular expressions that
 * classify a live id, argument validation and request-body building for images and video, the measured
 * cost anchors, and the text `media_models` returns.
 *
 * Capabilities belong to the family, not to the id: a live id that matches a known family is accepted
 * and follows that family's rules, while an id of no known family is never listed or called. Pure module:
 * no network, no filesystem, no platform import.
 *
 * @module @coreness/media/catalog
 */

import { argFail } from './errors.js'

/** The day the credit anchors were measured. */
export const MEASURED_AT = '2026-12-22'

/**
 * The measured credit anchors. The configuration each number belongs to is part of the anchor: a call
 * earns `cost.basis: 'measured'` only when its full effective parameter set matches that configuration.
 */
export const ANCHORS = Object.freeze({
  'qwen-image-3.0-pro': Object.freeze({
    kind: 'image',
    credits: 49.99,
    measuredAt: MEASURED_AT,
    description: 'text-to-image, 1280*720, n=1, prompt_extend=true, prompt_extend_mode=direct, enable_thinking=true, negative_prompt empty, watermark=false, no seed',
  }),
  'wan2.7-image': Object.freeze({
    kind: 'image',
    credits: 29.99,
    measuredAt: MEASURED_AT,
    description: 'text-to-image, 1280*720, n=1, thinking_mode=true, watermark=false, no seed',
  }),
  'wan2.7-image-pro': Object.freeze({
    kind: 'image',
    credits: 74.98,
    measuredAt: MEASURED_AT,
    description: 'text-to-image, 1280*720, n=1, thinking_mode=true, watermark=false, no seed',
  }),
  'wan3.0-video': Object.freeze({
    kind: 'video',
    credits: 691.05,
    measuredAt: MEASURED_AT,
    description: 'text-to-video, 4 s, 720P, 16:9, audio=true, prompt_extend=true, watermark=false, no seed',
  }),
  'happyhorse-1.1-t2v': Object.freeze({
    kind: 'video',
    credits: 719.84,
    measuredAt: MEASURED_AT,
    description: 'text-to-video, 4 s, 720P, 16:9, watermark=false, no seed (audio is automatic)',
  }),
  happywan: Object.freeze({
    kind: 'video',
    credits: 1538.13,
    measuredAt: MEASURED_AT,
    description: 'text-to-video, 4 s, 720P, 16:9, audio=true, watermark=false, no seed',
  }),
})

/**
 * The anchor of a model, or null when the model has no measured point.
 * @param {string} model the model id
 * @returns {{kind: string, credits: number, measuredAt: string, description: string}|null} the anchor
 */
export function anchorOf(model) {
  const anchor = ANCHORS[model]
  if (anchor === undefined) return null
  return { kind: anchor.kind, credits: anchor.credits, measuredAt: anchor.measuredAt, description: anchor.description }
}

/**
 * The eight known models, in the order of the catalog table (also the order of the page and the default
 * model pick: the first model of the active kind in its selected list wins).
 */
export const KNOWN_MODELS = Object.freeze([
  Object.freeze({ id: 'qwen-image-3.0-pro', kind: 'image', familyKey: 'qwen-image', family: 'qwen-image', title: 'Qwen Image 3.0 Pro', useFor: 'quality, text in images, editing with up to 3 images', credit: 49.99, measuredAt: MEASURED_AT }),
  Object.freeze({ id: 'wan2.7-image-pro', kind: 'image', familyKey: 'wan-image-pro', family: 'wan-image (pro)', title: 'Wan 2.7 Image Pro', useFor: 'maximum quality / 4K text-to-image, editing', credit: 74.98, measuredAt: MEASURED_AT }),
  Object.freeze({ id: 'wan2.7-image', kind: 'image', familyKey: 'wan-image', family: 'wan-image', title: 'Wan 2.7 Image', useFor: 'fast, inexpensive drafts, editing', credit: 29.99, measuredAt: MEASURED_AT }),
  Object.freeze({ id: 'wan3.0-video', kind: 'video', familyKey: 'wan-video', family: 'wan-video', title: 'Wan 3.0 Video', useFor: 'widest set of inputs (first/last frame, reference images), audio', credit: 691.05, measuredAt: MEASURED_AT }),
  Object.freeze({ id: 'happyhorse-1.1-t2v', kind: 'video', familyKey: 'happyhorse-t2v', family: 'happyhorse (t2v)', title: 'HappyHorse 1.1 T2V', useFor: 'video from a description; audio automatic', credit: 719.84, measuredAt: MEASURED_AT }),
  Object.freeze({ id: 'happyhorse-1.1-i2v', kind: 'video', familyKey: 'happyhorse-i2v', family: 'happyhorse (i2v)', title: 'HappyHorse 1.1 I2V', useFor: 'animate one image', credit: null, measuredAt: null }),
  Object.freeze({ id: 'happyhorse-1.1-r2v', kind: 'video', familyKey: 'happyhorse-r2v', family: 'happyhorse (r2v)', title: 'HappyHorse 1.1 R2V', useFor: 'video from 1–9 reference images plus a prompt', credit: null, measuredAt: null }),
  Object.freeze({ id: 'happywan', kind: 'video', familyKey: 'happywan', family: 'happywan', title: 'HappyWan', useFor: 'long, flexible clips (2–45 s), first/last frame and references', credit: 1538.13, measuredAt: MEASURED_AT }),
])

/**
 * The family rules: the id pattern is the whole classification; the rest describes argument acceptance
 * and input limits and feeds both validation and the `media_models` text.
 */
export const FAMILIES = Object.freeze([
  Object.freeze({
    key: 'qwen-image', kind: 'image', label: 'qwen-image', pattern: /^qwen-image-/,
    familyUseFor: 'Qwen image family: text-to-image and editing; the family rules below apply',
  }),
  Object.freeze({
    key: 'wan-image-pro', kind: 'image', label: 'wan-image (pro)', pattern: /^wan[^-]*-image-pro$/,
    familyUseFor: 'Wan image family, pro tier: text-to-image (including 4K) and editing; the wan-image rules below apply',
  }),
  Object.freeze({
    key: 'wan-image', kind: 'image', label: 'wan-image', pattern: /^wan[^-]*-image$/,
    familyUseFor: 'Wan image family: text-to-image and editing; the family rules below apply',
  }),
  Object.freeze({
    key: 'wan-video', kind: 'video', label: 'wan-video', pattern: /^wan[^-]*-video(?:-[a-z0-9]+)*$/,
    familyUseFor: 'Wan video family: text-to-video, first/last frame and reference images; the family rules below apply',
  }),
  Object.freeze({
    key: 'happyhorse-t2v', kind: 'video', label: 'happyhorse (t2v)', pattern: /^happyhorse-.+-t2v$/,
    familyUseFor: 'HappyHorse text-to-video family: video from a description, audio automatic; the family rules below apply',
  }),
  Object.freeze({
    key: 'happyhorse-i2v', kind: 'video', label: 'happyhorse (i2v)', pattern: /^happyhorse-.+-i2v$/,
    familyUseFor: 'HappyHorse image-to-video family: animate one first frame, audio automatic; the family rules below apply',
  }),
  Object.freeze({
    key: 'happyhorse-r2v', kind: 'video', label: 'happyhorse (r2v)', pattern: /^happyhorse-.+-r2v$/,
    familyUseFor: 'HappyHorse reference-to-video family: video from 1–9 reference images plus a prompt, audio automatic; the family rules below apply',
  }),
  Object.freeze({
    key: 'happywan', kind: 'video', label: 'happywan', pattern: /^happywan$/,
    familyUseFor: 'HappyWan family: long, flexible clips with first/last frame or reference images; the family rules below apply',
  }),
])

const FAMILY_BY_KEY = Object.freeze(Object.fromEntries(FAMILIES.map((family) => [family.key, family])))

/**
 * The family of a model id, or null when no family matches.
 * @param {string} id the model id
 * @returns {{key: string, kind: 'image'|'video', label: string, pattern: RegExp, familyUseFor: string}|null} the family
 */
export function familyOf(id) {
  if (typeof id !== 'string') return null
  for (const family of FAMILIES) {
    if (family.pattern.test(id)) return family
  }
  return null
}

/**
 * The merged model list the route and the page read: the eight known models in table order, then every
 * recognised live id not in the catalog, in live-list order. Unrecognised ids are ignored.
 * @param {Array<string|{id?: string}>} [liveIds] the ids the vendor's model list returned
 * @returns {Array<{id: string, kind: string, family: string, known: boolean, title: string, useFor: string, credit: number|null, measuredAt: string|null, live: boolean}>} the models
 */
export function listModels(liveIds = []) {
  const seen = new Set()
  for (const entry of Array.isArray(liveIds) ? liveIds : []) {
    const id = typeof entry === 'string' ? entry : typeof entry?.id === 'string' ? entry.id : ''
    if (id !== '') seen.add(id)
  }
  const knownIds = new Set(KNOWN_MODELS.map((model) => model.id))
  const models = KNOWN_MODELS.map((model) => ({
    id: model.id,
    kind: model.kind,
    family: model.family,
    known: true,
    title: model.title,
    useFor: model.useFor,
    credit: model.credit,
    measuredAt: model.measuredAt,
    live: seen.has(model.id),
  }))
  for (const id of seen) {
    if (knownIds.has(id)) continue
    const family = familyOf(id)
    if (family === null) continue
    models.push({
      id,
      kind: family.kind,
      family: family.label,
      known: false,
      title: id,
      useFor: family.familyUseFor,
      credit: null,
      measuredAt: null,
      live: true,
    })
  }
  return models
}

/* ------------------------------------------------------------------------------------------------
 * Argument names and acceptors
 * ---------------------------------------------------------------------------------------------- */

export const IMAGE_TOOL_ARGS = Object.freeze(['prompt', 'model', 'images', 'size', 'n', 'seed', 'negative_prompt', 'prompt_extend', 'prompt_extend_mode', 'enable_thinking', 'thinking_mode', 'watermark', 'output_dir'])
export const VIDEO_TOOL_ARGS = Object.freeze(['prompt', 'model', 'first_frame', 'last_frame', 'reference_images', 'duration', 'resolution', 'ratio', 'audio', 'seed', 'prompt_extend', 'watermark', 'wait_seconds', 'output_dir'])
export const VIDEO_GET_ARGS = Object.freeze(['task_id', 'output_dir', 'wait_seconds'])
export const IMAGE_MODEL_ARGS = Object.freeze(['images', 'size', 'n', 'seed', 'negative_prompt', 'prompt_extend', 'prompt_extend_mode', 'enable_thinking', 'thinking_mode', 'watermark'])

/** Argument names per family, including only what that family actually accepts. */
const IMAGE_FAMILY_ARGS = Object.freeze({
  'qwen-image': Object.freeze(['images', 'size', 'n', 'seed', 'negative_prompt', 'prompt_extend', 'prompt_extend_mode', 'enable_thinking', 'watermark']),
  'wan-image': Object.freeze(['images', 'size', 'n', 'seed', 'thinking_mode', 'watermark']),
  'wan-image-pro': Object.freeze(['images', 'size', 'n', 'seed', 'thinking_mode', 'watermark']),
})

const VIDEO_FAMILY_ARGS = Object.freeze({
  happywan: Object.freeze(['prompt', 'first_frame', 'last_frame', 'reference_images', 'duration', 'resolution', 'ratio', 'audio', 'watermark']),
  'wan-video': Object.freeze(['prompt', 'first_frame', 'last_frame', 'reference_images', 'duration', 'resolution', 'ratio', 'audio', 'seed', 'prompt_extend', 'watermark']),
  'happyhorse-t2v': Object.freeze(['prompt', 'duration', 'resolution', 'ratio', 'seed', 'watermark']),
  'happyhorse-i2v': Object.freeze(['prompt', 'first_frame', 'duration', 'resolution', 'seed', 'watermark']),
  'happyhorse-r2v': Object.freeze(['prompt', 'reference_images', 'duration', 'resolution', 'ratio', 'seed', 'watermark']),
})

/**
 * The known models that accept an argument: named in every unsupported-argument refusal.
 * @param {string} argument the argument name
 * @param {'image'|'video'} [kind] restrict to a kind
 * @returns {string[]} the model ids
 */
export function acceptorsOf(argument, kind) {
  const result = []
  for (const model of KNOWN_MODELS) {
    if (kind !== undefined && model.kind !== kind) continue
    const names = model.kind === 'image' ? IMAGE_FAMILY_ARGS[model.familyKey] : VIDEO_FAMILY_ARGS[model.familyKey]
    if (names !== undefined && names.includes(argument)) result.push(model.id)
  }
  return result
}

/* ------------------------------------------------------------------------------------------------
 * Image input sniffing and per-family input checks
 * ---------------------------------------------------------------------------------------------- */

const MEDIA_TYPES = Object.freeze({
  png: { mediaType: 'image/png', ext: '.png' },
  jpeg: { mediaType: 'image/jpeg', ext: '.jpg' },
  webp: { mediaType: 'image/webp', ext: '.webp' },
  gif: { mediaType: 'image/gif', ext: '.gif' },
  bmp: { mediaType: 'image/bmp', ext: '.bmp' },
  tiff: { mediaType: 'image/tiff', ext: '.tiff' },
  heic: { mediaType: 'image/heic', ext: '.heic' },
  heif: { mediaType: 'image/heif', ext: '.heif' },
})

const u16be = (b, o) => (b[o] << 8) | b[o + 1]
const u32be = (b, o) => ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3]
const u16le = (b, o) => b[o] | (b[o + 1] << 8)
const u32le = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) + b[o + 3] * 0x1000000
const ascii = (b, o, n) => {
  let out = ''
  for (let i = 0; i < n && o + i < b.length; i++) out += String.fromCharCode(b[o + i])
  return out
}

/**
 * Cheap image sniffing for the formats the tools accept: magic bytes, pixel dimensions when the header
 * is readable, and PNG/WebP alpha where the header carries it. Never decodes pixels and never throws.
 * @param {Uint8Array} bytes the file bytes
 * @returns {{format: string, mediaType: string, ext: string, width?: number, height?: number, hasAlpha?: boolean}|null} the sniffed facts, or null
 */
export function sniffImage(bytes) {
  if (!(bytes instanceof Uint8Array)) return null
  const b = bytes
  const of = (format, extra = {}) => ({ format, ...MEDIA_TYPES[format], ...extra })
  try {
    if (b.length >= 33 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47 && b[4] === 0x0D && b[5] === 0x0A && b[6] === 0x1A && b[7] === 0x0A) {
      const width = u32be(b, 16)
      const height = u32be(b, 20)
      const colorType = b[25]
      let hasAlpha = colorType === 4 || colorType === 6
      if (!hasAlpha) {
        const end = Math.min(b.length - 4, 8192)
        for (let i = 8; i <= end; i++) {
          if (b[i] === 0x74 && b[i + 1] === 0x52 && b[i + 2] === 0x4E && b[i + 3] === 0x53) {
            hasAlpha = true
            break
          }
        }
      }
      return of('png', { width, height, hasAlpha })
    }
    if (b.length >= 4 && b[0] === 0xFF && b[1] === 0xD8) {
      let i = 2
      while (i + 3 < b.length) {
        if (b[i] !== 0xFF) {
          i += 1
          continue
        }
        let marker = b[i + 1]
        while (marker === 0xFF && i + 2 < b.length) {
          i += 1
          marker = b[i + 1]
        }
        if (marker === 0xD8 || marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) {
          i += 2
          continue
        }
        if (marker === 0xD9 || marker === 0xDA) break
        const length = u16be(b, i + 2)
        if (length < 2) break
        const isSof = (marker >= 0xC0 && marker <= 0xC3) || (marker >= 0xC5 && marker <= 0xC7) || (marker >= 0xC9 && marker <= 0xCB) || (marker >= 0xCD && marker <= 0xCF)
        if (isSof && i + 9 <= b.length) {
          return of('jpeg', { width: u16be(b, i + 7), height: u16be(b, i + 5) })
        }
        i += 2 + length
      }
      return of('jpeg')
    }
    if (b.length >= 10 && ascii(b, 0, 6) === 'GIF87a' || b.length >= 10 && ascii(b, 0, 6) === 'GIF89a') {
      return of('gif', { width: u16le(b, 6), height: u16le(b, 8) })
    }
    if (b.length >= 26 && b[0] === 0x42 && b[1] === 0x4D) {
      const headerSize = u32le(b, 14)
      if (headerSize === 12) return of('bmp', { width: u16le(b, 18), height: u16le(b, 20) })
      const width = u32le(b, 18)
      const height = u32le(b, 22)
      const signedWidth = width > 0x7FFFFFFF ? width - 0x100000000 : width
      const signedHeight = height > 0x7FFFFFFF ? height - 0x100000000 : height
      return of('bmp', { width: Math.abs(signedWidth), height: Math.abs(signedHeight) })
    }
    if (b.length >= 30 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') {
      const chunk = ascii(b, 12, 4)
      if (chunk === 'VP8 ') {
        return of('webp', { width: u16le(b, 26) & 0x3FFF, height: u16le(b, 28) & 0x3FFF })
      }
      if (chunk === 'VP8L') {
        const bits = u32le(b, 21)
        return of('webp', { width: (bits & 0x3FFF) + 1, height: ((bits >>> 14) & 0x3FFF) + 1 })
      }
      if (chunk === 'VP8X') {
        const width = 1 + (b[24] | (b[25] << 8) | (b[26] << 16))
        const height = 1 + (b[27] | (b[28] << 8) | (b[29] << 16))
        return of('webp', { width, height, hasAlpha: (b[20] & 0x10) !== 0 })
      }
      return of('webp')
    }
    if (b.length >= 8 && ((b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2A && b[3] === 0x00) || (b[0] === 0x4D && b[1] === 0x4D && b[2] === 0x00 && b[3] === 0x2A))) {
      const little = b[0] === 0x49
      const r16 = (o) => (little ? u16le(b, o) : u16be(b, o))
      const r32 = (o) => (little ? u32le(b, o) : u32be(b, o))
      let dims = {}
      try {
        const ifd = r32(4)
        const count = r16(ifd)
        let width
        let height
        for (let index = 0; index < count; index++) {
          const entry = ifd + 2 + index * 12
          if (entry + 12 > b.length) break
          const tag = r16(entry)
          const type = r16(entry + 2)
          if (tag !== 256 && tag !== 257) continue
          const value = type === 3 ? r16(entry + 8) : type === 4 ? r32(entry + 8) : undefined
          if (tag === 256) width = value
          if (tag === 257) height = value
        }
        if (width !== undefined && height !== undefined) dims = { width, height }
      } catch {
        dims = {}
      }
      return of('tiff', dims)
    }
    if (b.length >= 12 && ascii(b, 4, 4) === 'ftyp') {
      const brand = ascii(b, 8, 4)
      if (brand === 'heic' || brand === 'heix' || brand === 'hevc' || brand === 'hevx') return of('heic')
      if (brand === 'mif1' || brand === 'msf1' || brand === 'heif') return of('heif')
    }
  } catch {
    /* A short or malformed header is not a format verdict; null lets the caller say so. */
    return null
  }
  return null
}

/** Image (edit input) limits per family. */
const IMAGE_INPUT = Object.freeze({
  'qwen-image': Object.freeze({ formats: Object.freeze(['jpeg', 'png', 'bmp', 'tiff', 'webp', 'gif']), maxBytes: 10 * 1024 * 1024, minSide: 1, maxSide: 8000, maxRatio: 10, noPngAlpha: false }),
  'wan-image': Object.freeze({ formats: Object.freeze(['jpeg', 'png', 'bmp', 'webp']), maxBytes: 20 * 1024 * 1024, minSide: 240, maxSide: 8000, maxRatio: 8, noPngAlpha: true }),
  'wan-image-pro': Object.freeze({ formats: Object.freeze(['jpeg', 'png', 'bmp', 'webp']), maxBytes: 20 * 1024 * 1024, minSide: 240, maxSide: 8000, maxRatio: 8, noPngAlpha: true }),
})

function mbOf(bytes) {
  return (bytes / (1024 * 1024)).toFixed(2).replace(/\.00$/, '')
}

function formatList(formats) {
  return formats.map((format) => (format === 'jpeg' ? 'JPEG/JPG' : format.toUpperCase())).join('/')
}

/**
 * The input rule of an image family (formats, byte limit, dimension bounds).
 * @param {string} familyKey the family key
 * @returns {object|undefined} the rule
 */
export function imageInputRule(familyKey) {
  return IMAGE_INPUT[familyKey]
}

/**
 * The input rule of a video family (formats, byte limit, dimension bounds).
 * @param {string} familyKey the family key
 * @returns {object|undefined} the rule
 */
export function videoInputRule(familyKey) {
  return VIDEO_INPUT[familyKey]
}

/**
 * Validate one local image input for an image-generation family.
 * @param {Uint8Array} bytes the file bytes
 * @param {string} familyKey the family key
 * @param {string} label a caller-built label (e.g. `images[0] (path)`)
 * @returns {{format: string, mediaType: string, ext: string, width?: number, height?: number, hasAlpha?: boolean}} the sniffed facts
 */
export function validateImageInputBytes(bytes, familyKey, label = 'input image') {
  const rule = IMAGE_INPUT[familyKey]
  if (rule === undefined) throw argFail('MODEL_UNSUPPORTED', `the model family "${familyKey}" has no image input rule`)
  const info = sniffImage(bytes)
  if (info === null) {
    throw argFail('INPUT_FORMAT', `${label} is not a recognised image; accepted formats: ${formatList(rule.formats)}`)
  }
  if (!rule.formats.includes(info.format)) {
    throw argFail('INPUT_FORMAT', `${label} is ${info.format.toUpperCase()}; accepted formats: ${formatList(rule.formats)}; convert the image or choose an accepted input`)
  }
  if (rule.noPngAlpha && info.format === 'png' && info.hasAlpha === true) {
    throw argFail('INPUT_FORMAT', `${label} is a PNG with an alpha channel; this family accepts opaque images only (save it without transparency as PNG, JPEG, WEBP or BMP)`)
  }
  if (bytes.length > rule.maxBytes) {
    throw argFail('INPUT_TOO_LARGE', `${label} is ${mbOf(bytes.length)} MB; the limit is ${Math.round(rule.maxBytes / (1024 * 1024))} MB; shrink the image and try again`)
  }
  if (info.width !== undefined && info.height !== undefined && info.width > 0 && info.height > 0) {
    const w = info.width
    const h = info.height
    if (w < rule.minSide || h < rule.minSide || w > rule.maxSide || h > rule.maxSide) {
      throw argFail('INPUT_FORMAT', `${label} is ${w}x${h}px; each side must be ${rule.minSide}–${rule.maxSide} px`)
    }
    if (Math.max(w, h) / Math.min(w, h) > rule.maxRatio + 1e-9) {
      throw argFail('INPUT_FORMAT', `${label} is ${w}x${h}px; the aspect ratio may be at most ${rule.maxRatio}:1`)
    }
  }
  return info
}

/** Video (frame/reference input) limits per family. */
const VIDEO_INPUT = Object.freeze({
  happywan: Object.freeze({ formats: Object.freeze(['jpeg', 'png', 'bmp', 'webp', 'heic', 'heif', 'tiff', 'gif']), maxBytes: 30 * 1024 * 1024, minSide: 240, maxSide: 8000, maxRatio: 8 }),
  'wan-video': Object.freeze({ formats: Object.freeze(['jpeg', 'png', 'bmp', 'webp']), maxBytes: 20 * 1024 * 1024, minSide: 240, maxSide: 8000, maxRatio: 8 }),
  'happyhorse-i2v': Object.freeze({ formats: Object.freeze(['jpeg', 'png', 'webp']), maxBytes: 20 * 1024 * 1024, minSide: 300, maxSide: null, maxRatio: 2.5 }),
  'happyhorse-r2v': Object.freeze({ formats: Object.freeze(['jpeg', 'png', 'webp']), maxBytes: 20 * 1024 * 1024, minShortSide: 400 }),
})

/**
 * Validate one local frame or reference input for a video family.
 * @param {Uint8Array} bytes the file bytes
 * @param {string} familyKey the family key
 * @param {string} label a caller-built label (e.g. `first_frame (path)`)
 * @param {{ext?: string}} [hint] the local file extension, used for HEIC/HEIF when the brand is unreadable
 * @returns {{format: string, mediaType: string, ext: string, width?: number, height?: number}} the sniffed facts
 */
export function validateVideoInputBytes(bytes, familyKey, label = 'video input', hint = {}) {
  const rule = VIDEO_INPUT[familyKey]
  if (rule === undefined) throw argFail('MODEL_UNSUPPORTED', `the model family "${familyKey}" has no video input rule`)
  let info = sniffImage(bytes)
  const ext = typeof hint.ext === 'string' ? hint.ext.toLowerCase() : ''
  if (info === null && familyKey === 'happywan' && (ext === '.heic' || ext === '.heif')) {
    info = { format: ext === '.heic' ? 'heic' : 'heif', ...MEDIA_TYPES[ext === '.heic' ? 'heic' : 'heif'] }
  }
  if (info === null) {
    throw argFail('INPUT_FORMAT', `${label} is not a recognised image; accepted formats: ${formatList(rule.formats)}`)
  }
  if (!rule.formats.includes(info.format)) {
    throw argFail('INPUT_FORMAT', `${label} is ${info.format.toUpperCase()}; accepted formats: ${formatList(rule.formats)}; convert the image or choose an accepted input`)
  }
  if (bytes.length > rule.maxBytes) {
    throw argFail('INPUT_TOO_LARGE', `${label} is ${mbOf(bytes.length)} MB; the limit is ${Math.round(rule.maxBytes / (1024 * 1024))} MB; shrink the image and try again`)
  }
  if (info.width !== undefined && info.height !== undefined && info.width > 0 && info.height > 0) {
    const w = info.width
    const h = info.height
    if (rule.minShortSide !== undefined) {
      if (Math.min(w, h) < rule.minShortSide) {
        throw argFail('INPUT_FORMAT', `${label} is ${w}x${h}px; the shortest side must be at least ${rule.minShortSide} px`)
      }
    } else {
      if (w < rule.minSide || h < rule.minSide || (rule.maxSide !== null && (w > rule.maxSide || h > rule.maxSide))) {
        const upper = rule.maxSide === null ? '' : `–${rule.maxSide}`
        throw argFail('INPUT_FORMAT', `${label} is ${w}x${h}px; each side must be ${rule.minSide}${upper} px`)
      }
      if (rule.maxRatio !== undefined && Math.max(w, h) / Math.min(w, h) > rule.maxRatio + 1e-9) {
        throw argFail('INPUT_FORMAT', `${label} is ${w}x${h}px; the aspect ratio may be at most ${rule.maxRatio}:1`)
      }
    }
  }
  return info
}

/* ------------------------------------------------------------------------------------------------
 * Image argument validation and body building
 * ---------------------------------------------------------------------------------------------- */

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function assertKnownArgs(args, allowed, tool) {
  if (!isObject(args)) throw argFail('INVALID_ARGS', 'arguments must be an object')
  for (const key of Object.keys(args)) {
    if (args[key] === undefined) continue
    if (!allowed.includes(key)) {
      throw argFail('UNSUPPORTED_ARGUMENT', `argument "${key}" is not an argument of ${tool}; accepted arguments: ${allowed.join(', ')}`)
    }
  }
}

function unsupportedArg(argument, model, family, kind) {
  const acceptors = acceptorsOf(argument, kind)
  const where = acceptors.length > 0
    ? `models in this catalog that accept it: ${acceptors.join(', ')}; remove the argument or switch to one of them`
    : 'no known model accepts it; remove the argument'
  throw argFail('UNSUPPORTED_ARGUMENT', `argument "${argument}" is not accepted by ${model} (${family.label}): ${where}`)
}

function inputSourceOf(value) {
  return /^https?:\/\//i.test(value) ? { kind: 'url', value } : { kind: 'file', value }
}

function requireStringList(value, name) {
  if (!Array.isArray(value)) throw argFail('INVALID_ARGS', `"${name}" must be an array of local paths or http(s) URLs`)
  for (const entry of value) {
    if (typeof entry !== 'string' || entry.trim() === '') throw argFail('INVALID_ARGS', `"${name}" entries must be non-empty strings (local paths or http(s) URLs)`)
  }
  return value
}

function booleanArg(value, name) {
  if (typeof value !== 'boolean') throw argFail('INVALID_ARGS', `"${name}" must be a boolean`)
  return value
}

function intArg(value, name) {
  if (!Number.isInteger(value)) throw argFail('INVALID_ARGS', `"${name}" must be an integer`)
  return value
}

function outputDirArg(value) {
  if (value === undefined) return 'media'
  if (typeof value !== 'string' || value.trim() === '') throw argFail('INVALID_ARGS', '"output_dir" must be a non-empty path (relative to the session working directory, or absolute); omit it for the default "media"')
  return value.trim()
}

function waitSecondsArg(value) {
  if (value === undefined) return 240
  intArg(value, 'wait_seconds')
  if (value < 0 || value > 240) throw argFail('INVALID_ARGS', '"wait_seconds" must be between 0 and 240')
  return value
}

function maxImagesOf(model, familyKey) {
  if (familyKey === 'qwen-image') return model === 'qwen-image-3.0-pro' ? 3 : 10
  return 9
}

function parseWH(size) {
  const match = /^(\d+)\*(\d+)$/.exec(size)
  if (match === null) return null
  const width = Number(match[1])
  const height = Number(match[2])
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) return null
  return { width, height }
}

function validateImageSize(size, familyKey, imageCount) {
  if (typeof size !== 'string' || size.trim() === '') throw argFail('INVALID_ARGS', '"size" must be a string such as "1280*720"')
  if (familyKey === 'qwen-image') {
    const wh = parseWH(size)
    if (wh === null) throw argFail('INVALID_ARGS', `size "${size}" is not valid for qwen-image: use "W*H" (for example "1280*720") or omit it for automatic size`)
    const { width, height } = wh
    if (width < 512 || width > 2048 || height < 512 || height > 2048 || width * height < 512 * 512) {
      throw argFail('INVALID_ARGS', `size "${size}" is outside the qwen-image range: each side 512–2048 px (total pixels 512²–2048²)`)
    }
    if (Math.max(width, height) / Math.min(width, height) > 8 + 1e-9) {
      throw argFail('INVALID_ARGS', `size "${size}" has an aspect ratio outside 1:8…8:1 accepted by qwen-image`)
    }
    return
  }
  const upperLabel = familyKey === 'wan-image-pro' ? '4K' : '1K/2K'
  if (size === '1K' || size === '2K') return
  if (size === '4K') {
    if (familyKey !== 'wan-image-pro') throw argFail('INVALID_ARGS', `size "4K" is accepted only by wan2.7-image-pro for text-to-image without input images; use "1K", "2K" or "W*H"`)
    if (imageCount > 0) throw argFail('INVALID_ARGS', 'size "4K" is accepted only for text-to-image (no input images) on wan2.7-image-pro; use "1K", "2K" or "W*H" when editing')
    return
  }
  const wh = parseWH(size)
  if (wh === null) throw argFail('INVALID_ARGS', `size "${size}" is not valid for ${familyKey === 'wan-image-pro' ? 'wan-image (pro)' : 'wan-image'}: use "1K", "2K"${familyKey === 'wan-image-pro' ? ', "4K" for text-to-image,' : ''} "W*H" (for example "1280*720"), or omit it for the default 2K`)
  const { width, height } = wh
  const maxTotal = familyKey === 'wan-image-pro' && imageCount === 0 ? 4096 * 4096 : 2048 * 2048
  const total = width * height
  if (total < 768 * 768 || total > maxTotal) {
    throw argFail('INVALID_ARGS', `size "${size}" is outside the ${upperLabel} range of ${familyKey === 'wan-image-pro' ? 'wan-image (pro)' : 'wan-image'}: total pixels must be 768²–${familyKey === 'wan-image-pro' && imageCount === 0 ? '4096² (text-to-image)' : '2048²'}`)
  }
  if (Math.max(width, height) / Math.min(width, height) > 8 + 1e-9) {
    throw argFail('INVALID_ARGS', `size "${size}" has an aspect ratio outside 1:8…8:1 accepted by the wan-image family`)
  }
}

/**
 * Validate an image-generation call for a resolved model and build its effective parameters.
 * Throws an `ArgsError` before any network request.
 * @param {string} model the resolved model id
 * @param {object} args the model's arguments (may carry `model` and `output_dir`)
 * @returns {{family: object, prompt: string, inputs: Array<{kind: 'url'|'file', value: string}>, effective: object, outputDir: string}} the plan
 */
export function validateImageArgs(model, args = {}) {
  const family = familyOf(model)
  if (family === null || family.kind !== 'image') throw argFail('MODEL_UNSUPPORTED', `model "${model}" is not an image model this catalog knows`)
  assertKnownArgs(args, IMAGE_TOOL_ARGS, 'media_image_generate')
  if (typeof args.prompt !== 'string' || args.prompt.trim() === '') throw argFail('INVALID_ARGS', '"prompt" is required and must be a non-empty string')
  const prompt = args.prompt
  const imagePromptLimit = IMAGE_PROMPT_LIMITS[family.key]
  if (imagePromptLimit !== undefined) validatePromptLength(prompt, model, imagePromptLimit)
  const inputValues = args.images === undefined ? [] : requireStringList(args.images, 'images')
  if (family.key === 'qwen-image' && args.images !== undefined && args.images.length === 0) inputValues.length = 0
  const maxImages = maxImagesOf(model, family.key)
  if (inputValues.length > maxImages) {
    throw argFail('INVALID_ARGS', `"images" has ${inputValues.length} entries; ${model} accepts at most ${maxImages} images (0 = text-to-image, 1–${maxImages} = editing)`)
  }
  const inputs = inputValues.map((value) => ({ ...inputSourceOf(value), value }))

  const forbidden = []
  if (args.negative_prompt !== undefined && family.key !== 'qwen-image') forbidden.push('negative_prompt')
  if (args.prompt_extend !== undefined && family.key !== 'qwen-image') forbidden.push('prompt_extend')
  if (args.prompt_extend_mode !== undefined && family.key !== 'qwen-image') forbidden.push('prompt_extend_mode')
  if (args.enable_thinking !== undefined && family.key !== 'qwen-image') forbidden.push('enable_thinking')
  if (args.thinking_mode !== undefined && family.key !== 'wan-image' && family.key !== 'wan-image-pro') forbidden.push('thinking_mode')
  if (forbidden.length > 0) unsupportedArg(forbidden[0], model, family, 'image')

  const n = args.n === undefined ? 1 : intArg(args.n, 'n')
  const maxN = family.key === 'qwen-image' ? 6 : 4
  if (n < 1 || n > maxN) throw argFail('INVALID_ARGS', `"n" is ${n}; ${model} accepts n between 1 and ${maxN}`)
  let seed
  if (args.seed !== undefined) {
    seed = intArg(args.seed, 'seed')
    if (seed < 0 || seed > 2147483647) throw argFail('INVALID_ARGS', `"seed" is ${seed}; the range is 0–2147483647`)
  }
  let watermark = false
  if (args.watermark !== undefined) watermark = booleanArg(args.watermark, 'watermark')
  if (args.size !== undefined) validateImageSize(args.size, family.key, inputValues.length)

  const effective = {
    images: inputValues.length,
    size: args.size === undefined ? null : args.size,
    n,
    watermark,
  }
  let negativePrompt
  if (family.key === 'qwen-image') {
    let promptExtend = true
    if (args.prompt_extend !== undefined) promptExtend = booleanArg(args.prompt_extend, 'prompt_extend')
    let promptExtendMode = 'direct'
    if (args.prompt_extend_mode !== undefined) {
      if (args.prompt_extend_mode !== 'direct' && args.prompt_extend_mode !== 'agent') throw argFail('INVALID_ARGS', '"prompt_extend_mode" must be "direct" or "agent"')
      promptExtendMode = args.prompt_extend_mode
    }
    if (promptExtendMode === 'agent' && inputValues.length > 0) throw argFail('INVALID_ARGS', 'prompt_extend_mode "agent" is accepted only for text-to-image without input images; with images use "direct" or omit the argument')
    let enableThinking = true
    if (args.enable_thinking !== undefined) enableThinking = booleanArg(args.enable_thinking, 'enable_thinking')
    if (args.negative_prompt !== undefined) {
      if (typeof args.negative_prompt !== 'string') throw argFail('INVALID_ARGS', '"negative_prompt" must be a string')
      negativePrompt = args.negative_prompt
      effective.negative_prompt = negativePrompt
    }
    effective.prompt_extend = promptExtend
    effective.prompt_extend_mode = promptExtendMode
    effective.enable_thinking = enableThinking
  } else {
    let thinkingMode = true
    if (args.thinking_mode !== undefined) thinkingMode = booleanArg(args.thinking_mode, 'thinking_mode')
    effective.thinking_mode = thinkingMode
  }
  if (seed !== undefined) effective.seed = seed
  return { family, prompt, inputs, effective, outputDir: outputDirArg(args.output_dir) }
}

/**
 * Build the sync image request body: images as `{image}` objects followed by one `{text}`, and the
 * parameters with the tool's defaults written explicitly (watermark false is always sent).
 * @param {{model: string, prompt: string, inputs: string[], effective: object}} request the resolved call
 * @returns {{model: string, input: {messages: Array<{role: string, content: object[]}>}, parameters: object}} the body
 */
export function buildImageBody({ model, prompt, inputs = [], effective }) {
  const family = familyOf(model)
  if (family === null || family.kind !== 'image') throw argFail('MODEL_UNSUPPORTED', `model "${model}" is not an image model this catalog knows`)
  const parameters = {}
  if (effective.size !== null && effective.size !== undefined) parameters.size = effective.size
  parameters.n = effective.n
  parameters.watermark = effective.watermark === true
  if (family.key === 'qwen-image') {
    parameters.prompt_extend = effective.prompt_extend !== false
    if (effective.prompt_extend_mode !== undefined && effective.prompt_extend_mode !== 'direct') parameters.prompt_extend_mode = effective.prompt_extend_mode
    parameters.enable_thinking = effective.enable_thinking !== false
    if (effective.negative_prompt !== undefined) parameters.negative_prompt = effective.negative_prompt
  } else {
    parameters.thinking_mode = effective.thinking_mode !== false
  }
  if (effective.seed !== undefined) parameters.seed = effective.seed
  return {
    model,
    input: {
      messages: [
        { role: 'user', content: [...inputs.map((image) => ({ image })), { text: prompt }] },
      ],
    },
    parameters,
  }
}

/* ------------------------------------------------------------------------------------------------
 * Video argument validation and body building
 * ---------------------------------------------------------------------------------------------- */

const HH_RATIOS = Object.freeze(['16:9', '9:16', '1:1', '4:3', '3:4', '4:5', '5:4', '9:21', '21:9'])
const WAN_RATIOS = Object.freeze(['adaptive', '21:9', '16:9', '4:3', '1:1', '3:4', '9:16'])
const RESOLUTIONS = Object.freeze(['480P', '720P', '1080P'])

const VIDEO_RULES = Object.freeze({
  happywan: Object.freeze({
    promptRequired: false,
    promptKind: 'plain',
    frames: true, lastFrame: true, refs: 50, refsMin: 1,
    duration: Object.freeze({ min: 2, max: 45, minusOne: true }),
    ratios: WAN_RATIOS,
    audio: true,
    seed: null,
    promptExtend: false,
    referenceTaskType: true,
  }),
  'wan-video': Object.freeze({
    promptRequired: false,
    promptKind: 'plain',
    frames: true, lastFrame: true, refs: 10, refsMin: 1,
    duration: Object.freeze({ min: 2, max: 30, minusOne: true }),
    ratios: WAN_RATIOS,
    audio: true,
    seed: Object.freeze({ min: 0, max: 2147483647, minusOne: true }),
    promptExtend: true,
    referenceTaskType: false,
  }),
  'happyhorse-t2v': Object.freeze({
    promptRequired: true,
    promptKind: 'happyhorse',
    frames: false, lastFrame: false, refs: 0, refsMin: 0,
    duration: Object.freeze({ min: 3, max: 15, minusOne: false }),
    ratios: HH_RATIOS,
    audio: false,
    seed: Object.freeze({ min: 0, max: 2147483647, minusOne: false }),
    promptExtend: false,
    referenceTaskType: false,
  }),
  'happyhorse-i2v': Object.freeze({
    promptRequired: false,
    promptKind: 'happyhorse',
    frames: true, lastFrame: false, refs: 0, refsMin: 0,
    requireFirstFrame: true,
    duration: Object.freeze({ min: 3, max: 15, minusOne: false }),
    ratios: null,
    audio: false,
    seed: Object.freeze({ min: 0, max: 2147483647, minusOne: false }),
    promptExtend: false,
    referenceTaskType: false,
  }),
  'happyhorse-r2v': Object.freeze({
    promptRequired: true,
    promptKind: 'happyhorse',
    frames: false, lastFrame: false, refs: 9, refsMin: 1,
    requireRefs: true,
    duration: Object.freeze({ min: 3, max: 15, minusOne: false }),
    ratios: HH_RATIOS,
    audio: false,
    seed: Object.freeze({ min: 0, max: 2147483647, minusOne: false }),
    promptExtend: false,
    referenceTaskType: false,
  }),
})

function cjkCount(text) {
  let count = 0
  for (const char of text) {
    const code = char.codePointAt(0)
    if ((code >= 0x3400 && code <= 0x4DBF) || (code >= 0x4E00 && code <= 0x9FFF) || (code >= 0xF900 && code <= 0xFAFF) || (code >= 0x20000 && code <= 0x2FA1F)) count += 1
  }
  return count
}

function validateHappyHorsePrompt(prompt, model) {
  if (typeof prompt !== 'string' || prompt.trim() === '') return
  const length = Array.from(prompt).length
  const chinese = cjkCount(prompt) > 0
  const limit = chinese ? 2500 : 5000
  if (length > limit) {
    throw argFail('INVALID_ARGS', `the prompt for ${model} is ${length} characters; HappyHorse accepts at most ${limit} ${chinese ? 'Chinese' : 'non-Chinese'} characters`)
  }
}

/** The prompt caps the vendor documents for the plain-prompt families, in Unicode code points. */
const IMAGE_PROMPT_LIMITS = Object.freeze({ 'wan-image': 5000, 'wan-image-pro': 5000 })
const VIDEO_PROMPT_LIMITS = Object.freeze({ happywan: 25_000, 'wan-video': 20_000 })

function validatePromptLength(prompt, model, limit) {
  if (typeof prompt !== 'string' || prompt.trim() === '') return
  const length = Array.from(prompt).length
  if (length > limit) {
    throw argFail('INVALID_ARGS', `the prompt for ${model} is ${length} characters; ${model} accepts at most ${limit} characters`)
  }
}

/**
 * Validate a video-generation call for a resolved model and build its effective parameters.
 * Throws an `ArgsError` before any network request.
 * @param {string} model the resolved model id
 * @param {object} args the model's arguments
 * @returns {{family: object, prompt: string, media: Array<{type: 'first_frame'|'last_frame'|'reference_image', source: {kind: 'url'|'file', value: string}}>, effective: object, waitSeconds: number, outputDir: string}} the plan
 */
export function validateVideoArgs(model, args = {}) {
  const family = familyOf(model)
  if (family === null || family.kind !== 'video') throw argFail('MODEL_UNSUPPORTED', `model "${model}" is not a video model this catalog knows`)
  const rule = VIDEO_RULES[family.key]
  assertKnownArgs(args, VIDEO_TOOL_ARGS, 'media_video_generate')

  // Unsupported arguments first: each names the models that do accept it.
  if (args.first_frame !== undefined && !rule.frames) unsupportedArg('first_frame', model, family, 'video')
  if (args.last_frame !== undefined && !rule.lastFrame) unsupportedArg('last_frame', model, family, 'video')
  if (args.reference_images !== undefined && rule.refs === 0) unsupportedArg('reference_images', model, family, 'video')
  if (args.ratio !== undefined && rule.ratios === null) unsupportedArg('ratio', model, family, 'video')
  if (args.audio !== undefined && !rule.audio) unsupportedArg('audio', model, family, 'video')
  if (args.seed !== undefined && rule.seed === null) unsupportedArg('seed', model, family, 'video')
  if (args.prompt_extend !== undefined && !rule.promptExtend) unsupportedArg('prompt_extend', model, family, 'video')

  let prompt = ''
  if (args.prompt !== undefined) {
    if (typeof args.prompt !== 'string') throw argFail('INVALID_ARGS', '"prompt" must be a string')
    prompt = args.prompt
  }
  const hasPrompt = typeof prompt === 'string' && prompt.trim() !== ''
  if (rule.promptKind === 'happyhorse') validateHappyHorsePrompt(prompt, model)
  else if (VIDEO_PROMPT_LIMITS[family.key] !== undefined) validatePromptLength(prompt, model, VIDEO_PROMPT_LIMITS[family.key])
  if (rule.promptRequired && !hasPrompt) {
    throw argFail('INVALID_ARGS', `"prompt" is required for ${model} (it has no media inputs${family.key === 'happyhorse-r2v' ? ' and must refer to the references as [Image N]' : ''})`)
  }

  let firstFrame
  if (args.first_frame !== undefined) {
    if (typeof args.first_frame !== 'string' || args.first_frame.trim() === '') throw argFail('INVALID_ARGS', '"first_frame" must be a non-empty string: a local image path or an http(s) URL')
    firstFrame = args.first_frame
  }
  let lastFrame
  if (args.last_frame !== undefined) {
    if (typeof args.last_frame !== 'string' || args.last_frame.trim() === '') throw argFail('INVALID_ARGS', '"last_frame" must be a non-empty string: a local image path or an http(s) URL')
    lastFrame = args.last_frame
  }
  const referenceValues = args.reference_images === undefined ? [] : requireStringList(args.reference_images, 'reference_images')
  if (rule.requireFirstFrame && firstFrame === undefined) {
    throw argFail('INVALID_ARGS', `${model} requires exactly one "first_frame" (a local image path or an http(s) URL)`)
  }
  const refs = referenceValues.length
  if (rule.refs > 0 && refs > rule.refs) throw argFail('INVALID_ARGS', `"reference_images" has ${refs} entries; ${model} accepts at most ${rule.refs}`)
  if (rule.requireRefs && refs < rule.refsMin) throw argFail('INVALID_ARGS', `${model} requires 1–${rule.refs} "reference_images"; add 1–${rule.refs} local paths or http(s) URLs`)
  if (rule.frames && (firstFrame !== undefined || lastFrame !== undefined) && refs > 0) {
    throw argFail('INVALID_ARGS', `first_frame/last_frame cannot be combined with reference_images on ${model}; send either frame inputs or reference images`)
  }
  if (rule.promptKind === 'happyhorse' && family.key === 'happyhorse-r2v') {
    const refsInPrompt = [...prompt.matchAll(/\[Image\s+(\d+)\]/g)].map((match) => Number(match[1]))
    if (refsInPrompt.length === 0 || refsInPrompt.some((n) => !Number.isInteger(n) || n < 1 || n > refs)) {
      throw argFail('INVALID_ARGS', `the prompt for ${model} must refer to the reference images as [Image N] (for example "[Image 1]") with 1 ≤ N ≤ ${refs || 1} (the number of reference_images given)`)
    }
  }
  const mediaCount = (firstFrame !== undefined ? 1 : 0) + (lastFrame !== undefined ? 1 : 0) + refs
  if (!hasPrompt && mediaCount === 0) {
    throw argFail('INVALID_ARGS', `"prompt" is optional for ${model} only when a frame or reference image is provided; give a prompt or at least one of first_frame, last_frame, reference_images`)
  }

  // duration
  let duration = 4
  if (args.duration !== undefined) duration = intArg(args.duration, 'duration')
  if (duration !== -1 || !rule.duration.minusOne) {
    if (duration < rule.duration.min || duration > rule.duration.max) {
      const alt = rule.duration.minusOne ? ' or -1 for automatic duration' : ''
      throw argFail('INVALID_ARGS', `"duration" is ${duration}; ${model} accepts ${rule.duration.min}–${rule.duration.max} seconds${alt}`)
    }
  }
  let resolution = '720P'
  if (args.resolution !== undefined) {
    if (typeof args.resolution !== 'string') throw argFail('INVALID_ARGS', '"resolution" must be one of "480P", "720P", "1080P"')
    resolution = args.resolution.toUpperCase()
  }
  if (!RESOLUTIONS.includes(resolution)) throw argFail('INVALID_ARGS', `"resolution" is "${String(args.resolution)}"; ${model} accepts "480P", "720P" or "1080P"`)
  let ratio
  if (rule.ratios !== null) {
    ratio = '16:9'
    if (args.ratio !== undefined) {
      if (typeof args.ratio !== 'string') throw argFail('INVALID_ARGS', `"ratio" must be one of ${rule.ratios.join(', ')}`)
      ratio = args.ratio
      if (!rule.ratios.includes(ratio)) throw argFail('INVALID_ARGS', `"ratio" is "${ratio}"; ${model} accepts ${rule.ratios.join(', ')}`)
    }
  }
  let audio
  if (rule.audio) {
    audio = true
    if (args.audio !== undefined) audio = booleanArg(args.audio, 'audio')
  }
  let seed
  if (args.seed !== undefined) {
    seed = intArg(args.seed, 'seed')
    const { min, max, minusOne } = rule.seed
    const ok = (seed >= min && seed <= max) || (minusOne && seed === -1)
    if (!ok) throw argFail('INVALID_ARGS', `"seed" is ${seed}; ${model} accepts ${minusOne ? '-1 or ' : ''}${min}–${max}`)
  }
  let promptExtend
  if (rule.promptExtend) {
    promptExtend = true
    if (args.prompt_extend !== undefined) promptExtend = booleanArg(args.prompt_extend, 'prompt_extend')
  }
  let watermark = false
  if (args.watermark !== undefined) watermark = booleanArg(args.watermark, 'watermark')

  const effective = {
    media: { first_frame: firstFrame !== undefined ? 1 : 0, last_frame: lastFrame !== undefined ? 1 : 0, reference_images: refs },
    prompt,
    duration,
    resolution,
    watermark,
  }
  if (ratio !== undefined) effective.ratio = ratio
  if (audio !== undefined) effective.audio = audio
  if (seed !== undefined) effective.seed = seed
  if (promptExtend !== undefined) effective.prompt_extend = promptExtend

  const media = []
  if (firstFrame !== undefined) media.push({ type: 'first_frame', source: inputSourceOf(firstFrame) })
  if (lastFrame !== undefined) media.push({ type: 'last_frame', source: inputSourceOf(lastFrame) })
  for (const value of referenceValues) media.push({ type: 'reference_image', source: inputSourceOf(value) })

  return { family, prompt, media, effective, waitSeconds: waitSecondsArg(args.wait_seconds), outputDir: outputDirArg(args.output_dir) }
}

/**
 * Build the asynchronous video request body: `input.prompt` when present, `input.media` as
 * `[{type, url}]`, and every tool default written explicitly (watermark false always, HappyWan's
 * reference_task_type, no ratio for i2v, no audio for HappyHorse).
 * @param {{model: string, prompt: string, inputs: Array<{type: string, url: string}>, effective: object}} request the resolved call
 * @returns {{model: string, input: {prompt?: string, media?: Array<{type: string, url: string}>}, parameters: object}} the body
 */
export function buildVideoBody({ model, prompt, inputs = [], effective }) {
  const family = familyOf(model)
  if (family === null || family.kind !== 'video') throw argFail('MODEL_UNSUPPORTED', `model "${model}" is not a video model this catalog knows`)
  const rule = VIDEO_RULES[family.key]
  const input = {}
  if (typeof prompt === 'string' && prompt.trim() !== '') input.prompt = prompt
  if (inputs.length > 0) input.media = inputs.map((entry) => ({ type: entry.type, url: entry.url }))
  const parameters = {}
  parameters.duration = effective.duration ?? 4
  parameters.resolution = effective.resolution ?? '720P'
  if (rule.ratios !== null) parameters.ratio = effective.ratio ?? '16:9'
  if (rule.audio) parameters.audio = effective.audio !== false
  if (rule.seed !== null && effective.seed !== undefined) parameters.seed = effective.seed
  if (rule.promptExtend) parameters.prompt_extend = effective.prompt_extend !== false
  parameters.watermark = effective.watermark === true
  if (rule.referenceTaskType) parameters.reference_task_type = inputs.some((entry) => entry.type === 'reference_image') || effective.media?.reference_images > 0 ? 'reference' : 'auto'
  return { model, input, parameters }
}

/**
 * Validate the arguments of `media_video_get`.
 * @param {object} args the arguments
 * @returns {{taskId: string|null, waitSeconds: number, outputDir: string|undefined}} the plan
 */
export function validateVideoGetArgs(args = {}) {
  assertKnownArgs(args, VIDEO_GET_ARGS, 'media_video_get')
  let taskId = null
  if (args.task_id !== undefined && args.task_id !== '') {
    if (typeof args.task_id !== 'string' || !/^[A-Za-z0-9_-]+$/.test(args.task_id)) {
      throw argFail('INVALID_ARGS', '"task_id" must be the task id returned by media_video_generate (letters, digits, dashes, underscores)')
    }
    taskId = args.task_id
  }
  let outputDir
  if (args.output_dir !== undefined) {
    if (typeof args.output_dir !== 'string' || args.output_dir.trim() === '') throw argFail('INVALID_ARGS', '"output_dir" must be a non-empty path; omit it to use the default "media"')
    outputDir = args.output_dir.trim()
  }
  return { taskId, waitSeconds: waitSecondsArg(args.wait_seconds), outputDir }
}

/* ------------------------------------------------------------------------------------------------
 * Cost basis
 * ---------------------------------------------------------------------------------------------- */

const QWEN_IMAGE_KEYS = Object.freeze(['images', 'size', 'n', 'watermark', 'prompt_extend', 'prompt_extend_mode', 'enable_thinking', 'seed', 'negative_prompt'])
const WAN_IMAGE_KEYS = Object.freeze(['images', 'size', 'n', 'watermark', 'thinking_mode', 'seed'])
const VIDEO_KEYS = Object.freeze({
  happywan: Object.freeze(['media', 'prompt', 'duration', 'resolution', 'ratio', 'audio', 'watermark']),
  'wan-video': Object.freeze(['media', 'prompt', 'duration', 'resolution', 'ratio', 'audio', 'prompt_extend', 'watermark', 'seed']),
  'happyhorse-t2v': Object.freeze(['media', 'prompt', 'duration', 'resolution', 'ratio', 'watermark', 'seed']),
})

const onlyKeys = (object, allowed) => isObject(object) && Object.keys(object).every((key) => allowed.includes(key))

function measuredImage(model, effective) {
  const family = familyOf(model)
  const isQwen = family?.key === 'qwen-image'
  if (!onlyKeys(effective, isQwen ? QWEN_IMAGE_KEYS : WAN_IMAGE_KEYS)) return false
  if (effective.images !== 0) return false
  if (effective.size !== '1280*720') return false
  if (effective.n !== 1) return false
  if (effective.watermark !== false) return false
  if (effective.seed !== undefined) return false
  if (isQwen) {
    if (!(effective.prompt_extend === undefined || effective.prompt_extend === true)) return false
    if (!(effective.enable_thinking === undefined || effective.enable_thinking === true)) return false
    if (!(effective.prompt_extend_mode === undefined || effective.prompt_extend_mode === 'direct')) return false
    if (!(effective.negative_prompt === undefined || effective.negative_prompt === '')) return false
  } else if (!(effective.thinking_mode === undefined || effective.thinking_mode === true)) {
    return false
  }
  return true
}

function measuredVideo(model, effective) {
  const family = familyOf(model)
  const allowed = family === null ? undefined : VIDEO_KEYS[family.key]
  if (allowed === undefined) return false
  if (!onlyKeys(effective, allowed)) return false
  if (!onlyKeys(effective.media, ['first_frame', 'last_frame', 'reference_images'])) return false
  if (effective.media.first_frame !== 0 || effective.media.last_frame !== 0 || effective.media.reference_images !== 0) return false
  if (typeof effective.prompt !== 'string' || effective.prompt.trim() === '') return false
  if (effective.duration !== 4 || effective.resolution !== '720P' || effective.ratio !== '16:9' || effective.watermark !== false) return false
  if (effective.seed !== undefined) return false
  if (family.key === 'wan-video' || family.key === 'happywan') {
    if (effective.audio !== true) return false
  }
  if (family.key === 'wan-video' && effective.prompt_extend !== true) return false
  return true
}

/**
 * The measured-or-not verdict for an effective parameter set. `measured` only when the model has an anchor
 * and the full effective set matches it; any deviation, missing required field or unknown parameter is
 * `not measured`.
 * @param {string} model the model id
 * @param {'image'|'video'} kind the call kind
 * @param {object} effective the effective parameters
 * @returns {{basis: 'measured', credits: number}|{basis: 'not measured'}} the cost basis
 */
export function costBasisOf(model, kind, effective) {
  const anchor = ANCHORS[model]
  if (anchor === undefined || anchor.kind !== kind) return { basis: 'not measured' }
  const matched = kind === 'image' ? measuredImage(model, effective) : measuredVideo(model, effective)
  return matched ? { basis: 'measured', credits: anchor.credits } : { basis: 'not measured' }
}

/* ------------------------------------------------------------------------------------------------
 * media_models text
 * ---------------------------------------------------------------------------------------------- */

const FAMILY_ARG_TEXT = Object.freeze({
  'qwen-image': 'prompt (required); images (array of local paths or http(s) URLs; 0 = text-to-image, 1–3 for qwen-image-3.0-pro, up to 10 for other qwen-image ids; JPEG/JPG/PNG/BMP/TIFF/WEBP/GIF, each ≤10 MB, sides 1–8000 px, aspect ratio ≤10:1); size ("W*H", each side 512–2048 px, aspect ratio ≤8:1, e.g. "1280*720"; omit = auto); n (1–6, default 1); seed (0–2147483647); negative_prompt (string, ≤500 chars, longer is truncated); prompt_extend (boolean, default true); prompt_extend_mode ("direct" default, or "agent" only for text-to-image without input images); enable_thinking (boolean, default true, applies when prompt_extend is true); watermark (boolean, default false, always sent); model (optional, default: first enabled image model); output_dir (default "media"). Not accepted: thinking_mode.',
  'wan-image': 'prompt (required, ≤5000 chars); images (array of local paths or http(s) URLs; 0 = text-to-image, up to 9; JPEG/JPG/PNG without alpha/BMP/WEBP, each ≤20 MB, sides 240–8000 px, aspect ratio ≤8:1); size ("1K" or "2K", or "W*H" with total pixels 768²–2048² and aspect ratio ≤8:1; omit = 2K); n (1–4, default 1); seed (0–2147483647); thinking_mode (boolean, default true, applies without input images); watermark (boolean, default false, always sent); model (optional, default: first enabled image model); output_dir (default "media"). Not accepted: negative_prompt, prompt_extend, prompt_extend_mode, enable_thinking.',
  'wan-image-pro': 'prompt (required, ≤5000 chars); images (array of local paths or http(s) URLs; 0 = text-to-image, up to 9; JPEG/JPG/PNG without alpha/BMP/WEBP, each ≤20 MB, sides 240–8000 px, aspect ratio ≤8:1); size ("1K", "2K", "4K" only for text-to-image without input images, or "W*H" with total pixels 768²–2048² and 768²–4096² for text-to-image, aspect ratio ≤8:1; omit = 2K); n (1–4, default 1); seed (0–2147483647); thinking_mode (boolean, default true, applies without input images); watermark (boolean, default false, always sent); model (optional, default: first enabled image model); output_dir (default "media"). Not accepted: negative_prompt, prompt_extend, prompt_extend_mode, enable_thinking.',
  happywan: 'prompt (optional, ≤25000 chars; at least one of prompt, first_frame, last_frame or reference_images is required); first_frame (local path or http(s) URL; at most 1); last_frame (at most 1); reference_images (array, at most 50; cannot be combined with first_frame/last_frame; when present, parameters.reference_task_type="reference" is sent, otherwise "auto"); duration (2–45 seconds, or -1 for automatic; default 4); resolution ("480P"|"720P"|"1080P", default "720P"); ratio ("adaptive"|"21:9"|"16:9"|"4:3"|"1:1"|"3:4"|"9:16", default "16:9"); audio (boolean, default true, always sent); watermark (boolean, default false, always sent); wait_seconds (0–240, default 240); model (optional, default: first enabled video model); output_dir (default "media"). Not accepted: seed, prompt_extend. Input images: JPEG/JPG/PNG/BMP/WEBP/HEIC/HEIF/TIFF/GIF, sides 240–8000 px, long:short ratio ≤8:1, each ≤30 MB.',
  'wan-video': 'prompt (optional, ≤20000 chars; at least one of prompt, first_frame, last_frame or reference_images is required); first_frame (local path or http(s) URL; at most 1); last_frame (at most 1); reference_images (array, at most 10; cannot be combined with first_frame/last_frame); duration (2–30 seconds, or -1 for automatic; default 4); resolution ("480P"|"720P"|"1080P", default "720P"); ratio ("adaptive"|"21:9"|"16:9"|"4:3"|"1:1"|"3:4"|"9:16", default "16:9"); audio (boolean, default true, always sent); seed (-1 or 0–2147483647); prompt_extend (boolean, default true, always sent); watermark (boolean, default false, always sent); wait_seconds (0–240, default 240); model (optional, default: first enabled video model); output_dir (default "media"). Input images: JPEG/JPG/PNG/BMP/WEBP, sides 240–8000 px, ratio ≤8:1, each ≤20 MB.',
  'happyhorse-t2v': 'prompt (required; ≤5000 non-Chinese or ≤2500 Chinese characters); no media inputs; duration (3–15 seconds, default 4); resolution ("480P"|"720P"|"1080P", default "720P"); ratio ("16:9"|"9:16"|"1:1"|"4:3"|"3:4"|"4:5"|"5:4"|"9:21"|"21:9", default "16:9"); seed (0–2147483647); watermark (boolean, default false; sent explicitly as false because the API default is true); wait_seconds (0–240, default 240); model (optional, default: first enabled video model); output_dir (default "media"). Not accepted: first_frame, last_frame, reference_images, audio (automatic), prompt_extend.',
  'happyhorse-i2v': 'prompt (optional; ≤5000 non-Chinese or ≤2500 Chinese characters); first_frame (required, exactly one local image path or http(s) URL; JPEG/JPG/PNG/WEBP, both sides ≥300 px, aspect ratio 1:2.5…2.5:1, ≤20 MB); duration (3–15 seconds, default 4); resolution ("480P"|"720P"|"1080P", default "720P"); seed (0–2147483647); watermark (boolean, default false; sent explicitly as false because the API default is true); wait_seconds (0–240, default 240); model (optional, default: first enabled video model); output_dir (default "media"). Not accepted: ratio (it follows the first frame), last_frame, reference_images, audio (automatic), prompt_extend.',
  'happyhorse-r2v': 'prompt (required; ≤5000 non-Chinese or ≤2500 Chinese characters; must reference the images as [Image N], N ≤ the number of reference_images); reference_images (array, 1–9 local paths or http(s) URLs; JPEG/JPG/PNG/WEBP, shortest side ≥400 px, each ≤20 MB); duration (3–15 seconds, default 4); resolution ("480P"|"720P"|"1080P", default "720P"); ratio ("16:9"|"9:16"|"1:1"|"4:3"|"3:4"|"4:5"|"5:4"|"9:21"|"21:9", default "16:9"); seed (0–2147483647); watermark (boolean, default false; sent explicitly as false because the API default is true); wait_seconds (0–240, default 240); model (optional, default: first enabled video model); output_dir (default "media"). Not accepted: first_frame, last_frame, audio (automatic), prompt_extend.',
})

function costDescriptionFor(modelId, known) {
  const anchor = anchorOf(modelId)
  if (anchor !== null) {
    return `credits: ${anchor.credits} credits measured at ${anchor.measuredAt} for ${anchor.description}; that exact configuration gives cost.basis "measured"; any other configuration is "not measured"`
  }
  return known
    ? 'credits: not measured (no anchor for this model)'
    : 'credits: not measured (this live id is not in the known catalog; family rules apply)'
}

/**
 * The text `media_models` returns: only the models of active kinds (switch on and a non-empty list),
 * each with its family, purpose, accepted arguments with ranges and defaults, input limits and
 * measured anchor. A selected id of no known family (or under the wrong kind) gets an explicit error
 * line, never a silent omission.
 * @param {{imageModels?: string[], videoModels?: string[]}} active the active ids (off kinds are passed empty)
 * @returns {string} the model-facing text
 */
export function buildMediaModelsText({ imageModels = [], videoModels = [] } = {}) {
  const knownById = new Map(KNOWN_MODELS.map((model) => [model.id, model]))
  const blocks = []
  const sections = [
    { title: 'IMAGE — media_image_generate', ids: [...new Set(imageModels)], kind: 'image' },
    { title: 'VIDEO — media_video_generate / media_video_get', ids: [...new Set(videoModels)], kind: 'video' },
  ]
  for (const section of sections) {
    if (section.ids.length === 0) continue
    blocks.push(section.title)
    for (const id of section.ids) {
      const family = familyOf(id)
      if (family === null) {
        blocks.push(`- ${id} — ERROR: this id is selected under ${section.kind === 'image' ? 'Images' : 'Video'}, but it matches no media family this version recognises, so no tool can call it. Open Coreness → Media and choose a listed model, or remove it from the selection.`)
        continue
      }
      if (family.kind !== section.kind) {
        blocks.push(`- ${id} — ERROR: this id is selected under ${section.kind === 'image' ? 'Images' : 'Video'}, but it is ${family.kind === 'image' ? 'an image' : 'a video'} model (${family.label}). Open Coreness → Media and move it to the ${family.kind === 'image' ? 'Images' : 'Video'} list, or remove it.`)
        continue
      }
      const known = knownById.get(id)
      const useFor = known !== undefined ? known.useFor : family.familyUseFor
      blocks.push(`- ${id} — ${family.label} — ${useFor}${known === undefined ? ' [live id, not in the known catalog; family rules apply]' : ''}`)
      blocks.push(`  arguments: ${FAMILY_ARG_TEXT[family.key]}`)
      blocks.push(`  ${costDescriptionFor(id, known !== undefined)}.`)
    }
  }
  const header = [
    'Active media models (Coreness → Media). Only the ids listed here can be called; the image tool accepts the listed image models, media_video_generate and media_video_get accept the listed video models. Arguments not accepted by the chosen model are refused before any request, with the models that do accept them.',
    'Workflow: choose the model and arguments here → call media_image_generate or media_video_generate → for images inspect the returned previews and adjust the prompt/parameters before calling again if needed; for video no frames or contact sheet are produced, so extract frames yourself if you need to review motion or audio → after success use present with the final file paths. A pending video returns task_id and output_dir: continue with media_video_get within 24 h, never resubmit. AMBIGUOUS_SUBMISSION: never resend the POST; media_video_get without task_id lists recent tasks. Choose output_dir by purpose ("tmp/media" for drafts, a project folder for files you want to keep; default "media").',
    'Credits are spent from the QwenCloud Token Plan quota; the balance is in the QwenCloud console. Only measured anchors at the stated configuration are shown; everything else is "not measured".',
  ]
  if (blocks.length === 0) return `${header.join('\n\n')}\n\nNo media models are active: open Coreness → Media, turn on Image generation or Video generation and choose at least one model.`
  return `${header.join('\n\n')}\n\n${blocks.join('\n')}`
}
