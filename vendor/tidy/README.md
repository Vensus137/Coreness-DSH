# @coreness/tidy

Temporary-files cleanup for the connected DSH workspaces. Host only: one row (`coreness-tidy`), two volatile settings, one scheduled sweep, one read route, no client half and no manual action.

## What the plugin owns

- `src/config.js` — the two volatile fields `enabled` (boolean, default `false`) and `days` (number, default `10`), the day constants, `live`, and `ageDaysOf`; the schema carries no range refusal.
- `src/home.js` — the one resolution of the DSH home and the product's place under it: `coreness/tidy/last-run.json`.
- `src/sweep.js` — the entry-level age rule, the path guards, the explicit removal walk and the summary.
- `src/schedule.js` — the last-run stamp, the due arithmetic, the single-flight scheduler, the 24-hour timer and its cancellation.
- `src/route.js` — `GET /api/coreness.tidy` and the settings picture the General card draws.
- `src/index.js` — the row, the scheduler effect, the `loader/volatile-update` listener and the route registration.

## The unit: one top-level entry

Each registered workspace is read fresh at the start of every pass — `workspaceRegistry.list()` is synchronous and ready when the row applies — and only its direct `<workspace>/tmp` is visited. The unit is one entry at the top of that directory: a folder `tmp/<work>` or a loose file.

The age of an entry is the newest `lstat` mtime in the whole entry, its own and every descendant's, links included by their own stat and never followed. An entry is removed only when `now - newest > days * DAY_MS`: strictly older than the threshold. Exactly at the threshold stays. There is no per-file deletion and no pruning of empty directories inside an entry that stays; a folder with old files inside but one newer descendant is untouched, and all of an old entry goes.

Links and junctions are never traversed. A top-level link is skipped, its target left as it is. A link inside an old entry is unlinked as a link — its target keeps its files. Other temporary locations, other `tmp` directories below a workspace, worktrees and session directories outside the registry are not candidates. The `tmp` directory itself is never removed.

## Guards and removal

Before reading a workspace's `tmp`:

- the workspace path must be a real directory (not a filesystem root, not missing, not a link);
- its `tmp` must be a real directory (not missing, not a file, not a link) and its realpath must lie strictly inside the real workspace path;
- the resolved `tmp` must not be the filesystem temporary directory and must not contain it; path comparisons are case-insensitive on Windows. A `tmp` that merely lies inside the system temp directory is allowed.

If the host temporary directory's own realpath cannot be read, the guard fails closed: the pass records a `HOST_TEMP_UNKNOWN` failure for that path, deletes nothing and returns before scanning any entry.

Before an entry is removed, its path is confirmed to be one normal segment directly under the resolved `tmp`. Removal is an explicit `lstat`-based walk: directories are listed and children removed first, links are unlinked without following, then the directory is removed. A read-only refusal (`EPERM` or `EACCES`) clears the read-only attribute with one `chmod` and retries the unlink or rmdir once; a link is never chmodded.

A subtree that cannot be read cannot be proven old: that entry is skipped and the failure recorded. A failed deletion is recorded and left for the next sweep; other children and other entries continue. A per-workspace, per-entry or per-deletion failure never rejects the pass. Removing a child updates its directory's mtime, which is part of the entry's age; therefore a partial attempt — a child failure, a failed `rmdir` or a cancellation after some children were removed — puts the pre-deletion atime/mtime back on every still-present directory whose contents it changed, nested directories included. The residual entry then still looks old to the next sweep and is retried. A restore that itself fails is recorded in `failed`; a full success needs no restore.

## Schedule and last-run anchor

Apart from switching on or saving a changed age while enabled, at most one pass runs in 24 hours from its start. The anchor is a small JSON file `coreness/tidy/last-run.json` under the DSH home, written as `{ "at": <epoch milliseconds> }` with the sweep's start time. A missing, unreadable, malformed, negative or future stamp counts as due. Exactly 24 hours is due; one millisecond less is not.

