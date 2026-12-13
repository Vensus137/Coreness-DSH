/**
 * The Qoder route: the package's own transport, the adapter the platform's model service calls, and the door
 * the product's own widget reads the account's credits through.
 *
 * This plugin owns the wire (getting in, the signature, the body and the frames) and the route built on
 * it: one adapter under the id the live profile already names (`qoder`), whose declaration gives the
 * platform its models, its retry policy and its credential door. The mapping is the platform's own
 * vocabulary; the facts of the wire are the vendor's own.
 *
 * The pictures of a request are this plugin's subject too: the image reader fills in their bytes through
 * the platform's attachment store, the body writes them as the vendor's own content part, and the
 * adapter's declaration is what lets a picture through the platform's gates at all.
 *
 * The token is a reference, never a value: the row names a credential and the platform's own store
 * answers it (`ctx.credentials`), so nothing secret lies in a config, a patch, a log or an error
 * message. The same reference is what the platform's own Settings → Models page reads and writes —
 * one value, two doors.
 *
 * The account's credits are the second thing this plugin serves, and they come through a route of the
 * product's own (`CREDITS_ROUTE`, the door the MCP plugin already uses) rather than through the row's
 * settings section: that section *is* the profile's Cordis patch, and a sweep that wrote its answer
 * there would rewrite a file the user owns on every tick — what the port left behind.
 *
 * @module @coreness/qoder
 */

import { QoderError } from './in.js'
import { createTransport } from './transport.js'
import { DISPLAY_NAME, ROUTE, createAdapter, liveValue } from './adapter.js'
import { sweepMsOf } from './config.js'
import { CATALOGUE_ACTION, VERIFY_ACTION, WEB_SEARCH_ACTION, answerOf, answerOfRoute } from './routes.js'
import { createImageReader } from './images.js'
import { ensureLayout, homeOf, machineIdDir, menusPath } from './home.js'
import { createCredits } from './credits.js'
import { createAccount } from './account.js'
import { PROBE_ACTION } from './probe.js'
import { PROVIDER_ID, registerWebProvider } from './web.js'

export { Config, DEFAULT_MODELS, DEFAULT_SWEEP_MS, MAX_SWEEP_MS, MIN_SWEEP_MS, sweepMsOf } from './config.js'
export { CATALOGUE_ACTION, VALUE_REFUSED_CODES, VERIFY_ACTION, verifyToken } from './routes.js'

export const name = 'coreness-qoder'

/**
 * The credential store is the only door to the token and `llm` is the route's registry: the road
 * cannot run without either, so both are declared. `connection` is **not** declared, because it
 * carries only the two HTTP routes and the road must mount where there is no web surface.
 *
 * A declared name is an activation gate in Cordis — the declaration has no optional form, and a
 * plugin whose service never arrives stays pending and never applies — so `connection` declared here
 * kept the whole road out of every headless composition. It is not "a connection" but the web
 * transport: exactly one shipped patch list mounts it, with `inject: [webRuntime]`, and the platform's
 * own `requiredStartupEntryIds` names it, so a composition that mounts the web application and shuts
 * its startup cannot boot at all. The routes are registered in the scoped area in `apply` instead — the
 * platform's own idiom for a service that may be absent, `ctx.inject(["connection"], …)`.
 */
export const inject = ['credentials', 'llm']

/** The service this plugin provides: the transport the adapter of this route consumes. */
export const SERVICE = 'qoderTransport'

/** The exact route the product's own widget reads the account's credits through. */
export const CREDITS_ROUTE = '/api/coreness.credits'

