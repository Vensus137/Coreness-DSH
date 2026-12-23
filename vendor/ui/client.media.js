/**
 * The Media section of the product's page: the QwenCloud Token Plan key and the models the agent may use —
 * the key card copied from Qoder's connection block, the two generation cards copied from Agent Team's
 * checkbox-with-hint row and Qoder's model rows with the shared picker.
 *
 * A package-local chunk beside the page's entry, pulled with the entry's `require.async`, registering into
 * the seat the page declares under its own id (`media`, order 25) and locale namespace. Its sheet carries
 * only the layout of its own rows (`coreness-media-*`); the card, head, body, field, check, button, answer
 * strip, add row, picker and status dot are the page's set. The hold owns a press word's lifetime, the kit
 * owns the status dot and the one door to the console, and the picker is the shared control.
 *
 * The picture is read from the media route (`GET /api/coreness.media`), the platform's settings row and the
 * credential store's description; the writes are the platform's own: `settings.mutate` with the revision
 * last read for the two enable flags and the two model lists, `credentials.set` / `unset` for the key —
 * always read back before a press claims it landed. Nothing is optimistic: a control reports the row last
 * read, and a failed write leaves it there while the strip says `Not saved` and the reason goes to the
 * console through the kit.
 *
 * The session keeps what it last read in `lastRead`: entering the section again paints that picture at
 * once and refreshes behind it, and only a session that has read nothing yet draws the first-paint frames.
 * A press's word lives in the card's fixed answer strip and never adds or removes a line; the only
 * sentences that come and go are the section's read conditions (a failed route or settings read, an absent
 * or read-only row, an unread key state), which stand in one block under the section's intro. A live-list
 * failure with a key stored leaves that block alone and says so in the API key card's answer strip; with no
 * key stored it is not a condition at all — the grey dot and the empty field speak.
 */
