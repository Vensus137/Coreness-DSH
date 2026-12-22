/**
 * The media host plugin: the four tools, the page's read route and the live-conciliation of the tool set.
 *
 * All five config fields are volatile. The page writes them through the platform's settings service
 * while the plugin stands, so the tool definitions read the live values at every call, the route reads
 * the live credential reference at every request, and the registered tool set is reconciled whenever a
 * volatile field of this entry changes: the tool set is exactly the names the two kind switches and
 * model lists ask for, with no duplicate registration and no leftovers when a kind's switch goes off or
 * its last model is removed. A kind is active only with its switch on and a non-empty list. A
 * registration failure rolls back what was registered in that pass.
 *
 * The route is mounted only through the optional `connection` service; a composition without a web
 * surface still gets the tools. No credential is read or written at mount: the key is resolved from the
 * credential store inside each tool call and inside the route's answer.
 *
 * @module @coreness/media
 */

import { Config, settingsOf, toolNamesOf } from './config.js'
import { ROUTE, answerOf } from './route.js'
import { createTools } from './tools.js'

export { Config, ROUTE }

/** The name the row carries in the composition, and the name this plugin logs under. */
export const name = 'coreness-media'

/** The services this plugin needs to exist before it mounts. */
export const inject = ['tools', 'fs', 'workingDirectory', 'credentials']

/** The volatile fields of this entry's own config (five fields). */
const MEDIA_FIELDS = new Set(['imageEnabled', 'videoEnabled', 'apiKeyEnv', 'imageModels', 'videoModels'])

function sameNames(left, right) {
  return left.length === right.length && left.every((value, index) => value === right[index])
}

/**
 * Mount the media plugin.
 * @param {object} ctx the cordis context
 * @param {object} config the plugin's resolved config (five volatile fields)
 * @returns {void}
 */
export function apply(ctx, config) {
  const log = (message) => ctx.logger?.info?.(`${name}: ${message}`)
  const warn = (message) => ctx.logger?.warn?.(`${name}: ${message}`)
  const tools = createTools(ctx, config)
  let disposers = []
  let activeNames = []
  let disposed = false

  /** Make the registered tool set match the live settings. A failure leaves no half-registered set. */
  const reconcile = () => {
    if (disposed) return
    const wanted = toolNamesOf(settingsOf(config)).filter((toolName) => Object.hasOwn(tools, toolName))
    if (sameNames(wanted, activeNames) && disposers.length === wanted.length) return
    const previous = disposers
    disposers = []
    activeNames = []
    for (const dispose of previous.slice().reverse()) {
      try {
        dispose()
      } catch (error) {
        warn(`a tool registration could not be removed while reconciling: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    const next = []
    try {
      for (const toolName of wanted) next.push(ctx.tools.register(tools[toolName]))
    } catch (error) {
      for (const dispose of next.slice().reverse()) {
        try {
          dispose()
        } catch {
          /* the registration that failed is reported; a failed rollback must not hide it */
        }
      }
      warn(`the media tool set could not be registered, so no media tool is offered: ${error instanceof Error ? error.message : String(error)}`)
      throw error
    }
    disposers = next
    activeNames = wanted
    log(`active media tools: ${wanted.length === 0 ? 'none' : wanted.join(', ')}`)
  }

  ctx.effect(() => {
    reconcile()
    const offVolatile = ctx.on('loader/volatile-update', (paths) => {
      const touched = !Array.isArray(paths)
        || paths.some((path) => (Array.isArray(path) ? MEDIA_FIELDS.has(path[0]) : MEDIA_FIELDS.has(path)))
      if (!touched) return
      try {
        reconcile()
      } catch {
        /* reconcile() already logged the registration failure; the tool set stays empty until the next update */
      }
    })
    const ownNamespace = ctx.fiber?.entry?.options?.id ?? null
    const offSettings = ctx.on('settings/document-updated', (changedNamespace) => {
      if (ownNamespace !== null && changedNamespace !== undefined && changedNamespace !== ownNamespace) return
      try {
        reconcile()
      } catch {
        /* reported by reconcile() */
      }
    })
    return () => {
      disposed = true
      offVolatile?.()
      offSettings?.()
      const previous = disposers
      disposers = []
      activeNames = []
      for (const dispose of previous.slice().reverse()) {
        try {
          dispose()
        } catch (error) {
          warn(`a media tool registration could not be removed on teardown: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
    }
  }, `${name}: tools`)

  ctx.inject(['connection'], (connectionCtx) => {
    connectionCtx.effect(() => {
      const dispose = connectionCtx.connection.fetch.register({
        path: ROUTE,
        methods: ['GET'],
        requestBody: 'buffered',
        fetch: () => answerOf(ctx, config, warn),
      })
      return () => {
        void dispose()
      }
    }, `${name}: the media route`)
    log(`the media picture stands at ${ROUTE}`)
  })
  if (ctx.get('connection') === undefined) {
    log(`this composition carries no web surface, so nothing serves ${ROUTE}: the media tools still apply to every call`)
  }
}
