# Moving the offline app to Cloudflare

Prepared 2026-12-16 by the offline-app task agent. Nothing in this file has been
run yet. The move is blocked on one thing: the Cloudflare credentials.

## What is being moved

The app is a static site: the `docs/` folder in this repository. No build step,
no framework, no server code. It talks to the Apps Script deployment
(`/macros/s/.../exec`) for every read and write, and that stays where it is.

Today it is served from GitHub Pages at
https://3bdo-2030.github.io/institute/ (service worker cache `mahad-v29`).

## What you need first

One vault entry, named exactly:

    Cloudflare — institute offline app hosting

- username → the account ID, from the right rail of the Cloudflare dashboard
- password → a Cloudflare API token with **Account → Cloudflare Pages → Edit**,
  and nothing else. No zone permissions are needed.

If the project is ever created as a Worker instead of a Pages project, the token
also needs **Account → Workers Scripts → Edit**.

## Route A — Pages, direct upload (recommended, no GitHub connection)

```sh
export CLOUDFLARE_API_TOKEN=...        # from the vault entry
export CLOUDFLARE_ACCOUNT_ID=...
npx wrangler pages project create institute-offline --production-branch main
npx wrangler pages deploy docs --project-name institute-offline
```

The site is served at `https://institute-offline.pages.dev` (or the name plus a
few random characters if it is taken). Later deploys are the same
`wrangler pages deploy docs` line.

Note: a direct-upload project cannot be switched to Git integration later.

## Route B — Pages, Git integration (auto-deploy on push)

Dashboard → Workers & Pages → Create → Pages → Import an existing Git
repository → pick `3BDO-2030/institute`.

- Framework preset: **None**
- Build command: **(empty)**
- Build output directory: **docs**
- Root directory: **(empty)**

Cloudflare's GitHub App must be granted access to this repository. Do that while
the repo is still public, or at the same moment it goes private, otherwise the
connection fails at the first deploy.

Note: a Git-integrated project cannot be switched to direct upload later.

## Route C — Workers Static Assets (Cloudflare's current recommendation)

Cloudflare's docs now steer new static sites to Workers Static Assets rather than
Pages. Pages is still fully supported, so this is only for if Pages is
unavailable on the account. `wrangler.jsonc` at the repo root:

```json
{
  "$schema": "./node_modules/wrangler/config-schema.json",
  "name": "institute-offline",
  "compatibility_date": "2026-12-15",
  "assets": { "directory": "./docs" }
}
```

```sh
npx wrangler deploy
```

## Verify the new origin

```sh
node ops/verify-origin.js https://<new-origin>/
```

Eleven checks: the app loads, the shell renders, the manifest is served, the icon is
served, the service worker is active, a reload works with no network, and five
`tests-e2e` paths return 404. It exits non-zero on any failure, so it can gate
the move. It passes 11/11 against today's github.io origin, so a failure after
the move is the move's fault, not the script's.

## Cut over, then tombstone

1. Deploy to Cloudflare and verify. Keep github.io live.
2. He opens the new URL once on every phone that matters, and adds it to the home
   screen. Nothing is switched off before that.
3. Then publish the tombstone: branch `hosting/tombstone` (c8ec106) carries
   `tombstone/index.html` and `tombstone/sw.js`. `__NEW_URL__` appears four times
   in total (three in index.html, one in sw.js). Replace it with the new origin,
   publish those two files as the github.io site. The tombstone unregisters the
   old service worker and points at the new app, so an old shortcut keeps working.
4. Leave the tombstone in place until he confirms every phone has opened the app
   once from the new address.

## Then make the repository private

The repo is public today, and `docs/app.js` ships the Apps Script `/exec` URL in
clear. A private repo on Cloudflare hosting closes that. If you took Route B,
confirm a push still deploys after the switch.

## Rules that do not change

- No demo data anywhere: not in `docs/`, not in the repo, not in a screenshot.
- No real student code in any fixture, test or example. This has happened once.
- `docs/` is the only published folder. `tests-e2e` must never be inside it.
- Never commit a token, and never paste one into a file that gets published.

## Order

Route A (or B) → verify the new origin → tombstone window → repository private.