/**
 * The exact route the product's own page reads this route's live facts through.
 *
 * The platform's own row carried the same request as a pair of fields in the settings section — `probeRequest` and
 * `probeResult` — because its browser half had no route of its own. This route
 * has one, and the section *is* the profile's Cordis patch: a sweep's answer written back there would
 * rewrite a file the user owns on every press, which is what the port left behind for the credits.
 * The page presses; the host answers; the profile's patch is
 * written only by the platform's settings service, and only with the values the user chose.
 *
 * Three actions stand on the one address because all three are one fact — what this vendor answers this
 * account right now, read over the route's own signed transport: `probe` sweeps the node map
 * (`PROBE_ACTION`), `catalogue` hands back the live listing **with the reasoning menu every entry
 * publishes** (`CATALOGUE_ACTION`), and `verify` puts the value the store holds to the vendor and says
 * whether it is accepted (`VERIFY_ACTION`). The page's model picker reads the second one because the
 * platform's own discovery door projects each entry onto five fields and drops the menu, so a row could
 * not otherwise offer the levels its model really admits.
 */
export const PROBE_ROUTE = '/api/coreness.qoder'

/** The platform's shared web row: the search and fetch selections both doors write. */
const WEB_ROW = 'web'

/**
 * The search selections that name no provider: the null the old switch could leave on its way off, and an
 * empty value treated alike because it names no registered provider. `qoder` is not here — it selects a
 * provider and only the switch's own flag decides whether it runs.
 */
const SELECTS_NOTHING = new Set([null, ''])

/**
 * The machine code the settings service answers a write whose expected revision the row has moved past.
 * The fetch package's repair writes the same row at the same mount, so the first write here may meet it.
 */
const SETTINGS_CONFLICT = 'SETTINGS_CONFLICT'

/**
 * Reset a search selection the move to the search-only switch left stale.
 *
 * Before 0.2.2-rc.5 a nullish selection resolved through the platform's fallback rules, which with more than
 * one usable search provider was an ambiguous search; from 0.2.2-rc.5 the fallback prefers the provider of the
 * model route, so the value resolves; an empty value names a provider that is not registered. The repair names
 * no provider: it unsets the row's selection, and the platform's own settings service resolves the field to the
 * layer beneath ours, so the composed value is the release's own default — `deepseek-official` on 0.2.1-rc.5,
 * `deepseek-search-api` on 0.2.2-rc.2, and on 0.2.2-rc.5 the route's preferred provider (`deepseek-official` on
 * the DeepSeek routes, `deepseek-search-api` on every other). The write carries the revision the read returned:
 * a row saved through the other door between the two is refused as a conflict rather than overwritten. The
 * fetch package's repair writes the same row at the same mount, so that refusal is not final — the row is
 * read once more and the decision made again: a selection another door has just chosen is fresh and is not
 * overwritten, and a
 * still-stale one is unset with the revision just read. A second refusal is said by the mount and left.
 * `qoder` and any other name are another door's decision, and a row whose key is absent never chose: neither
 * is touched. The row's fetch value is left as it stands — the fetch package owns it, and this repair owns the
 * search value alone.
 * @param {object} settings the platform's settings service
 * @param {(message: string) => void} [warn] where the repair is said
 * @returns {Promise<'repaired'|'fresh'|'absent'>} the stale value written away, a selection left as it
 *   stands, or no shared row among the rows the service describes
 */
export async function repairSearchSelection(settings, warn = () => {}) {
  try {
    return await repairSearchSelectionOnce(settings, warn)
  } catch (error) {
    if (error?.code !== SETTINGS_CONFLICT) throw error
  }
  return repairSearchSelectionOnce(settings, warn)
}

/**
 * One read, one decision, one write: the attempt whose conflict the repair re-reads once.
 * @param {object} settings the platform's settings service
 * @param {(message: string) => void} warn where the repair is said
 * @returns {Promise<'repaired'|'fresh'|'absent'>} the attempt's outcome
 */
async function repairSearchSelectionOnce(settings, warn) {
  const row = settings.describe().find((one) => one.ns === WEB_ROW)
  if (row === undefined) return 'absent'
  if (!SELECTS_NOTHING.has(row.value?.searchProvider)) return 'fresh'
  await settings.mutate(WEB_ROW, [{ op: 'unset', path: ['searchProvider'] }], row.revision)
  warn(`the shared "${WEB_ROW}" row picked no search provider; its search selection was reset to the platform's default`)
  return 'repaired'
}

