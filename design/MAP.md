# Offline PWA: selector map for the identity

The PWA carries its own `app.css` (225 lines, with an append-only "تصميم 2026" override block at the end).
The identity in `design/tokens.css` and `design/ui.css` is written for the same screens. This map says
which existing selector each new component replaces, so the restyle is a rename, not a rewrite of the app.

Load order after the change: `design/tokens.css`, then `design/ui.css`, then `app.css`. The identity
wins on colour, type and spacing; `app.css` keeps whatever the app needs that the identity does not
touch (print sheets, no-copy guards, toasts).

| existing in app.css | becomes | note |
|---|---|---|
| `.hdr`, `.brand`, `.nm`, `.dot` | `.hdr`, `.hdr-in`, `.hdr-t`, `.seal`, `.hdr-btn` | adds the seal, aligns to the 1200px grid |
| `.wrap` | `.wrap` | same name, new max-width and padding |
| `.card` | `.card`, `.card.tight` | new border, radius, padding |
| `.btn`, `.primary`, `.actions` | `.btn`, `.btn-primary`, `.btn-quiet`, `.btnrow` | primary navy, secondary outlined; 44px minimum, 48px primary |
| `.list`, `.item` | `.list`, `.list .row`, `.list .head` | row height 54px, name 15px, code in `.t-code` |
| `.pill` | `.pill`, `.pill-ok`, `.pill-bad`, `.pill-none`, `.pill-wait` | one status language: teal done, amber waiting, red missing, grey not started |
| `.kv` | `.kv` | 3-column grid at 720px and up, labels 13px, values 15px |
| `.who` | `.who`, `.ava` | identity block on the student record |
| `.search` | `.search` | 44px field, 20px icon |
| `.attrow`, `.attb` | `.attrow`, `.attrow .seg` | selection carries the state colour; the tally moves to the session header |
| `.cohort`, `.cohorts`, `.coh-t`, `.coh-n`, `.kpis`, `.kpi` | `.cohorts`, `.coh`, `.count` | cohort cards and the counts row |
| `.net`, `.syncbar`, `.warn` | `.net`, `.strip`, `.strip.warn` | amber, with a retry; 14px so the dots survive |
| `.login` | `.login`, `.login-card`, `.login-side`, `.login-mark` | 478px card, two columns at 1024px, no scroll under the banner |
| `.skel` | `.skel` | keep the shape, adopt `--line` and the 8px radius |
| `.sheet`, `.printsheet`, `.sheetmeta`, `.sheetfoot` | unchanged | print surfaces stay as they are |
| `.nocopy`, `.toast`, `.modal`, `.mbox`, `.mact` | unchanged | behaviour, not identity |

## Steps to apply (not done yet, waiting on the face)

1. Pick the heading face in `design/candidates.css` and fold it into `design/tokens.css` as the
   display family; delete the other two.
2. Add the two `<link>`s to `index.html` before `app.css`.
3. Rename the selectors in the table, screen by screen, starting with the student list and the
   attendance register.
4. Bump the service worker cache name so devices pick the new CSS up.
