/**
 * The product's place under the harness home, and the one resolution of that home.
 *
 * The home is the platform's, not this tree's: `resolveDshHome` applies the platform's precedence (an
 * explicit path, then `$DSH_HOME`, else `~/.dsh`). Every path the tidy feature owns is derived from that
 * one answer here — `coreness/tidy/` and its `last-run.json` stamp — so the layout has one owner.
 *
 * @module @coreness/tidy/src/home
 */

import { join } from 'node:path'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'

/** The product's folder in the harness home. */
export const PRODUCT_DIR = 'coreness'

/** The tidy feature's folder under the product folder. */
export const TIDY_DIR = 'tidy'

/** The file that remembers the start time of the last completed sweep. */
export const LAST_RUN_FILE = 'last-run.json'

/**
 * The harness home, by the platform's own rule.
 * @param {object} [env] the environment mapping to read (`process.env` by default)
 * @returns {string} the absolute harness home
 */
export function homeOf(env = process.env) {
  return resolveDshHome(undefined, env)
}

/**
 * The product's folder under one home.
 * @param {string} home the harness home
 * @returns {string} the folder
 */
export function productHome(home) {
  return join(home, PRODUCT_DIR)
}

/**
 * The tidy feature's folder under one home.
 * @param {string} home the harness home
 * @returns {string} the folder
 */
export function tidyHome(home) {
  return join(productHome(home), TIDY_DIR)
}

/**
 * The last-run stamp's path under one home.
 * @param {string} home the harness home
 * @returns {string} the stamp path
 */
export function lastRunPath(home) {
  return join(tidyHome(home), LAST_RUN_FILE)
}