/**
 * Run the repair once the Loader has settled every row.
 *
 * The settings service describes a row only while that row's own fiber is active, and a plugin may apply
 * before a row it reads does; the platform's own boot-time migration waits for the same settle. A
 * composition without a Loader cannot wait, and one without the shared row has nothing to repair: both are
 * said in words rather than passed over, so a skipped repair is never mistaken for one that found nothing.
 * The Loader is reached through the optional-service door (`ctx.get`), not as a context property: this
 * plugin does not declare it, and a property read for a service the context did not declare throws
 * instead of answering `undefined`.
 * @param {object} ctx the cordis context
 * @param {object} settings the platform's settings service
 * @param {(message: string) => void} log where the conditions of the place are said
 * @param {(message: string) => void} warn where the repair and its fault are said
 * @returns {Promise<void>} the repair, its outcome said in the log
 */
async function repairSearchWhenSettled(ctx, settings, log, warn) {
  try {
    const settled = ctx.get('loader')?.await?.()
    if (typeof settled?.then !== 'function') {
      log(`this composition carries no Loader to wait for, so the shared "${WEB_ROW}" row is read without waiting for every row to settle`)
    } else {
      await settled
    }
    const outcome = await repairSearchSelection(settings, warn)
    if (outcome === 'absent') {
      log(`the shared "${WEB_ROW}" row is not in this composition, so no search selection was read`)
    }
  } catch (error) {
    warn(`the shared "${WEB_ROW}" row's search selection could not be repaired: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/**
 * Mount the route: the transport, the adapter over it, the declaration that gives the user a door, and
 * the product's own door to the account's credits.
 *
 * Three registrations, each in the platform's own place: the service this plugin provides
 * (`qoderTransport`), the adapter under the route id (`ctx.llm.registerAdapter`), and the route in
 * the configurable-provider directory (`registerConfigurableProviders`) — the last one is what makes
 * the platform's own Settings → Models carry the row, its credential dot and its key field, because
 * the profile the directory is given names an `apiKeyEnv`. All of them live and die with this fiber;
 * the adapter registered here is the one that goes away.
 *
 * The fourth is the widget's: `CREDITS_ROUTE` and the page's sweep route on the connection, and the
 * sweep behind the first. The sweep starts with the plugin rather than with the first glance at the
 * widget — the vendor's reward window is the reason, and a sweep that waited for a browser would miss
 * it on a machine whose window is never open. The timer is an effect of this fiber; the two routes are
 * effects of the scoped area that owns them, so a reload of the profile leaves exactly one of each and
 * a composition without a connection carries none of them — with a line in the log saying which.
 * @param {object} ctx the cordis context
 * @param {object} config the row's config, resolved by the Loader against {@link Config}
 * @returns {void}
 */
export function apply(ctx, config) {
  /* The home, resolved once by the platform's own rule: every path this plugin writes hangs off it, and a
     second resolution of `$DSH_HOME` would be a second place that can drift from it. The product's folder is
     created here, at the mount, before any vendor call — a writer's own `mkdir` would leave the folder
     absent until the first signed request. */
  const home = homeOf()
  ensureLayout(home)
  const storeDir = config.machineIdStoreDir !== ''
    ? config.machineIdStoreDir
    : machineIdDir(home)
  const log = (message) => ctx.logger?.info?.(`coreness-qoder: ${message}`)
  const warn = (message) => ctx.logger?.warn?.(`coreness-qoder: ${message}`)
  /* The value the store holds, read per call and never captured — one thunk with two readers: the
     transport's own `apiKey` and the check the page presses (`VERIFY_ACTION`). A second reader would be a
     second place the reference is resolved, and the two would drift on the next field the row gains. */
  const credential = () => readCredential(ctx, referenceOf(config))
  const transport = createTransport({
    apiKey: credential,
    region: liveValue(config.region) ?? 'auto',
    centerOrigin: config.centerOrigin,
    openapiOrigin: config.openapiOrigin,
    /* Read per call and never captured: the row's node is a live field, and the page pins it while the
       route is running (the reason stands at the Config schema, and `resolvedEndpoints` reads it per
       call). */
    inferBase: () => liveValue(config.inferBase) ?? '',
    machineIdStoreDir: storeDir,
    /* The vendor's effort menus, kept beside the machine id: the model picker's declaration answers from
       this cache, so a level the catalogue published survives the launch it was read in. */
    menusPath: menusPath(home),
    controlCeilingMs: config.controlCeilingMs,
    firstByteCeilingMs: config.firstByteCeilingMs,
    idleCeilingMs: config.idleCeilingMs,
    onStrike: (fired) => warn(`ceiling ${fired.ceiling} fired after ${fired.elapsedMs} ms on the row ${name} (setting ${fired.ms} ms) — ${fired.where}`),
    warn,
  })
  ctx.provide(SERVICE, transport)

  const adapter = createAdapter({
    transport,
    settings: () => config,
    displayName: DISPLAY_NAME,
    log,
    imageData: createImageReader(ctx),
  })
  ctx.llm.registerAdapter([ROUTE], adapter)
  /* The declaration answers from the cache; one read at start keeps the menus as fresh as the vendor's own
     listing. It is deliberately not awaited: the model list is never waited on, so a node that is slow or
     down costs this line a log entry while the picker keeps the levels the last read left. */
  ctx.effect(() => {
    void transport.catalogue({}).catch((error) => warn(`the catalogue did not answer at start (${error?.message ?? String(error)}); the declared menus stay as the last read left them`))
  }, `${name}: the catalogue at start`)
  /* The row's own id is the settings namespace the platform's page reads the profile from: the config
     below is that namespace's schema, and `settingsPath: []` means the row itself. One name for both
     doors — the directory entry and the discovery below — so a row and its live catalogue cannot drift
     apart. */
  const settingsNs = ctx.fiber?.entry?.options?.id ?? name
  ctx.llm.registerConfigurableProviders([{
    provider: ROUTE,
    displayName: DISPLAY_NAME,
    settingsNs,
    settingsPath: [],
  }])
  /* The vendor's live catalogue, offered to the platform's own door (`llm/discoverModels`): the page's
     model picker asks through it, and so does the
     platform's own Models page when it offers a model to adopt. The adapter's `listModels` stays the
     row's declaration — the two answers are different on purpose, and the joint is registered under
     the namespace the row is edited through. */
  ctx.llm.registerModelDiscovery(settingsNs, (request, signal) => adapter.discoveredModels(request, signal))

  const everyMs = sweepMsOf(config.credits?.sweepMs, warn)
  const account = createAccount({
    credits: createCredits({ transport }),
    everyMs,
    autoClaim: config.credits?.autoClaim !== false,
    log,
  })

  /* The web search provider is an optional surface: a composition without `web` still mounts the model
     route, and the provider remains registered but unavailable while the row's flag is off. */
  ctx.inject(['web'], (webCtx) => {
    webCtx.effect(() => {
      const dispose = registerWebProvider(webCtx.web, { transport, config })
      log(`the Qoder web search provider is registered (search "${PROVIDER_ID}")`)
      return dispose
    }, `${name}: the Qoder web search provider`)
  })
  if (ctx.get('web') === undefined) {
    log('this composition carries no web service, so the Qoder web search provider is not registered')
  }

  /* The shared row's search selection is healed once at the mount, after the Loader settles: a profile saved
     while the old switch wrote null on its way off carries a selection that names no provider, and with more
     than one usable search provider the platform's fallback rules make the search ambiguous. The fetch
     package heals the fetch side the same way; this repair owns the search value. */
  ctx.inject(['settings'], (settingsCtx) => {
    void repairSearchWhenSettled(ctx, settingsCtx.settings, log, warn)
  })
  if (ctx.get('settings') === undefined) {
    log(`this composition carries no settings service, so the shared "${WEB_ROW}" row is not read: a search selection naming no provider is left as it stands`)
  }

  /* The two HTTP routes the page reads, in the scoped area Cordis gives a service that may be absent.
     The area runs where `connection` is — at the mount, or in a composition that gains the web surface
     later — and its effects live and die with the area, so the routes stand exactly as long as the
     transport that serves them. Where the area never runs, the line below says so. */
  ctx.inject(['connection'], (connectionCtx) => {
    connectionCtx.effect(() => {
      const dispose = connectionCtx.connection.fetch.register({
        path: CREDITS_ROUTE,
        methods: ['GET', 'POST'],
        requestBody: 'buffered',
        fetch: (request) => answerOf(account, request, warn),
      })
      return () => {
        void dispose()
      }
    }, `${name}: the credits route`)

    connectionCtx.effect(() => {
      const dispose = connectionCtx.connection.fetch.register({
        path: PROBE_ROUTE,
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: (request) => answerOfRoute(transport, request, warn, credential),
      })
      return () => {
        void dispose()
      }
    }, `${name}: the page's route`)

    log(`the credits route stands at ${CREDITS_ROUTE}, sweeping every ${everyMs} ms (collection ${config.credits?.autoClaim !== false ? 'on' : 'off'})`)
    log(`the page's route stands at ${PROBE_ROUTE} (actions "${PROBE_ACTION}", "${CATALOGUE_ACTION}", "${VERIFY_ACTION}" and "${WEB_SEARCH_ACTION}")`)
  })
  if (ctx.get('connection') === undefined) {
    log(`this composition carries no web surface, so nothing serves ${CREDITS_ROUTE} or ${PROBE_ROUTE}: the route's transport, its adapter and the credits sweep stand without them`)
  }

  ctx.effect(() => {
    /* One reading at the mount, then the cadence: the mount's reading is what makes the widget's first
       glance a figure rather than "the balance has not been read yet". */
    void account.sweep('the mount')
    const timer = setInterval(() => {
      void account.sweep('the sweep')
    }, everyMs)
    return () => {
      clearInterval(timer)
    }
  }, `${name}: the credits sweep every ${everyMs} ms`)
}

