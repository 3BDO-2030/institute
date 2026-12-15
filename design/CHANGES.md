# Institute design system — handover change list

Two files carry the whole identity: `tokens.css` (palette, type scale, spacing, radii, the font faces)
and `ui.css` (components and layout). Both are plain CSS, no build step, no framework. They are meant to
be dropped into the online Apps Script app and the offline PWA unchanged.

Order of loading: `tokens.css` then `ui.css`. `tokens.css` declares the `@font-face` rules and the custom
properties; `ui.css` consumes them. Do not inline `ui.css` into a page that already loads `tokens.css`
twice.

## 1. tokens.css — the identity layer

Colour (custom properties on `:root`):

| token | hex | purpose |
|---|---|---|
| `--navy-900` | `#0E2340` | header bar, primary text on light |
| `--navy-700` | `#1B3B63` | primary buttons, links, active tab |
| `--navy-100` | `#E8EEF6` | quiet fills, selected row |
| `--ink` | `#16202E` | body text |
| `--muted` | `#55616F` | labels, secondary text |
| `--canvas` | `#F4F6F9` | page background |
| `--line` | `#DFE5EC` | hairlines, card borders |
| `--line-strong` | `#78859A` | input borders, focus rings |
| `--teal-700` / `--teal-50` | `#0F6E6E` / `#E6F2F1` | done / present / received |
| `--amber-800` / `--amber-50` | `#8A5A00` / `#FDF3DC` | waiting / late / offline |
| `--red-800` / `--red-50` | `#9B2C2C` / `#FBEAEA` | error / absent / missing document |
| `--gold-700` | `#A8863F` | one hairline under the header, nothing else |

Type: one family, `NSAr` (Noto Sans Arabic, subset to Arabic + Latin). The scale is on `.t-display`,
`h1`/`.t-h1`, `h2`/`.t-h2`, `h3`/`.t-h3`, body 15/26, `.t-label` 13/22, `.t-caption` 12/20,
`.t-code` 12.5 mono. Nothing below 12px; body is 15px.

Space: 4px base (`--s1`..`--s8`). Radii: `--r` 8, `--r-lg` 12, `--r-xl` 16, `--r-pill` 999.
Tap targets: 44px minimum, 48px for the primary action.

## 2. ui.css — components

| selector | screen(s) it touches | replaces |
|---|---|---|
| `.hdr`, `.hdr-in`, `.hdr-t`, `.seal`, `.hdr-btn` | every screen | the old header; adds the seal, aligns to the content grid |
| `.wrap` | every screen | page padding and max-width; 1200px at desktop |
| `.card`, `.card.tight`, `.card h2`, `.lead` | students, record, attendance, portal, home | the old card borders and padding |
| `.bar`, `.chip`, `.count` | students, attendance, record | the old count row and filter bar |
| `.list`, `.list .row`, `.list .head`, `.row .nm`, `.row .grp`, `.row .end` | student list | the old 13px table rows; row height 54px, name 15px |
| `.pill`, `.pill-ok`, `.pill-bad`, `.pill-none`, `.pill-wait` | student list, record, attendance | the four old status colours; one status language |
| `.btn`, `.btn-primary`, `.btn-quiet`, `.btn-block`, `.btnrow` | every screen | the five old action colours; primary is navy, secondary is outlined |
| `.search` | students, attendance | the old input, 44px tall with a 20px icon |
| `.kv`, `.who`, `.ava` | student record | the old label/value stack; 3-column grid at 720px and up |
| `.attlist`, `.attrow`, `.attrow .seg` | attendance register | the old three-state row where selected was navy for both present and absent |
| `.empty`, `.empty .facts` | empty states | the old blank table; the facts row carries cohort, last update, connection |
| `.net`, `.strip`, `.strip.warn` | offline state | the old banner; amber, with a retry |
| `.login`, `.login-card`, `.login-side`, `.login-mark`, `.salawat`, `.credit` | login | the old centred column; card 478px, two columns at 1024px |
| `.portal-hd`, `.bar-meter`, `.course`, `.tabs` | student portal | the old 720px column; 1080px and two columns at desktop |

## 3. Layout rule at 1280 and above

`@media (min-width:1024px)` at the end of `ui.css`: content 1200px, header aligned to the same grid,
`.grid2` two-column record, `.attd .attlist` two columns, portal 1080px. Measured at a 1280x900 window
every screen is exactly one viewport tall (813px of content), which leaves the Apps Script banner its
~48px without pushing anything below the fold. The login card is 478px and still fits at a 700px window.

## 4. What the online side does with this

1. Add `tokens.css` and `ui.css` as two `<style>` blocks in the served HTML, after the existing ones.
2. Replace the old palette variables and the five action colours with the tokens above; keep the class
   names the app already emits where the table above names them.
3. Delete the Amiri/Cairo Google Fonts `<link>`s; `tokens.css` carries the local woff2 files.
4. The markup references (`login.html`, `students.html`, `record.html`, `attendance.html`, `portal.html`,
   `students-empty.html`, `home-offline.html`) show the intended structure for each screen.

## 5. Known gaps

- `students-empty.html` was edited by hand after `build.py` was last run; the same `.facts` block still
  has to go into `build.py` so a regeneration does not drop it.
- The three heading-face candidates are in `candidates.css` plus `fonts/*-arabic-*.woff2`; only one will
  ship.
