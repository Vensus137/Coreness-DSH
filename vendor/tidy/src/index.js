/**
 * The tidy host plugin: the day scheduler over the live volatile settings and the settings route.
 *
 * The workspace registry is a hard dependency — the plugin exists to sweep registered workspaces — while
 * the web surface, settings service and config editor stay optional. The scheduler is wired in one
 * effect: it starts at mount (the app-open catch-up), follows `loader/volatile-update`, and is disposed
 * with the plugin. The route is registered inside the connection's scoped area and lives as long as
 * that service does.
 *
 * @module @coreness/tidy
 */

import { Config } from './config.js'
import { ROUTE, answerOf } from './route.js'
import { createScheduler } from './schedule.js'
import { homeOf } from './home.js'

export { Config, ROUTE }

/** The name the row carries in the composition, and the name this plugin logs under. */
export const name = 'coreness-tidy'

/** The services this plugin needs to exist before it mounts. */
export const inject = ['workspaceRegistry']

/**
 * Mount the scheduler and the route.
 * @param {object} ctx the cordis context
 * @param {object} config the plugin's resolved config (two volatile fields)
 * @returns {Promise<void>} settled when the mount decision has been read and the route is wired
 */
export async function apply(ctx, config) {
  const log = (message) => ctx.logger?.info?.(`${name}: ${message}`)
  const warn = (message) => ctx.logger?.warn?.(`${name}: ${message}`)
  const scheduler = createScheduler({
    config,
    home: homeOf(),
    listWorkspaces: () => {
      try {
        const registry = ctx.workspaceRegistry
        return typeof registry?.list === 'function' ? registry.list() : []
      } catch (error) {
        warn(`the workspace registry could not be listed: ${error instanceof Error ? error.message : String(error)}`)
        return []
      }
    },
    log,
    warn,
  })

  let startup = Promise.resolve()
  ctx.effect(() => {
    const offVolatile = ctx.on?.('loader/volatile-update', () => scheduler.refresh())
    startup = scheduler.start().catch((error) => {
      warn(`the tidy schedule could not start: ${error instanceof Error ? error.message : String(error)}`)
    })
    return async () => {
      try {
        offVolatile?.()
      } catch {
        /* a listener already removed by the host leaves nothing to undo */
      }
      await startup
      await scheduler.dispose()
    }
  }, `${name}: the day schedule`)

  if (ctx.get?.('settings') === undefined) log('this composition carries no settings service, so the tidy settings are read-only')
  if (ctx.get?.('configEditor') === undefined) log('this composition carries no config editor, so the tidy settings are read-only')

  ctx.inject(['connection'], (connectionCtx) => {
    connectionCtx.effect(() => {
      const dispose = connectionCtx.connection.fetch.register({
        path: ROUTE,
        methods: ['GET'],
        requestBody: 'buffered',
        fetch: () => answerOf(ctx, config, warn),
      })
      return () => {
        void dispose?.()
      }
    }, `${name}: the tidy route`)
    log(`the tidy picture stands at ${ROUTE}`)
  })
  if (ctx.get?.('connection') === undefined) {
    log(`this composition carries no web surface, so nothing serves ${ROUTE}`)
  }

  await startup
}
