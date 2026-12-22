/**
 * The tidy settings door: `GET /api/coreness.tidy` returns the picture the General card draws.
 *
 * The picture is only the settings and what can be done with them: the row id, the live `enabled` and
 * `days`, whether the config editor can address the row and the settings service stands, and the two
 * bounds. An invalid live `days` is reported as it stands so the page sees a value out of the range;
 * it is not clamped or replaced by the default. The route reads only — it writes nothing and exposes
 * no file path, file content or credential.
 *
 * @module @coreness/tidy/route
 */

import { live, MIN_DAYS, MAX_DAYS } from './config.js'

/** The path the page reads. */
export const ROUTE = '/api/coreness.tidy'

/** The code a thrown value carries, or the one this door gives a value that carries none. */
const codeOf = (error) => (typeof error?.code === 'string' && error.code !== '' ? error.code : 'UNKNOWN')

/** The reason of a thrown value, in words. */
const messageOf = (error) => (error instanceof Error ? error.message : String(error))

/** The row id this fiber answers for, or null outside a loader entry. */
function rowIdOf(ctx) {
  return ctx?.fiber?.entry?.options?.id ?? null
}

/**
 * Whether the profile's editor can address this plugin's row and the settings service stands.
 * @param {object} ctx the cordis context
 * @returns {boolean} true when the row's settings are editable through the platform's door
 */
function editableIn(ctx) {
  const ns = rowIdOf(ctx)
  if (ns === null) return false
  try {
    if (ctx.get?.('settings') === undefined) return false
    const editor = ctx.get?.('configEditor')
    if (editor === undefined || typeof editor.entries !== 'function') return false
    return editor.entries().some((entry) => entry?.options?.id === ns)
  } catch {
    return false
  }
}

/**
 * The picture the card draws from the live volatile fields. `days` is the raw finite number the row
 * holds, even when it is outside the range, so the page can show and refuse the bad value; a
 * non-finite or non-numeric value becomes null because JSON cannot carry it.
 * @param {object} ctx the cordis context
 * @param {object} config the plugin's resolved config
 * @returns {Promise<{ns: string|null, enabled: boolean, days: number|null, editable: boolean, minDays: number, maxDays: number}>} the picture
 */
export async function stateOf(ctx, config) {
  const rawDays = live(config?.days)
  return {
    ns: rowIdOf(ctx),
    enabled: live(config?.enabled) === true,
    days: typeof rawDays === 'number' && Number.isFinite(rawDays) ? rawDays : null,
    editable: editableIn(ctx),
    minDays: MIN_DAYS,
    maxDays: MAX_DAYS,
  }
}

/**
 * The route's one answer: HTTP 200 with `{ok:true, value}` or `{ok:false, error:{code, message}}`, as
 * the product's other routes answer. The route is read-only.
 * @param {object} ctx the cordis context
 * @param {object} config the plugin's resolved config
 * @param {(message: string) => void} [warn] where a refusal is said
 * @returns {Promise<Response>} the answer
 */
export async function answerOf(ctx, config, warn = () => {}) {
  const json = (payload) => new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })
  try {
    return json({ ok: true, value: await stateOf(ctx, config) })
  } catch (error) {
    const message = messageOf(error)
    warn(`the tidy route could not build its picture: ${codeOf(error)} — ${message}`)
    return json({ ok: false, error: { code: codeOf(error), message } })
  }
}
