/**
 * The tidy row's settings: the switch, the age in days and the pure reading of a valid age.
 *
 * Both fields are volatile: the card writes them through the platform's settings service while the
 * plugin stands, and the sweep, the schedule and the route read the live boxes, never a mount snapshot.
 * `days` deliberately carries no schema-level range refusal: a hand-edited out-of-range value has to
 * reach the reader, which reports it and refuses to sweep, instead of making the plugin fail to mount.
 *
 * @module @coreness/tidy/config
 */

import z from '@deepseek-ai/schemastery'

/** One day in milliseconds. */
export const DAY_MS = 86_400_000

/** The minimum interval between automatic sweeps: one day. */
export const SWEEP_MS = 24 * 60 * 60 * 1000

/** The age a row uses when `days` is left at its default. */
export const DEFAULT_DAYS = 10

/** The smallest allowed age in days. */
export const MIN_DAYS = 1

/** The largest allowed age in days. */
export const MAX_DAYS = 3650

export const Config = z.object({
  /** Whether the scheduled cleanup is switched on. */
  enabled: z.boolean().default(false).volatile(),
  /** How many whole days an entry's newest mtime must be older than; validated by the reader, not the schema. */
  days: z.number().default(DEFAULT_DAYS).volatile(),
})

/**
 * A volatile field's live value: the box a write reaches, or the plain value.
 * @param {unknown} field the config field
 * @returns {unknown} the value it holds now
 */
export function live(field) {
  return typeof field?.get === 'function' ? field.get() : field
}

/**
 * The live `days` as an integer in the allowed range, or null when the row holds no usable age.
 * A missing, non-integer, out-of-range or non-numeric value is invalid; it never falls back to the default.
 * @param {object} config the resolved config
 * @returns {number|null} the valid age, or null
 */
export function ageDaysOf(config) {
  const value = live(config?.days)
  return Number.isInteger(value) && value >= MIN_DAYS && value <= MAX_DAYS ? value : null
}
