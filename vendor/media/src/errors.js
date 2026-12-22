/**
 * The coded failures this package throws: argument errors the tool boundary turns into the platform's
 * `ToolArgsError`, and plain coded errors for everything that happened after the arguments were read.
 *
 * Every message starts with its stable code (`CODE: what happened; what to do`) and is scrubbed of the
 * API key and of URLs before it leaves the module: QwenCloud error bodies and transport failures may echo
 * either, and neither belongs in a tool result.
 *
 * @module @coreness/media/src/errors
 */

/**
 * A scrubbed sentence: the key, any `Bearer` value and every URL are replaced.
 * @param {unknown} text the raw text
 * @param {string} [secret] the resolved API key, when one is in hand
 * @returns {string} the text without the secret or URLs
 */
export function scrub(text, secret = '') {
  let out = String(text ?? '')
  if (typeof secret === 'string' && secret !== '') out = out.split(secret).join('[redacted]')
  out = out.replace(/Bearer\s+[^\s"',;]+/gi, 'Bearer [redacted]')
  out = out.replace(/https?:\/\/[^\s"'<>]+/gi, '[url]')
  out = out.replace(/oss?:\/\/[^\s"'<>]+/gi, '[url]')
  return out
}

/**
 * A plain coded error: `message` is prefixed with `code`.
 * @param {string} code the stable code
 * @param {string} message what happened and what to do
 * @param {Record<string, unknown>} [details] extra machine-readable fields kept on the error
 * @returns {Error} the error
 */
export function fail(code, message, details = {}) {
  const error = new Error(`${code}: ${message}`)
  error.code = code
  for (const [key, value] of Object.entries(details)) {
    if (key !== 'code' && key !== 'message' && value !== undefined) error[key] = value
  }
  return error
}

/**
 * An argument error: `tools.js` converts it to the platform's `ToolArgsError` at the tool boundary, so a
 * caller of the pure validators gets the same code without a platform import.
 */
export class ArgsError extends Error {
  /**
   * @param {string} code the stable code
   * @param {string} message what is wrong and what to do
   * @param {Record<string, unknown>} [details] extra fields kept on the error
   */
  constructor(code, message, details = {}) {
    super(`${code}: ${message}`)
    this.name = 'ArgsError'
    this.code = code
    for (const [key, value] of Object.entries(details)) {
      if (key !== 'code' && key !== 'message' && value !== undefined) this[key] = value
    }
  }
}

/**
 * Build an argument error.
 * @param {string} code the stable code
 * @param {string} message what is wrong and what to do
 * @param {Record<string, unknown>} [details] extra fields kept on the error
 * @returns {ArgsError} the error
 */
export function argFail(code, message, details = {}) {
  return new ArgsError(code, message, details)
}

/**
 * The code an error carries, or `UNKNOWN`.
 * @param {unknown} error the thrown value
 * @returns {string} the code
 */
export function codeOf(error) {
  return typeof error?.code === 'string' && error.code !== '' ? error.code : 'UNKNOWN'
}

/**
 * The message of a thrown value without its code prefix.
 * @param {unknown} error the thrown value
 * @param {string} [secret] the API key to scrub
 * @returns {string} the scrubbed sentence
 */
export function plainMessage(error, secret = '') {
  const raw = error instanceof Error ? error.message : String(error)
  const colon = raw.indexOf(': ')
  const withoutCode = colon > 0 && /^[A-Z][A-Z0-9_]*$/.test(raw.slice(0, colon)) ? raw.slice(colon + 2) : raw
  return scrub(withoutCode, secret)
}
