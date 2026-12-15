# Headless tests for the offline institute app

Runs the real build (`../`) in Chrome against a stub bridge, so nothing touches
the institute's live Apps Script or its data.

## Run it

```bash
cd tests-e2e
npm install          # once
npm test             # every project in the matrix
npm run test:desktop # just the office Chrome project
```

One command, non-zero exit on any failure, HTML report in `report/`.
Every test writes a screenshot of the failing screen to `test-results/`.

Requires Google Chrome installed (`channel: 'chrome'`). No browser download.

## What is covered

| file | covers |
|---|---|
| `specs/flows.spec.js` | sign in, open a cohort, search, open a student, edit and save online, attendance for a session, print a sheet, lock and unlock, export and import the queue |
| `specs/offline.spec.js` | boot with no network, sign in offline, edit offline and flush, add a student offline then edit it, document and delete offline, register offline |
| `specs/errors.spec.js` | bridge 500, bridge returning HTML, session expiring mid-edit, full storage quota, corrupt cached roster, corrupt queue record, phone clock a day ahead |
| `specs/sw-stale.spec.js` | a deploy that changes `app.js` without bumping the cache version, and the positive control with a version bump |
| `specs/matrix.spec.js` | sideways scrolling, 44px tap targets on phones, the whole flow under 50 kB/s + 400 ms latency + 4x CPU throttle |
| `specs/screens.spec.js` | screenshots of every screen for the visual check |

## The stub bridge

`fixtures/bridge.js` speaks the contract the app itself uses:

- read: `POST <exec>?p=api` with `{fn, token, args}` → `{ok, result}`
- write: `POST` with `{fn, token, args, opId, uh}` (no-cors), then JSONP polling
  `GET <exec>?p=api&fn=opResult&opId=..&cb=..` until `{state:'done', ok, result}`

It can be switched at runtime: `world.mode = 'ok' | 'offline' | 'http500' | 'html' | 'slow'`,
plus `world.sessionExpired`, `world.conflictCodes`, and a call log in `world.calls`
(every call records `fn`, `args`, `token`, `opId`, `uh`).

## Test data

`fixtures/data.js` holds placeholder students only (`TEST-001`, `11111111111111`).
Nothing is written to the repo or the build; the data exists only while a test runs.

## Honest limits of the matrix

- **Chrome on Android**: simulated. Real Chrome, Pixel 7 viewport, mobile user
  agent and touch. Not a real phone, not a real radio.
- **Safari on iOS**: simulated in the wrong engine. iPhone 13 viewport, iOS user
  agent, touch, but Chromium underneath. WebKit could not be installed here
  (missing system libraries), so Safari's own JS engine, its IndexedDB quirks and
  its service worker behaviour are **not** covered. This needs a real iPhone.
- **Office Chrome on Windows**: real Chrome, Windows user agent, 1440x900.
- **Phone + slow connection**: Chromium CDP throttling, 50 kB/s, 400 ms latency,
  4x CPU. Not a real 3G cell.
- No real device, no real iOS, no real network loss (the "offline" switch is
  Chromium's, which is close but not the same as a phone losing signal).

## Reading a failure

Every failure prints the assertion message. If it says a screen "did not say",
that is a product gap, not a broken test: the suite asserts what a staff member
needs to be told, not what the code happens to do.
