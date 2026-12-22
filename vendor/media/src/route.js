/**
 * The page's door: `GET /api/coreness.media` returns the credential reference, the settings namespace
 * and the merged model list — the eight known models plus every live id recognised as a known family —
 * together with the state of the live model list.
 *
 * A live-list failure (no key, 401, network, timeout) is a state of the page, never a thrown error: the
 * known catalog still comes back and `live` says in words why the list is missing. No secret and no URL
 * appears in that sentence. The route only reads; it writes nothing.
 *
 * @module @coreness/media/route
 */

import { listModels } from './catalog.js'
import { live } from './config.js'
import { codeOf, scrub } from './errors.js'
import { createQwen } from './qwen.js'

/** The path the page reads. */
export const ROUTE = '/api/coreness.media'

/**
 * A concise live-list failure sentence for the page: no key, no URL, no vendor body.
 * @param {unknown} error the failure
 * @returns {string} the sentence
 */
export function liveErrorText(error) {
  const code = codeOf(error)
  const raw = error instanceof Error ? error.message : String(error)
  switch (code) {
    case 'CREDENTIAL_MISSING':
      return 'no API key is set — save the QwenCloud Token Plan key in Coreness → Media'
    case 'AUTH_FAILED':
      return 'QwenCloud did not accept the API key, the plan or the model — check the key in Coreness → Media'
    case 'RATE_LIMITED':
      return 'QwenCloud rate-limited the model list request — try again shortly'
    case 'QUOTA_EXCEEDED':
      return 'the QwenCloud Token Plan quota is exhausted'
    case 'ABORTED':
      return 'the QwenCloud model list request was cancelled'
    case 'UPSTREAM':
      if (/timed out/i.test(raw)) return 'the QwenCloud model list request timed out'
      if (/not valid JSON|not a JSON object/i.test(raw)) return 'QwenCloud returned an unreadable model list'
      return 'the QwenCloud model list could not be fetched (network or server error)'
    default:
      return scrub(`the QwenCloud model list could not be fetched (${code})`)
  }
}

/**
 * The route's value, assembled at the moment the page asks: the live key is read from the credential
 * store, the vendor's list is fetched only when a key exists, and any failure leaves the known catalog
 * in place with `live.ok: false`.
 * @param {object} ctx the cordis context
 * @param {object} config the plugin's resolved config
 * @param {{client?: object}} [options] an injected API client (fixtures)
 * @returns {Promise<{ns: string|null, ref: string, models: object[], live: {ok: boolean, error: string|null}}>} the value
 */
export async function stateOf(ctx, config, options = {}) {
  const rawRef = live(config?.apiKeyEnv)
  const ref = typeof rawRef === 'string' ? rawRef.trim() : ''
  const ns = ctx.fiber?.entry?.options?.id ?? null
  const client = options.client ?? createQwen()
  let liveIds = []
  let liveState = { ok: false, error: null }

  let key = ''
  try {
    if (ref === '') throw Object.assign(new Error('no credential reference is configured'), { code: 'CREDENTIAL_MISSING' })
    const credentials = ctx.get?.('credentials') ?? ctx.credentials
    if (credentials === undefined || typeof credentials.resolve !== 'function') {
      throw Object.assign(new Error('the credential store is not available'), { code: 'CREDENTIAL_MISSING' })
    }
    const hit = await credentials.resolve(ref)
    const value = typeof hit === 'string' ? hit : typeof hit?.value === 'string' ? hit.value : ''
    key = value.trim()
    if (key === '') liveState = { ok: false, error: liveErrorText(Object.assign(new Error('no API key is set'), { code: 'CREDENTIAL_MISSING' })) }
  } catch (error) {
    if (codeOf(error) === 'CREDENTIAL_MISSING') {
      liveState = { ok: false, error: liveErrorText(error) }
    } else {
      liveState = { ok: false, error: 'the API key could not be read; check that it is saved in Coreness → Media and that the credential store is available' }
    }
  }

  if (key !== '') {
    try {
      liveIds = await client.listModels(key)
      liveState = { ok: true, error: null }
    } catch (error) {
      liveIds = []
      liveState = { ok: false, error: liveErrorText(error) }
    }
  }
  return { ns, ref, models: listModels(liveIds), live: liveState }
}

/**
 * The route's one answer: HTTP 200 with `{ok:true, value}` or `{ok:false, error:{code, message}}`, as
 * the product's other routes answer. A live-list failure is inside `value.live`, not in the envelope.
 * @param {object} ctx the cordis context
 * @param {object} config the plugin's resolved config
 * @param {(message: string) => void} [warn] where a fault of this door is said
 * @param {{client?: object}} [options] an injected API client (fixtures)
 * @returns {Promise<Response>} the answer
 */
export async function answerOf(ctx, config, warn = () => {}, options = {}) {
  const json = (payload) => new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })
  try {
    return json({ ok: true, value: await stateOf(ctx, config, options) })
  } catch (error) {
    const message = scrub(error instanceof Error ? error.message : String(error))
    warn(`the media route could not build its picture: ${codeOf(error)} — ${message}`)
    return json({ ok: false, error: { code: codeOf(error), message } })
  }
}