window.__ModuleLoader__.load({
  id: '@coreness/ui',
  chunk: 'client.media.js',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    const PACKAGE = '@coreness/ui';
    /** The seat the page declares for the sections of the plugins that come later. */
    const SEAT = 'coreness.section';
    /** The rail row's own id inside that seat. */
    const ID = 'media';
    /** The locale namespace of the section's words. */
    const NS = 'coreness.media';
    /** The media host's read-only route: the namespace, the credential reference and the models. */
    const ROUTE = '/api/coreness.media';
    const STYLE_ID = 'coreness-ui-media-style';
    /** The module id the sheet is marked with, as the host marks its own (`data-plugin-css`). */
    const STYLE_TAG = '@coreness/ui/client.media.js';

    /* The section's own words. One namespace, one dictionary; the rail row's label is a thunk so it
       follows the language without a re-registration. Every state the section can answer with has words
       here: the strip's two press words, its short live-list word, the two generation rows, the section's
       read conditions, and the longer reasons that go to the console's door only. No price, family,
       capability or live-list count has a word here: the interface does not show them. */
    const EN = {
      section: 'Media',
      caption: 'Generate and edit images and video with QwenCloud. Choose the key and the models the agent may use.',
      'key.title': 'API key',
      'key.label': 'QwenCloud Token Plan key',
      'key.placeholder': 'Paste the API key',
      'key.save': 'Save key',
      'key.saving': 'Saving…',
      'key.clear': 'Clear key',
      'key.clearing': 'Clearing…',
      'images.title': 'Images',
      'images.enable': 'Image generation',
      'images.hint': 'Let the agent generate and edit images with the selected models.',
      'images.add': 'Add image model',
      'images.model': 'Image model',
      'video.title': 'Video',
      'video.enable': 'Video generation',
      'video.hint': 'Let the agent create videos from text, a first frame or reference images with the selected models.',
      'video.add': 'Add video model',
      'video.model': 'Video model',
      'model.pick': 'Choose a model',
      'model.remove': 'Remove',
      'state.saved': 'Saved',
      'state.notSaved': 'Not saved',
      'route.unreachable': 'The media route could not be reached.',
      'route.read': 'The media route could not be read.',
      'settings.read': 'The Media settings could not be read.',
      'settings.absent': 'The Media settings row is not present in this profile, so Media cannot be changed here.',
      'settings.readonly': 'The Media settings are read-only here, so nothing can be changed from this page.',
      'key.unread': 'The API key state could not be read.',
      'key.noRef': 'The media route named no credential reference.',
      'key.fault': 'The API key was not changed — {reason}',
      'key.notStored': 'The credential store accepted the key but reports it is not set.',
      'key.stillSet': 'The credential store still reports a key is set.',
      'key.readbackFailed': 'The API key state could not be read back after the change.',
      'live.unavailable': 'Live list unavailable',
      'live.noReason': 'the host gave no reason',
      'fault.write': 'The write did not go through',
      'fault.conflict': 'The settings row changed elsewhere; the write was refused and the row was read again.',
    };

    /* The section's own rules, and only the layout of its rows: the card title's growing room with the
       dot beside it, the key's action row, a model row's picker-and-Remove pair, the read-condition block
       under the section's intro, and the first paint's bars. No type pair, weight, colour or shared
       control rule is declared here. */
    const CSS = `
.coreness-media-grow{flex:1 1 auto;display:flex;align-items:center;gap:10px;min-width:0}
.coreness-media-actions{align-items:center;gap:8px;display:flex}
.coreness-media-row{align-items:center;gap:8px;display:flex;min-width:0}
.coreness-media-row > .coreness-picker{flex:1 1 auto;min-width:0}
.coreness-media-row > .coreness-button{flex:none}
.coreness-media-conditions{flex-direction:column;gap:4px;display:flex;margin-top:12px}
.coreness-media-skeleton{background:var(--dsw-alias-bg-skeleton,var(--dsw-alias-interactive-bg-hover));border-color:transparent;border-radius:var(--dsw-radius-xs);color:transparent}
.coreness-media-line{height:22px;width:220px}
.coreness-media-skeleton.coreness-button{width:120px}
`;

    let t = (key) => key;

    /** The message of a thrown value. */
    const reasonOf = (error) => (error instanceof Error ? error.message : String(error));

    /** The host's error as one sentence: its message when it carried one, else its code, else the fallback. */
    function errorText(error, fallback) {
      const message = typeof error?.message === 'string' && error.message !== '' ? error.message : null;
      const code = typeof error?.code === 'string' && error.code !== '' ? error.code : null;
      return message ?? code ?? fallback;
    }

    /** Whether the host's live-list answer is a success. */
    function liveGood(live) {
      return live !== null && typeof live === 'object' && live.ok === true;
    }

    /** The host's sentence for a failed live list, or the fallback when it gave none. */
    function liveReasonOf(live, fallback) {
      return live !== null && typeof live === 'object' && typeof live.error === 'string' && live.error !== '' ? live.error : fallback;
    }

    /** A model list from a settings value: non-empty trimmed ids, in order, once each. */
    function idsOf(value) {
      if (!Array.isArray(value)) return [];
      const out = [];
      const seen = new Set();
      for (const one of value) {
        if (typeof one !== 'string') continue;
        const id = one.trim();
        if (id === '' || seen.has(id)) continue;
        seen.add(id);
        out.push(id);
      }
      return out;
    }

    /** The section's sheet: put in once, put back where a re-mount of the plugin may have taken it. */
    function ensureStyles() {
      if (document.getElementById(STYLE_ID) !== null) return;
      const style = document.createElement('style');
      style.id = STYLE_ID;
      style.setAttribute('data-plugin', PACKAGE);
      style.setAttribute('data-plugin-css', STYLE_TAG);
      style.textContent = CSS;
      document.head.appendChild(style);
    }

    function useStyles() {
      React.useEffect(() => {
        let stands = true;
        const put = () => {
          if (stands) ensureStyles();
        };
        put();
        const watcher = new MutationObserver(put);
        watcher.observe(document.head, { childList: true });
        return () => {
          stands = false;
          watcher.disconnect();
        };
      }, []);
    }

    /**
     * The media route's picture. A transport failure carries the section's sentence and the raw browser
     * error into the reason the console's door gets; a refusal is read from the payload, never guessed from
     * a status, because the route answers `{ok:false, error}` with HTTP 200.
     */
    async function getRoute() {
      let answer;
      try {
        answer = await fetch(ROUTE, { method: 'GET' });
      } catch (error) {
        throw new Error(`${t('route.unreachable')} (${reasonOf(error)})`);
      }
      if (!answer.ok) throw new Error(`${ROUTE} answered ${answer.status} ${answer.statusText}`);
      let payload;
      try {
        payload = await answer.json();
      } catch (error) {
        throw new Error(`${ROUTE} answered no JSON`);
      }
      if (payload?.ok !== true) throw new Error(errorText(payload?.error, `${ROUTE} refused the read`));
      return payload.value;
    }

    /**
     * The Media row in the platform's settings mirror: absent when the composition addresses none, or the
     * five fields the page draws with the revision a write travels with, and whether this profile may write.
     */
    async function getSettings(remote, ns) {
      const described = await remote.settings.describe();
      if (!described.ok) throw new Error(errorText(described.error, 'the settings service refused the read'));
      const rows = Array.isArray(described.value?.namespaces) ? described.value.namespaces : [];
      const row = rows.find((one) => one.ns === ns);
      if (row === undefined) return { absent: true };
      return {
        absent: false,
        writable: described.value?.writable === true,
        row: {
          ns: typeof row.ns === 'string' && row.ns !== '' ? row.ns : ns,
          revision: typeof row.revision === 'number' ? row.revision : 0,
          imageEnabled: row.value?.imageEnabled === true,
          videoEnabled: row.value?.videoEnabled === true,
          imageModels: idsOf(row.value?.imageModels),
          videoModels: idsOf(row.value?.videoModels),
        },
      };
    }

    /** Whether the credential store holds the reference and may be written from here; never the value. */
    async function getCredential(remote, ref) {
      const described = await remote.credentials.describe([ref]);
      if (!described.ok) throw new Error(errorText(described.error, 'the credential store refused the read'));
      const hit = described.value?.[ref];
      return { configured: hit?.configured === true, writable: hit?.writable === true };
    }

    /** One settings write with the revision last read; a conflict says so in the page's own words. */
    async function mutateSettings(remote, ns, ops, revision) {
      const written = await remote.settings.mutate(ns, ops, revision);
      if (!written.ok) {
        if (written.error?.code === 'settings/conflict') throw new Error(t('fault.conflict'));
        const message = typeof written.error?.message === 'string' && written.error.message !== ''
          ? written.error.message
          : typeof written.error?.code === 'string' && written.error.code !== '' ? written.error.code : '';
        throw new Error(message === '' ? t('fault.write') : `${t('fault.write')} — ${message}`);
      }
      return written.value;
    }

    /**
     * The row as the mutate answer carries it, with the values last read standing for anything the answer
     * is silent about. A field the answer names takes its value; a missing one is not guessed.
     */
    function rowFromView(view, fallback) {
      const value = view !== null && typeof view === 'object' && view.value !== null && typeof view.value === 'object' ? view.value : null;
      const pick = (field) => (value !== null && Object.prototype.hasOwnProperty.call(value, field) ? value[field] : fallback[field]);
      return {
        ns: typeof view?.ns === 'string' && view.ns !== '' ? view.ns : fallback.ns,
        revision: typeof view?.revision === 'number' ? view.revision : fallback.revision,
        imageEnabled: pick('imageEnabled') === true,
        videoEnabled: pick('videoEnabled') === true,
        imageModels: idsOf(pick('imageModels')),
        videoModels: idsOf(pick('videoModels')),
      };
    }

    /** The card head's answer strip: the page's room, drawn always and empty while nothing is said. */
    function answerStrip(note) {
      return h('span', {
        key: 'answer',
        className: 'coreness-answer',
        'data-tone': note === null ? undefined : note.tone,
        role: 'status',
        'aria-live': 'polite',
      }, note === null ? '' : note.text);
    }

    /** One read-condition line of the section: a word the read's own state says, never a press's answer. */
    function conditionLine(key, text, tone = null) {
      return h('p', {
        key,
        className: 'coreness-dim' + (tone === 'fault' ? ' coreness-tone-fault' : ''),
        'data-tone': tone === null ? undefined : tone,
      }, text);
    }

    /** The section's lifetime over the doors it reads, the notes it holds and the revision it writes with. */
    function create({ ctx, hold, kit, picker }) {
      const NOTE_HOLD_MS = hold.NOTE_HOLD_MS;
      /** The console's one door is the kit's: a press's reason and a read's technical reason go there. */
      const say = (subject, reason) => kit.statusDetail(subject, reason);

      /* Which read is the newest. The section has one instance on the page and the chunks carry no
         `useRef` at module level, so the tickets live beside the component: an answer that is no longer the
         newest does not publish, and a stale read never overwrites a newer one. */
      let routeTicket = 0;
      let settingsTicket = 0;
      let credentialTicket = 0;

      /**
       * What this section last read, and the moment it read it.
       *
       * The browser half is materialised once per application session, so a section that is left and entered
       * again has this beside it — the same place the read tickets live and for the same reason. A mount
       * paints it at once and the read corrects it behind; only a session's first mount — which has nothing
       * to paint — keeps the honest first-paint frames. It holds the read's own picture: the route, the
       * settings row, the credential description and the read conditions that came with them. It never holds
       * the visit's own state — the key draft, an open model draft row, a busy press or a press word.
       */
      let lastRead = null;

      /** The state a mount starts from: the last picture when one stands, and the first-paint frames when none does. */
      const startState = () => (lastRead === null
        ? {
            status: 'loading',
            route: null, settings: null, settingsAbsent: false, settingsWritable: false,
            credential: null, credentialNoRef: false,
            routeKeyConfigured: null,
            readFailed: { route: false, settings: false, credential: false },
            keyDraft: '', busy: null,
            drafts: { image: false, video: false },
            keyNote: null, imageNote: null, videoNote: null,
          }
        : {
            ...lastRead,
            readFailed: { ...lastRead.readFailed },
            status: 'ready',
            keyDraft: '', busy: null,
            drafts: { image: false, video: false },
            keyNote: null, imageNote: null, videoNote: null,
          });

      const noteFieldOf = (card) => (card === 'key' ? 'keyNote' : card === 'image' ? 'imageNote' : 'videoNote');
      const subjectOf = (card) => t(card === 'key' ? 'key.title' : card === 'image' ? 'images.title' : 'video.title');

      function MediaSection() {
        useStyles();
        /* The dot beside the key card's title is the kit's status surface; its sheet comes with its hold. */
        kit.useStatusStyles();
        const [state, setState] = React.useState(startState);
        const stateRef = React.useRef(state);
        stateRef.current = state;
        const mounted = React.useRef(true);
        const timers = React.useRef({});

        /* A press word lives for the page's hold and then goes; a new press in the same card replaces the old
           timer without leaving one behind. */
        const clearHold = React.useCallback((key) => {
          if (timers.current[key] !== undefined) {
            clearTimeout(timers.current[key]);
            delete timers.current[key];
          }
        }, []);
        const armHold = React.useCallback((key) => {
          clearHold(key);
          timers.current[key] = setTimeout(() => {
            delete timers.current[key];
            if (mounted.current) setState((now) => ({ ...now, [key]: null }));
          }, NOTE_HOLD_MS);
        }, [clearHold]);

        /** The Media row alone, re-read. The settings document's announcements answer what the row holds; the
            route is not asked here because the row does not change the live model list. */
        const refreshSettings = React.useCallback(async () => {
          const current = stateRef.current;
          const route = current.route;
          const ns = route !== null && typeof route.ns === 'string' && route.ns !== '' ? route.ns : null;
          if (ns === null) {
            if (mounted.current && route !== null) {
              setState((now) => ({
                ...now, settings: null, settingsAbsent: true, settingsWritable: false,
                readFailed: { ...now.readFailed, settings: false },
              }));
            }
            return;
          }
          const mine = ++settingsTicket;
          try {
            const got = await getSettings(ctx.remote, ns);
            if (!mounted.current || settingsTicket !== mine) return;
            if (got.absent) {
              setState((now) => ({
                ...now, settings: null, settingsAbsent: true, settingsWritable: false,
                readFailed: { ...now.readFailed, settings: false },
              }));
              return;
            }
            setState((now) => ({
              ...now,
              settings: got.row,
              settingsAbsent: false,
              settingsWritable: got.writable,
              readFailed: { ...now.readFailed, settings: false },
            }));
          } catch (error) {
            if (!mounted.current || settingsTicket !== mine) return;
            say(t('section'), reasonOf(error));
            setState((now) => ({ ...now, readFailed: { ...now.readFailed, settings: true } }));
          }
        }, []);

        /** The credential store's answer about the reference, re-read after every key press and event. */
        const refreshCredential = React.useCallback(async (ref) => {
          if (typeof ref !== 'string' || ref === '') return null;
          const mine = ++credentialTicket;
          try {
            const credential = await getCredential(ctx.remote, ref);
            if (mounted.current && credentialTicket === mine) {
              setState((now) => ({
                ...now, credential, credentialNoRef: false,
                readFailed: { ...now.readFailed, credential: false },
              }));
            }
            return credential;
          } catch (error) {
            if (mounted.current && credentialTicket === mine) {
              say(t('key.title'), reasonOf(error));
              setState((now) => ({ ...now, readFailed: { ...now.readFailed, credential: true } }));
            }
            return null;
          }
        }, []);

        /**
         * The whole picture: the route first (it owns the namespace and the reference), then the settings
         * row and the credential state over that answer. Every read takes a ticket; a stale answer never
         * publishes. The route is published only with the two reads settled, so the cards draw one coherent
         * picture rather than half of one; a failed route leaves the picture last read standing.
         */
        const reload = React.useCallback(async () => {
          const mine = ++routeTicket;
          let route;
          try {
            route = await getRoute();
          } catch (error) {
            if (mounted.current && routeTicket === mine) {
              say(t('section'), reasonOf(error));
              setState((now) => ({ ...now, status: 'ready', readFailed: { ...now.readFailed, route: true } }));
            }
            return;
          }
          if (!mounted.current || routeTicket !== mine) return;
          const ns = typeof route.ns === 'string' && route.ns !== '' ? route.ns : null;
          const ref = typeof route.ref === 'string' ? route.ref : '';
          const st = ++settingsTicket;
          const ct = ++credentialTicket;
          const settingsRead = (async () => {
            if (ns === null) return { kind: 'absent' };
            try {
              const got = await getSettings(ctx.remote, ns);
              return got.absent ? { kind: 'absent' } : { kind: 'ok', row: got.row, writable: got.writable };
            } catch (error) {
              return { kind: 'failed', reason: reasonOf(error) };
            }
          })();
          const credentialRead = (async () => {
            if (ref === '') return { kind: 'noref' };
            try {
              return { kind: 'ok', credential: await getCredential(ctx.remote, ref) };
            } catch (error) {
              return { kind: 'failed', reason: reasonOf(error) };
            }
          })();
          const [settingsGot, credentialGot] = await Promise.all([settingsRead, credentialRead]);
          if (!mounted.current || routeTicket !== mine) return;
          const settingsCurrent = settingsTicket === st;
          const credentialCurrent = credentialTicket === ct;
          if (settingsCurrent && settingsGot.kind === 'failed') say(t('section'), settingsGot.reason);
          if (credentialCurrent) {
            if (credentialGot.kind === 'failed') say(t('key.title'), credentialGot.reason);
            else if (credentialGot.kind === 'noref') say(t('key.title'), t('key.noRef'));
            else if (!liveGood(route.live) && credentialGot.credential.configured === true) {
              say(t('key.title'), liveReasonOf(route.live, t('live.noReason')));
            }
          }
          setState((now) => {
            const next = {
              ...now,
              status: 'ready',
              route,
              routeKeyConfigured: credentialCurrent && credentialGot.kind === 'ok' ? credentialGot.credential.configured === true : null,
              readFailed: { ...now.readFailed, route: false },
            };
            if (settingsCurrent) {
              if (settingsGot.kind === 'ok') {
                next.settings = settingsGot.row;
                next.settingsAbsent = false;
                next.settingsWritable = settingsGot.writable;
                next.readFailed = { ...next.readFailed, settings: false };
              } else if (settingsGot.kind === 'absent') {
                next.settings = null;
                next.settingsAbsent = true;
                next.settingsWritable = false;
                next.readFailed = { ...next.readFailed, settings: false };
              } else {
                next.settingsAbsent = false;
                next.readFailed = { ...next.readFailed, settings: true };
              }
            }
            if (credentialCurrent) {
              if (credentialGot.kind === 'ok') {
                next.credential = credentialGot.credential;
                next.credentialNoRef = false;
                next.readFailed = { ...next.readFailed, credential: false };
              } else if (credentialGot.kind === 'noref') {
                next.credentialNoRef = true;
                next.readFailed = { ...next.readFailed, credential: true };
              } else {
                next.credentialNoRef = false;
                next.readFailed = { ...next.readFailed, credential: true };
              }
            }
            return next;
          });
        }, []);

        /* The section's lifetime: every pending answer is dropped at unmount and its press-word timers go. */
        React.useEffect(() => {
          mounted.current = true;
          return () => {
            mounted.current = false;
            for (const timer of Object.values(timers.current)) clearTimeout(timer);
            timers.current = {};
          };
        }, []);

        /* The session's memory follows every settled read; never a press word, a draft row or a busy press. */
        React.useEffect(() => {
          if (state.status !== 'ready') return;
          lastRead = {
            route: state.route,
            routeKeyConfigured: state.routeKeyConfigured,
            settings: state.settings,
            settingsAbsent: state.settingsAbsent,
            settingsWritable: state.settingsWritable,
            credential: state.credential,
            credentialNoRef: state.credentialNoRef,
            readFailed: { ...state.readFailed },
          };
        }, [state.status, state.route, state.settings, state.settingsAbsent, state.settingsWritable, state.credential, state.credentialNoRef, state.readFailed]);

        /* The first read and the announcements that move each half: the settings document moves the row,
           the credential store moves the reference, and a reset connection starts the whole picture again. */
        React.useEffect(() => {
          const reread = () => {
            if (stateRef.current.route === null) void reload();
            else void refreshSettings();
          };
          const all = () => { void reload(); };
          const disposers = [];
          disposers.push(ctx.remote.$on('settings/document-updated', reread));
          disposers.push(ctx.remote.$on('credentials/reference-updated', all));
          const offReset = ctx.on('connection/reset', all);
          void reload();
          return () => {
            for (const dispose of disposers) if (typeof dispose === 'function') dispose();
            if (typeof offReset === 'function') offReset();
          };
        }, []);

        /**
         * One settings field written with the revision last read. A landed write takes the row the mutate
         * answer carries and re-reads it; a refused write leaves the controls on the row last read, puts
         * `Not saved` in the card's strip, sends the reason to the console's door, and re-reads the row so a
         * conflict shows what stands. A draft row closes with the list it became; on a refusal it stays open
         * and empty so the reader can pick again without the row count moving.
         */
        const writeSettings = async (field, value, card, fromDraft = false) => {
          const current = stateRef.current;
          const settings = current.settings;
          if (settings === null || current.settingsAbsent || current.settingsWritable !== true || current.busy !== null) return;
          const noteField = noteFieldOf(card);
          clearHold(noteField);
          setState((now) => ({ ...now, busy: field, [noteField]: null }));
          try {
            const view = await mutateSettings(ctx.remote, settings.ns, [{ op: 'set', path: [field], value }], settings.revision);
            if (!mounted.current) return;
            setState((now) => {
              const next = {
                ...now,
                settings: rowFromView(view, settings),
                settingsAbsent: false,
                readFailed: { ...now.readFailed, settings: false },
                busy: null,
                [noteField]: { tone: 'done', text: t('state.saved') },
              };
              if (fromDraft) next.drafts = { ...now.drafts, [card]: false };
              return next;
            });
            armHold(noteField);
            void refreshSettings();
          } catch (error) {
            if (!mounted.current) return;
            say(subjectOf(card), reasonOf(error));
            setState((now) => ({ ...now, busy: null, [noteField]: { tone: 'fault', text: t('state.notSaved') } }));
            armHold(noteField);
            void refreshSettings();
          }
        };

        /** The enable checkbox writes its own flag; the model list beside it is never cleared by it. */
        const toggleKind = (kind, checked) => {
          const field = kind === 'image' ? 'imageEnabled' : 'videoEnabled';
          if (stateRef.current.settings === null || stateRef.current.settings[field] === checked) return;
          void writeSettings(field, checked, kind);
        };

        /** Choosing another model in a chosen row replaces that row's id and keeps the list's order. */
        const changeModel = (kind, index, nextId) => {
          const current = stateRef.current;
          const settings = current.settings;
          if (settings === null || current.busy !== null || typeof nextId !== 'string' || nextId === '') return;
          const field = kind === 'image' ? 'imageModels' : 'videoModels';
          const list = settings[field];
          if (index < 0 || index >= list.length || list[index] === nextId || list.includes(nextId)) return;
          void writeSettings(field, list.map((one, at) => (at === index ? nextId : one)), kind);
        };

        /** The Remove press of a chosen row writes the list without that row. */
        const removeModel = (kind, index) => {
          const current = stateRef.current;
          const settings = current.settings;
          if (settings === null || current.busy !== null) return;
          const field = kind === 'image' ? 'imageModels' : 'videoModels';
          const list = settings[field];
          if (index < 0 || index >= list.length) return;
          void writeSettings(field, list.filter((_, at) => at !== index), kind);
        };

        /** Add opens a local empty draft row; nothing is written until its picker chooses a model. */
        const addDraft = (kind) => {
          const current = stateRef.current;
          if (current.drafts[kind] || current.busy !== null) return;
          if (current.settings === null || current.settingsAbsent || current.settingsWritable !== true) return;
          const noteField = noteFieldOf(kind);
          clearHold(noteField);
          setState((now) => ({ ...now, [noteField]: null, drafts: { ...now.drafts, [kind]: true } }));
        };

        /** Removing an empty draft row writes nothing; it was never a value of the row. */
        const removeDraft = (kind) => {
          if (stateRef.current.busy !== null) return;
          const noteField = noteFieldOf(kind);
          clearHold(noteField);
          setState((now) => ({ ...now, [noteField]: null, drafts: { ...now.drafts, [kind]: false } }));
        };

        /** Choosing a model in the draft row appends it to the list and closes the draft with that write. */
        const chooseDraft = (kind, nextId) => {
          const current = stateRef.current;
          const settings = current.settings;
          if (settings === null || current.busy !== null || current.drafts[kind] !== true) return;
          if (typeof nextId !== 'string' || nextId === '') return;
          const field = kind === 'image' ? 'imageModels' : 'videoModels';
          const list = settings[field];
          if (list.includes(nextId)) return;
          void writeSettings(field, [...list, nextId], kind, true);
        };

        /** Typing drops the last press's word: the card speaks about the value being written only. */
        const editKey = (value) => {
          clearHold('keyNote');
          setState((now) => ({ ...now, keyDraft: value, keyNote: null }));
        };

        /**
         * Save key: the store's set, then the state read back through `describe` before the press claims
         * anything landed. The field clears once the store took the value; a store that answered without an
         * error and still reports the key unset is `Not saved`. The route is read again — the live list
         * follows the key.
         */
        const saveKey = async () => {
          const current = stateRef.current;
          const route = current.route;
          const value = current.keyDraft.trim();
          if (route === null || value === '' || current.busy !== null) return;
          const ref = typeof route.ref === 'string' ? route.ref : '';
          if (ref === '' || current.credential === null || current.credential.writable !== true || current.readFailed.credential) return;
          clearHold('keyNote');
          setState((now) => ({ ...now, busy: 'key-save', keyNote: null }));
          try {
            const written = await ctx.remote.credentials.set(ref, value);
            if (!written.ok) throw new Error(errorText(written.error, 'the credential store refused the value'));
          } catch (error) {
            if (!mounted.current) return;
            say(t('key.title'), t('key.fault', { reason: reasonOf(error) }));
            setState((now) => ({ ...now, busy: null, keyNote: { tone: 'fault', text: t('state.notSaved') } }));
            armHold('keyNote');
            void refreshCredential(ref);
            return;
          }
          if (!mounted.current) return;
          setState((now) => ({ ...now, keyDraft: '' }));
          const after = await refreshCredential(ref);
          if (!mounted.current) return;
          if (after === null || after.configured !== true) {
            say(t('key.title'), after === null ? t('key.readbackFailed') : t('key.notStored'));
            setState((now) => ({ ...now, busy: null, keyNote: { tone: 'fault', text: t('state.notSaved') } }));
            armHold('keyNote');
            void reload();
            return;
          }
          setState((now) => ({ ...now, busy: null, keyNote: { tone: 'done', text: t('state.saved') } }));
          armHold('keyNote');
          void reload();
        };

        /**
         * Clear key: the store's unset, read back the same way — the key is gone only when the store says it
         * is not configured, and the route is read again because the live list may turn unavailable without it.
         */
        const clearKey = async () => {
          const current = stateRef.current;
          const route = current.route;
          if (route === null || current.busy !== null) return;
          const ref = typeof route.ref === 'string' ? route.ref : '';
          if (ref === '' || current.credential === null || current.credential.configured !== true || current.credential.writable !== true || current.readFailed.credential) return;
          clearHold('keyNote');
          setState((now) => ({ ...now, busy: 'key-clear', keyNote: null }));
          try {
            const cleared = await ctx.remote.credentials.unset(ref);
            if (!cleared.ok) throw new Error(errorText(cleared.error, 'the credential store refused the clear'));
          } catch (error) {
            if (!mounted.current) return;
            say(t('key.title'), t('key.fault', { reason: reasonOf(error) }));
            setState((now) => ({ ...now, busy: null, keyNote: { tone: 'fault', text: t('state.notSaved') } }));
            armHold('keyNote');
            void refreshCredential(ref);
            return;
          }
          if (!mounted.current) return;
          const after = await refreshCredential(ref);
          if (!mounted.current) return;
          if (after === null || after.configured === true) {
            say(t('key.title'), after === null ? t('key.readbackFailed') : t('key.stillSet'));
            setState((now) => ({ ...now, busy: null, keyNote: { tone: 'fault', text: t('state.notSaved') } }));
            armHold('keyNote');
            void reload();
            return;
          }
          setState((now) => ({ ...now, busy: null, keyNote: { tone: 'done', text: t('state.saved') } }));
          armHold('keyNote');
          void reload();
        };

        const route = state.route;
        const routeReady = route !== null;
        const settings = state.settings;
        const settingsEditable = settings !== null && state.settingsAbsent !== true && state.settingsWritable === true && state.busy === null;
        const credential = state.credential;
        const credentialUsable = routeReady && credential !== null && credential.writable === true && state.readFailed.credential !== true;
        const keyControlsEditable = credentialUsable && state.busy === null;
        const keyConfigured = credential !== null && credential.configured === true;
        /* A live-list failure speaks only for the credential its route was read beside: after a key save or
           clear the previous route's live answer cannot stand in for the new credential while the next read
           is still in flight. */
        const liveUnavailable = routeReady && keyConfigured && state.routeKeyConfigured === true
          && state.readFailed.credential !== true
          && !liveGood(route.live);
        const liveNote = liveUnavailable ? { tone: 'fault', text: t('live.unavailable') } : null;
        const imageIds = settings !== null ? settings.imageModels : [];
        const videoIds = settings !== null ? settings.videoModels : [];
        const imageEnabled = settings !== null && settings.imageEnabled === true;
        const videoEnabled = settings !== null && settings.videoEnabled === true;

        const keyMark = state.readFailed.credential
          ? 'unread'
          : credential === null
            ? (state.readFailed.route ? 'unread' : 'loading')
            : credential.configured === true ? 'set' : 'unset';

        /* The ids the route offers for one kind: models of that kind, in route order, once each and with
           no price, family or capability carried across. A chosen id the route no longer lists stays a
           row of its own and an option of its own picker; what other rows hold is never offered again. */
        const modelsOf = (kind) => {
          const models = routeReady && Array.isArray(route.models) ? route.models : [];
          const out = [];
          const seen = new Set();
          for (const model of models) {
            if (model === null || typeof model !== 'object' || model.kind !== kind) continue;
            const id = typeof model.id === 'string' ? model.id.trim() : '';
            if (id === '' || seen.has(id)) continue;
            seen.add(id);
            out.push(id);
          }
          return out;
        };
        const optionsFor = (kind, currentId, selected) => {
          const taken = new Set(selected.filter((id) => id !== currentId));
          const out = [];
          const seen = new Set();
          const push = (id) => {
            if (id === '' || seen.has(id) || taken.has(id)) return;
            seen.add(id);
            out.push({ value: id, words: id });
          };
          for (const id of modelsOf(kind)) push(id);
          push(currentId);
          return out;
        };

        const rowsFor = (kind) => {
          const ids = kind === 'image' ? imageIds : videoIds;
          const rows = ids.map((id, index) => h('li', {
            key: `${kind}:${index}:${id}`,
            className: 'coreness-media-row',
            'data-model': id,
            'data-index': String(index),
          }, [
            h(picker.IdPicker, {
              key: 'picker',
              name: `media-${kind}-${index}`,
              value: id,
              options: optionsFor(kind, id, ids),
              'aria-label': t(kind === 'image' ? 'images.model' : 'video.model'),
              placeholder: t('model.pick'),
              disabled: !settingsEditable,
              onChoose: (next) => changeModel(kind, index, next),
            }),
            h('button', {
              key: 'remove',
              type: 'button',
              className: 'coreness-button',
              disabled: !settingsEditable,
              onClick: () => removeModel(kind, index),
            }, t('model.remove')),
          ]));
          if (state.drafts[kind] === true) {
            rows.push(h('li', {
              key: `${kind}:draft`,
              className: 'coreness-media-row',
              'data-draft': kind,
            }, [
              h(picker.IdPicker, {
                key: 'picker',
                name: `media-${kind}-draft`,
                value: '',
                options: optionsFor(kind, '', ids),
                'aria-label': t(kind === 'image' ? 'images.model' : 'video.model'),
                placeholder: t('model.pick'),
                disabled: !settingsEditable,
                onChoose: (next) => chooseDraft(kind, next),
              }),
              h('button', {
                key: 'remove',
                type: 'button',
                className: 'coreness-button',
                disabled: state.busy !== null,
                onClick: () => removeDraft(kind),
              }, t('model.remove')),
            ]));
          }
          return rows;
        };

        const kindCard = (kind) => {
          const isImage = kind === 'image';
          const enabled = isImage ? imageEnabled : videoEnabled;
          const ids = isImage ? imageIds : videoIds;
          const noteField = isImage ? 'imageNote' : 'videoNote';
          const note = state[noteField];
          const canAdd = settingsEditable && state.drafts[kind] !== true && optionsFor(kind, '', ids).length > 0;
          return h('li', { key: kind, className: 'coreness-card-box', 'data-card': kind }, [
            h('div', { key: 'head', className: 'coreness-card-head' }, [
              h('h4', { key: 'title', className: 'coreness-sectionTitle coreness-media-grow' }, t(isImage ? 'images.title' : 'video.title')),
              answerStrip(note),
            ]),
            h('div', { key: 'body', className: 'coreness-card-body' }, [
              h('label', { key: 'check', className: 'coreness-check' }, [
                h('input', {
                  key: 'box',
                  type: 'checkbox',
                  'data-media-enable': kind,
                  checked: enabled,
                  disabled: !settingsEditable,
                  onChange: (event) => toggleKind(kind, event.target.checked),
                }),
                h('span', { key: 'word' }, t(isImage ? 'images.enable' : 'video.enable')),
              ]),
              h('p', { key: 'hint', className: 'coreness-dim' }, t(isImage ? 'images.hint' : 'video.hint')),
              h('div', { key: 'models' }, [
                h('ul', { key: 'rows', className: 'coreness-list' }, rowsFor(kind)),
                h('div', { key: 'add', className: 'coreness-addRow' }, h('button', {
                  key: 'addRow',
                  type: 'button',
                  'data-media-add': kind,
                  className: 'coreness-add coreness-button',
                  disabled: !canAdd,
                  onClick: () => addDraft(kind),
                }, t(isImage ? 'images.add' : 'video.add'))),
              ]),
            ]),
          ]);
        };

        const keyCard = h('li', { key: 'key', className: 'coreness-card-box', 'data-card': 'key' }, [
          h('div', { key: 'head', className: 'coreness-card-head' }, [
            h('h4', { key: 'title', className: 'coreness-sectionTitle coreness-media-grow' }, [
              t('key.title'),
              kit.statusMark(keyMark, { key: 'mark', subject: t('key.title') }),
            ]),
            answerStrip(state.keyNote ?? liveNote),
          ]),
          h('div', { key: 'body', className: 'coreness-card-body' }, [
            h('div', { key: 'field', className: 'coreness-field' }, [
              h('label', { key: 'label', className: 'coreness-fieldLabel' }, t('key.label')),
              h('input', {
                key: 'input',
                className: 'coreness-field coreness-field-box',
                type: 'password',
                value: state.keyDraft,
                disabled: !keyControlsEditable,
                placeholder: t('key.placeholder'),
                autoComplete: 'off',
                'aria-label': t('key.label'),
                onChange: (event) => editKey(event.target.value),
              }),
            ]),
            h('div', { key: 'actions', className: 'coreness-media-actions' }, [
              /* An empty field is not a write, so the button is off rather than ready to say so. */
              h('button', {
                key: 'save',
                type: 'button',
                className: 'coreness-button',
                'data-tone': 'primary',
                disabled: !keyControlsEditable || state.keyDraft.trim() === '',
                onClick: () => { void saveKey(); },
              }, state.busy === 'key-save' ? t('key.saving') : t('key.save')),
              /* Clear is always on the card; it is off while no key is stored. */
              h('button', {
                key: 'clear',
                type: 'button',
                className: 'coreness-button',
                disabled: !keyControlsEditable || !keyConfigured,
                onClick: () => { void clearKey(); },
              }, state.busy === 'key-clear' ? t('key.clearing') : t('key.clear')),
            ]),
          ]),
        ]);

        /* The first paint: the read is a round trip, and the section stands in the shape the answer will
           take before it lands — the three card frames, the permanent sentences and a bar where the read's
           own content will go. A bar wears the class of the part it stands for, so its box is that part's
           own rule; the bars do not pulse. No control is drawn here: nothing can be pressed before the read. */
        if (state.status === 'loading') {
          const kindSkeleton = (kind) => {
            const isImage = kind === 'image';
            return h('li', { key: kind, className: 'coreness-card-box', 'data-card': kind }, [
              h('div', { key: 'head', className: 'coreness-card-head' }, [
                h('h4', { key: 'title', className: 'coreness-sectionTitle coreness-media-grow' }, t(isImage ? 'images.title' : 'video.title')),
                answerStrip(null),
              ]),
              h('div', { key: 'body', className: 'coreness-card-body' }, [
                h('div', { key: 'check', className: 'coreness-media-skeleton coreness-media-line', 'data-skeleton': `${kind}-check` }, '\u00a0'),
                h('p', { key: 'hint', className: 'coreness-dim' }, t(isImage ? 'images.hint' : 'video.hint')),
                h('div', { key: 'models' }, [
                  h('ul', { key: 'rows', className: 'coreness-list' }),
                  h('div', { key: 'add', className: 'coreness-addRow' }, h('div', {
                    key: 'addRow',
                    className: 'coreness-media-skeleton coreness-button coreness-add',
                    'data-skeleton': `${kind}-add`,
                  }, '\u00a0')),
                ]),
              ]),
            ]);
          };
          return h('div', { className: 'coreness-still coreness-sectionBody', 'data-state': 'reading' }, [
            h('div', { key: 'head', className: 'coreness-sectionHead' }, [
              h('h4', { key: 'title', className: 'coreness-sectionTitle' }, t('section')),
            ]),
            h('p', { key: 'intro', className: 'coreness-sectionIntro' }, t('caption')),
            h('ul', { key: 'cards', className: 'coreness-list coreness-card-list' }, [
              h('li', { key: 'key', className: 'coreness-card-box', 'data-card': 'key' }, [
                h('div', { key: 'head', className: 'coreness-card-head' }, [
                  h('h4', { key: 'title', className: 'coreness-sectionTitle coreness-media-grow' }, [
                    t('key.title'),
                    kit.statusMark('loading', { key: 'mark', subject: t('key.title') }),
                  ]),
                  answerStrip(null),
                ]),
                h('div', { key: 'body', className: 'coreness-card-body' }, [
                  h('div', { key: 'field', className: 'coreness-field' }, [
                    h('label', { key: 'label', className: 'coreness-fieldLabel' }, t('key.label')),
                    h('div', {
                      key: 'input',
                      className: 'coreness-media-skeleton coreness-field coreness-field-box',
                      'data-skeleton': 'key-input',
                    }, '\u00a0'),
                  ]),
                  h('div', { key: 'actions', className: 'coreness-media-actions' }, [
                    h('div', { key: 'save', className: 'coreness-media-skeleton coreness-button', 'data-skeleton': 'key-save' }, '\u00a0'),
                    h('div', { key: 'clear', className: 'coreness-media-skeleton coreness-button', 'data-skeleton': 'key-clear' }, '\u00a0'),
                  ]),
                ]),
              ]),
              kindSkeleton('image'),
              kindSkeleton('video'),
            ]),
          ]);
        }

        /* The read conditions stand in one block under the section's intro, above the cards: they are news
           of the section's read and not of a card's press, so no card grows or shrinks when one arrives. */
        const conditions = [];
        if (state.readFailed.route) conditions.push(conditionLine('route', t('route.read'), 'fault'));
        if (state.readFailed.settings) conditions.push(conditionLine('settings', t('settings.read'), 'fault'));
        else if (state.settingsAbsent) conditions.push(conditionLine('absent', t('settings.absent')));
        else if (state.settings !== null && state.settingsWritable !== true) conditions.push(conditionLine('readonly', t('settings.readonly')));
        if (state.readFailed.credential) {
          conditions.push(conditionLine('credential', state.credentialNoRef ? t('key.noRef') : t('key.unread'), 'fault'));
        }
        return h('div', {
          className: 'coreness-still coreness-sectionBody',
          'data-state': routeReady ? 'ready' : state.readFailed.route ? 'failed' : 'ready',
        }, [
          h('div', { key: 'head', className: 'coreness-sectionHead' }, [
            h('h4', { key: 'title', className: 'coreness-sectionTitle' }, t('section')),
          ]),
          h('p', { key: 'intro', className: 'coreness-sectionIntro' }, t('caption')),
          conditions.length === 0 ? null : h('div', { key: 'conditions', className: 'coreness-media-conditions' }, conditions),
          h('ul', { key: 'cards', className: 'coreness-list coreness-card-list' }, [keyCard, kindCard('image'), kindCard('video')]),
        ].filter((one) => one !== null));
      }

      return { MediaSection };
    }

    /* The page's shared lifetime of a press word, its status surface and its picker; the section is seated
       only with all three in hand. */
    const HOLD = require.async('./client.hold.js');
    const KIT = require.async('./client.kit.js');
    const PICKER = require.async('./client.picker.js');

    return {
      /** Register the section into the seat the page declares. */
      apply(pluginCtx) {
        t = pluginCtx.locale.bind(NS);
        pluginCtx.effect(() => pluginCtx.locale.register(NS, 'en', EN), `${PACKAGE}: the Media dictionary`);
        pluginCtx.effect(() => {
          let live = true;
          let armed = null;
          Promise.all([HOLD, KIT, PICKER]).then(
            ([holdModule, kitModule, pickerModule]) => {
              if (!live) return;
              const { MediaSection } = create({ ctx: pluginCtx, hold: holdModule, kit: kitModule, picker: pickerModule });
              armed = pluginCtx.slots.inject(SEAT, () => pluginCtx.slots.register({
                name: SEAT,
                id: ID,
                order: 25,
                label: () => t('section'),
                locale: NS,
              }, MediaSection));
            },
            (error) => {
              console.error(`${PACKAGE}: a chunk for the Media section did not arrive: ${error?.message ?? error}`);
            },
          );
          return () => {
            live = false;
            if (typeof armed === 'function') armed();
          };
        }, `${PACKAGE}: the hold, the kit, the picker and the Media section`);
      },
    };
  },
});