At mount the stamp is read once. Enabled and due runs a pass immediately without holding up the mount; enabled and not due arms one timer for the remainder. Disabled arms nothing. After every completed pass the stamp is written and the next timer is anchored to the pass's start plus 24 hours. A failed state write is logged and does not undo the completed sweep or its next timer.

Both settings are read live on every pass, and the `loader/volatile-update` listener compares the live `enabled`/`days` pair with the last observed pair:

- switching `enabled` on runs a pass now and starts a new day from that pass, using the already saved `days`;
- changing `days` while enabled runs a pass now with the new value; an unrelated event or the same pair does nothing;
- switching `enabled` off clears the timer and cancels a running pass at its next entry or node boundary; a pass cancelled while the sweep is still running writes no stamp, logs no completed sweep and arms no timer; one whose sweep has already returned still records its stamp and completed line when switched off while that stamp is being written, but arms no timer;
- a bad `days` (not a whole number from 1 to 3650) causes no sweep, logs the refusal, and leaves the previous stamp untouched. The schema's `days` is deliberately not range-validated so a hand-edited bad row does not stop the plugin from mounting.

One pass is in flight at a time. A trigger that arrives while a pass runs sets one pending follow-up; the follow-up starts after the current pass completes and uses the settings live at its start. A trigger, disable or re-enable arriving while the pass is waiting on its stamp write is honoured on that far side: a re-enable that follows a disable runs one fresh pass after the completed one. Disposal clears the timer, marks an active pass cancelled and awaits its promise.

## Settings and route

`enabled` and `days` are both volatile. The route is read-only and answers HTTP 200 with `{ ok: true, value }`:

```json
{ "ns": "coreness-tidy", "enabled": false, "days": 10, "editable": true, "minDays": 1, "maxDays": 3650 }
```

- `ns` is the row id from `ctx.fiber.entry.options.id`, or `null` outside a loader entry.
- `enabled` and `days` are the live values. An invalid numeric `days` is reported as it stands (not clamped or defaulted) so the page can show and refuse it; a non-finite or non-numeric value is `null`. The bounds are always `1` and `3650`.
- `editable` is true only when the settings service stands and the profile's config editor lists this row.
- A refusal is `{ ok: false, error: { code, message } }`. The route writes nothing and exposes no file path, content or credential.

The first pass after switching on uses the already saved threshold, even when a different number is typed but not yet saved. Saving the field writes `days` separately; with the checkbox on, that save triggers a pass.

## Logging

A completed pass writes one host log line through the row's logger: visited workspaces, removed top-level entries, removed files, removed bytes, failed/skipped counts, and each failed path with its error code and message (whitespace flattened; no file contents). A state write failure, an invalid age and a pass that could not be completed are warned separately. The UI shows no last-sweep report and no Clean now button.

## Scope boundary and rollback

Only registered workspaces and their direct `tmp` are touched. The `tmp` root survives. Worktree checkouts, removed workspaces, unregistered session directories, DSH caches and spill directories, and `node_modules` outside a removed `tmp` entry are out of scope. Cleanup runs only while the application is open; no background service or system scheduler is installed. There is no recycle bin or backup.

Switching the feature off stops all future passes immediately (cancelling one in flight at its next safe boundary) and deletes nothing further. What was already removed cannot be restored; the ownership boundary is the rollback measure.

## Checks

`node packages/tidy/scripts/check-tidy.mjs` runs the runner-safe fixture. It uses only real temporary trees created under the OS temp directory, with injectable clock, timers, workspace list, sweep and a fault-injecting filesystem wrapper; it never scans a live workspace or the product's state. It covers the config defaults and live age validation, the entry age rule and strict boundary, links by their own mtime (never the target's) and link removal without following, every workspace/tmp/host-temp/containment guard including a failed host-temp resolve, read and deletion failures, the read-only retry, partial-removal timestamp restore and next-sweep retry (top-level, nested, cancellation and a failed restore), cancellation boundaries, due arithmetic and the stamp, mount decisions, enable and changed-days triggers, single-flight coalescing, disable/dispose, the route picture and the plugin mount. `node scripts/check-all.mjs` runs it with the other fixtures.