/**
 * The credential reference the row names.
 *
 * The platform resolves a `volatile` field into a live value rather than into a string — that flag is
 * what makes the field editable from the platform's own Settings → Models without re-mounting the row
 * (`volatileForm`) — so the reference is read through the field on every call, the way the platform's
 * own key plugins read theirs. A plain string is accepted as it stands: that is
 * the shape the field takes when the config is read outside the Loader, as the plugin's own tests do.
 * @param {object} config the row's resolved config
 * @returns {string} the reference name the store is asked for
 */
function referenceOf(config) {
  const field = liveValue(config.apiKeyEnv)
  if (typeof field !== 'string' || field === '') {
    throw new QoderError('the row names no credential reference: the apiKeyEnv field is empty', 'MISSING_CREDENTIAL')
  }
  return field
}

/**
 * The token behind one reference, asked of the platform's own store on every call.
 *
 * Reading per call rather than caching is what lets a rotated token apply to the next
 * request without a restart. An unset reference is not an error of the store: it is the
 * route telling the caller, in words, that it has no credential yet — and it leaves as the
 * platform's own code for exactly that state, so a reader routes on it instead of parsing a sentence.
 * @param {object} ctx the cordis context
 * @param {string} ref the credential reference the row names
 * @returns {Promise<string>} the token
 * @throws {QoderError} `MISSING_CREDENTIAL` when nothing is stored under that reference
 */
async function readCredential(ctx, ref) {
  const answer = await ctx.credentials.resolve(ref)
  const value = typeof answer === 'string' ? answer : answer?.value
  if (typeof value !== 'string' || value === '') {
    throw new QoderError(`no Qoder credential is stored under ${ref}: enter the token in Settings → Models, or store it through the platform's credentials`, 'MISSING_CREDENTIAL')
  }
  return value
}
