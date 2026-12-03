# Accessibility: WCAG 2.2 AA as the floor, and better where it counts

**Status: In progress.** Audited 2026-12-03. Phase 1 is built (branch `a11y-phase-1`, not yet published): all eleven items, with E7's key, Alt+Shift+L, the default until the owner confirms it. Phases 2 and 3 are not started; they need five decisions from the owner. Reviewed 2026-12-03.

Created: 2026-12-03. An audit of the extension, the site and the demo pages, with what to fix, in order. Phase 1
is built. Overlaps with work in flight: the site's training pages (`site/setup.html`, `site/try.html`,
`site/create.html`, the new training page, `tools/build-site.mjs`, `tools/check-site.mjs`) are being changed now,
and the how-to film (`howto-film.md`) is being made in the UX lab.

## What was asked for

> "Accessibility. I'd like this to meet high accessibility standards. Save a plan for that in docs/plans and work
> out what is sensible to implement now."

## Why

Power Loader is for caseworkers, and some of them work in UK public bodies (one deployment is at HMRC). Those
bodies are bound by the Public Sector Bodies (Websites and Mobile Applications) Accessibility Regulations 2018 and
the Equality Act 2010: a tool they give staff must be usable by staff who are blind, have low vision, can't use a
mouse, or are put off by motion, and the body has to publish an accessibility statement for it. A tool that a
caseworker can't use with their screen reader is a tool the organisation can't adopt, or a reasonable adjustment
it has to make for that person by hand. There is also the plain reason: the whole point of Power Loader is less
copying, less hunting and less memory work, and that matters even more to someone who uses a screen reader or a
magnifier, for whom moving between six systems is much slower.

## The standard

- **WCAG 2.2 at level AA is the floor**, for everything: the extension, the site and the demo pages. That is the
  legal baseline for UK public-sector services and what an accessibility statement is measured against.
- **Plus these AAA criteria**, chosen because they are cheap here or matter for this product:
  - **2.4.13 Focus Appearance.** Keyboard users are a large share of heavy caseworkers. The focus style is already
    GOV.UK's (yellow with a dark edge) for buttons and links; make it the same everywhere.
  - **2.3.3 Animation from Interactions.** The values "lift off the page and fly" to the sidebar. Already off with
    *reduce motion*; make sure every animation is.
  - **1.4.6 Contrast (Enhanced), 7:1 for body text.** The palette is GOV.UK's and nearly there; keep new colours to it.
  - **2.2.6 Timeouts** (say how long data is kept): the case is deleted after 24 hours unused or when Firefox
    closes, and the sidebar says so. Keep saying it.
  - **3.3.5 Help** and **2.4.9 Link Purpose (Link Only)**: the step text and button names already carry this; keep
    to it in new work.
- **Not claimed:** the rest of AAA (sign language, reading level, 2.4.12 Focus Not Obscured (Enhanced) in the
  narrow sidebar). Good practice beyond WCAG that applies: works with Firefox's own zoom and minimum font size,
  forced colours (Windows contrast themes), NVDA and Orca with Firefox (the only browser Power Loader runs in),
  and never meaning by colour alone (already a design rule here: "text first, colour second").

## What already works

The foundations are good, and much of the code says why in its comments:

- One shared set of controls (`extension/ui/`): real `<button>`s everywhere (no clickable `div`s found), labelled
  fields, a GOV.UK-style focus (`ui/base.css:57`), tabs with arrow keys and roving tabindex (`ui/tabs.js`), modal
  dialogs that trap focus, make the rest inert, close on Escape and give focus back (`ui/dialog.js`; checked by
  hand: Escape from *Finish case* returns focus to it).
- Re-rendering keeps focus, typing and scroll on controls with a stable `data-key` (`ui/dom.js:33`).
- A polite live region, `#announce`, used for almost every action's result.
- Reduced motion is honoured in the sidebar (`sidebar/gather-ui.js:22`), on the page (`lib/gather.js:39`) and in
  CSS (four `prefers-reduced-motion` blocks).
- Meaning carried by words as well as colour: conflicts say "Conflict" with ⚠, steps have "Step 2: …, done" for
  screen readers (`sidebar/steps.js:153`), the timeline is an image with a text summary and a list of its dates.
- What Power Loader draws on someone else's page is `aria-hidden` and `pointer-events: none` (`lib/gather.js:18`),
  so it can't get in the way of the page's own accessibility; notes on pages are `role=note` with a real button.
- Choosing a value on a page works by keyboard: the candidates get `tabindex=0` and Enter or Space chooses
  (`lib/agent.js:519`), with the candidate list in the sidebar as a second way; reading a screen region has full
  keyboard control (`lib/agent.js:640`).
- No form-label, name or ARIA errors from axe in any sidebar state tested.

## How it was audited

- **Run:** the real sidebar in the UX lab (`lab/drive.mjs`, Chromium, as the Playwright Firefox build in the cache
  doesn't match the installed Playwright), walked through the rent support review by keyboard: start screen,
  start dialog, a started case, a page clipped, each tab, Build, the *Finish case* dialog. axe-core 4.10.2
  (fetched into a scratch folder, not added to the repo) ran in each state with the WCAG 2.0/2.1/2.2 A and AA and
  best-practice rules. The same walk at a 200 px sidebar. Where focus went after each action was recorded.
- **Run (by sub-audits):** the demo pages (19 hand-written, 15 generated) and the site in headless Chromium with
  axe, reflow at 320 px, target sizes, and keyboard through each page.
- **Read only:** the full case page, Library, Activity log and Readiness pages; Settings, Privacy and the tools
  (calculator, timeline, reader); every in-page drawing (`lib/gather.js`, `lib/agent.js`, `lib/filter-page.js`).
- **Not tested at all:** a real screen reader (NVDA, Orca), Firefox itself with the installed extension, Windows
  contrast themes, Firefox zoom at 400%. These are the manual checks in Phase 3.

Severity: **blocks** (a user can't complete a task), **serious** (they can, with real difficulty or risk of error),
**minor** (friction, or a best-practice gap). Sizes: **S** under an hour, **M** half a day, **L** more.

## Findings

### 1. The extension

| # | Finding | Where | WCAG | Severity | Fix | Size |
|---|---|---|---|---|---|---|
| E1 | **Focus is lost after the main actions.** When the pressed control goes away on re-render, focus drops to `<body>`, and a screen reader is left at the top with nothing said. Found by keyboard: after *Start case* (dialog), after *Go to the work queue*, after the page changes, and after *Clip this page*. Only *Next* moves focus on (`ui.focusMain`). | `ui/dom.js:44` (returns with no fallback); `sidebar/steps.js:97,132`; `sidebar/sidebar.js:85` | 2.4.3 Focus Order; 4.1.3 | Blocks (screen reader), serious (keyboard) | `rerender()` falls back to a named target when the focused key is gone; the sidebar sets it to the open step's main button (`[data-main]`) after Start, Clip, Go to, Skip, Mark as done and a page change while focus was in the sidebar; else the tab panel. Never move focus when it was on the web page. | M |
| E2 | **The gathered values are cut to "N…" at narrow widths** and can't be read anywhere else in the step (no wrap, no title). At 200 px every value showed one or two letters. Also *Read the team's procedure* is cut off (`white-space: nowrap` on buttons) and the page scrolls sideways (203 of 199 px). | `sidebar/sidebar.css:162-167`; `ui/base.css:64` | 1.4.10 Reflow; 1.4.4 Resize Text | Serious | Let `.gv` rows wrap: label above value under ~260 px (container query or `flex-wrap`), `overflow-wrap: anywhere` on values; buttons `white-space: normal` in the sidebar. | S |
| E3 | **Focus on the value rows is almost invisible**: a pale yellow background (`#fff7bf`, 1.09:1 against white) and `outline: 0`. Checkboxes and other non-button controls get only a yellow outline (`#ffdd00`, 1.35:1 on white). The in-page value picker's focus ring is light blue (1.84:1). | `sidebar/sidebar.css:164`; `ui/base.css:57`; `lib/agent.js:502` | 2.4.7 Focus Visible; 1.4.11; 2.4.13 (AAA) | Serious | One focus style for everything: the yellow plus a dark (`#0b0c0c`) ring, as GOV.UK does for fields; on the page, a yellow outline with a black outer ring. | S |
| E4 | **Errors are only in a 4-second toast.** "Couldn't clip: …", "Couldn't fetch the pages", the site-rules refusals and the like go through `announce()`, which shows them for 4 s and then hides them. A screen reader hears them once; a magnifier user or someone slow to read loses them. The same message twice isn't announced again (the text doesn't change). | `ui/dom.js:52-63`; e.g. `sidebar/sidebar.js:306`, `sidebar/fetch-ui.js:85` | 3.3.1 Error Identification; 2.2.1; 4.1.3 | Serious | `announce(text, { error: true })` also puts the message in a dismissable notice in the open step until the next action; clear the region before setting it so repeats are read. | M |
| E5 | **The toast covers the footer** (*Discard*, *Finish case*) for 4 s, including when one of them has focus; the sticky footer and the step tray can also cover a focused control as Tab moves down the panel. | `ui/components.css:38`; `sidebar/sidebar.css:19,45` | 2.4.11 Focus Not Obscured (Minimum) | Serious | Put the toast above the footer (`bottom: footer height + 8px`), and `scroll-padding-bottom` on the scroller equal to the footer's height. | S |
| E6 | **Small targets.** Star buttons (about 22×22), the *Or type the case reference* summaries, `button.link.sm` rows (*Not needed for this flow*, *Clip again*), filter chips, and the 20 px checkboxes in Privacy and Settings. axe: 12 targets on the start screen, 6 in a started case, 11 in Privacy, 13 in Settings. | `sidebar/sidebar.css:42`; `ui/base.css:76,108`; `ui/base.css:167` (`.chips`) | 2.5.8 Target Size (Minimum) | Serious (axe), minor in practice for most | `min-height: 24px; min-width: 24px` on `.star`, `summary`, `button.link`, `.chips button`; checkboxes 24 px, or make the whole label row the target with padding. | S |
| E7 | **No way to open the sidebar from the keyboard**: the manifest declares no `commands`, so there is no `_execute_sidebar_action` shortcut, and *Manage Extension Shortcuts* has nothing to set. Keyboard users have to go through *View → Sidebar*. `background.js:143` listens for a command that the manifest never declares. | `extension/manifest.json`; `extension/background.js:143` | 2.1.1 Keyboard (good practice beyond it) | Serious | Add `commands._execute_sidebar_action` with a suggested key that doesn't clash with Firefox (e.g. Alt+Shift+L), and declare the capture command too; document both in the site's setup page. | S |
| E8 | **No forced-colours styles.** In Windows contrast themes, `box-shadow` and backgrounds are dropped, so these lose their meaning: the selected mode (Casework/Build, background only), the selected segment and pressed chips, the open step's dot, a conflict row's edge, the focus underline, the steps meter. Text still carries most meaning, but which mode and which tab is chosen are lost. | `sidebar/sidebar.css:105,136`; `ui/base.css:153,161,168`; none found anywhere for `forced-colors` | 1.4.11; 1.3.1 | Serious (for those users) | One `@media (forced-colors: active)` block in `ui/base.css`: borders on pressed/selected (`Highlight`), `outline` for focus, `forced-color-adjust: none` only on the PII swatches. | M |
| E9 | **The step names and their body aren't connected**: `aria-expanded` is set but there's no `aria-controls`, and the meter's progress is `aria-hidden` (fine, as the count is text). | `sidebar/steps.js:148` | 4.1.2 | Minor | Add `aria-controls` to the open step's body id. | S |
| E10 | **No `<h1>`, and the close-note sits outside every landmark** (axe, every state). The sidebar's heading levels start at h2/h3. | `sidebar/sidebar.js:86-90`; `sidebar/close-warning.js` | 1.3.1; 2.4.6 | Minor | A visually hidden `<h1>Power Loader</h1>` in the header; put the close-note inside `<header>`. | S |
| E11 | **The case name in the header is cut with an ellipsis**, full text only in `title`. | `sidebar/sidebar.css:9` | 1.4.10 | Minor | Wrap to two lines instead of truncating. | S |
| E12 | **Choosing a place on a page is mouse-only** in two tools: *override* (choose any value on the page) and placing a note. Both show "Click … Esc cancels". For values, the keyboard-reachable candidates are a way round; for notes there's none. The hint isn't announced. | `lib/agent.js:563-612` (override), `lib/agent.js:820-863` (note) | 2.1.1 Keyboard | Serious (Build only) | While either is active, make the page's headings, labels and table cells focusable as in the picker, Enter chooses; announce the hint from the sidebar. | M |
| E13 | **Value rows say nothing while waiting**: before a clip each row is a label and an empty dashed line; a screen reader hears only the label. | `sidebar/gather-ui.js:70`; `sidebar/sidebar.css:168` | 1.3.1 | Minor | A visually hidden "waiting" / "not clipped yet". | S |
| E14 | **Amber used for meaning, below 3:1**: the starred star (2.78:1; the shape also changes, so not colour alone) and the missing-field icon (amber glyph, 2.78:1, hidden from screen readers; the row also says "missing"). The timeline's tenancy colour is 3.17:1, sickness amber 2.78:1 (each lane is also named). | `sidebar/sidebar.css:43,71`; `ui/base.css:18,32-33` | 1.4.11 | Minor | A darker amber for icons and glyphs (`#b35000` or the conflict orange's darker tone); keep `#f47738` for large fills only. | S |
| E15 | **One in-page pulse ignores reduced motion**: the box-shadow pulse on a fetched value. | `lib/gather.js:576` | 2.3.3 (AAA) | Minor | Gate on `canAnimate()`. | S |
| E16 | **Fetch boxes and their strip are fixed on top of the page** and can cover what the caseworker is focused on in the page while a fetch runs. | `lib/gather.js:479,614` | 2.4.11 (on the page) | Minor | They are brief and shrink to a strip; give the strip a close button and keep it out of the bottom 25% when the page has focus near there. To confirm by hand first. | S |
| E17 | **The sidebar at 400% zoom.** A sidebar is a few hundred pixels wide; at 400% it is under 100 CSS px, where nothing usable fits. WCAG's reflow test is at 320 CSS px, which the sidebar can't give. The full case page (⤢) is the answer: it has everything the sidebar has. It needs checking at 320 px and saying in the statement. | `ui/page.css`; `case/case.js` | 1.4.10 | Serious (for magnifier users) | Check and fix the full page at 320 px; make the ⤢ button's name "Open the case as a full page (better when zoomed)"; say so in the statement and help. | M |
| E18 | **Not yet checked, likely fine:** the redaction preview's findings are buttons with their state in the name (`sidebar/privacy.js:49`); the fill preview; the calculator's results are `aria-pressed` buttons; the timeline. A screen-reader pass will say. | | | | Phase 3 | |

Not a problem, though it looks like one: the in-page outlines and the flying values are hidden from assistive
technology on purpose (`aria-hidden`); what they show is all in the sidebar as text, and the sidebar announces
each clip ("Clipped: Case"). Reduced motion removes the flight and the half-second wait (`gather-ui.js:48`).

### 2. The site (powerloader.surprisingly.ltd)

Audited from the built site of 26 November (`dist/site`, the same as source apart from the privacy-filter
commit), at 1280 px and 320 px. Much is right already: `lang="en-GB"`, a skip link as the first tab stop, one
`<main>`, labelled navigation with `aria-current`, no skipped headings, tables with `scope`, diagrams with a
name, a caption and the steps in words, an amber focus ring at 9.65:1, `scroll-padding-top` so the sticky header
never hides focus, no target under 24 px, no video on the audited pages, every text colour at AA (all but one at
AAA). axe found nothing on the home, privacy, reviewers, 404 and play pages at 1280 px.

The column *Phase* says when each is fixed: 1 now; 2 after the training-page work lands, or as part of the game's
own work.

| # | Finding | Where | WCAG | Severity | Fix | Size | Phase |
|---|---|---|---|---|---|---|---|
| S1 | **The hero's single-letter keys leave the page.** A window-wide keydown on ←, →, A and D is live whenever the hero canvas is a quarter visible; holding D for 4 s went to /play, and with reduced motion one → does. It also stops the arrows scrolling the page. | `site/hero/hero.ts:136-142` | 2.1.4 Character Key Shortcuts; 3.2.1 | Serious | Listen only while the canvas has focus (`tabindex=0`, a visible ring, a hint). | S | 1 |
| S2 | **The hero animation runs while on screen and can't be paused** (a blinking door lamp, the loader idling). Reduced motion is honoured. | `site/hero/hero.ts:154-164`, `:46` | 2.2.2 Pause, Stop, Hide | Serious | A Pause button by the bay controls, or stop after 5 s idle. | S | 1 |
| S3 | **The Play page puts focus in the game on load** (and on full-screen change), past the skip link and the navigation; Space and the arrows are then taken by the game, so the page can't be scrolled by keyboard. | `site/play.html:349-350,358` | 2.4.3 Focus Order | Serious | No focus on load; focus the game from a *Start* button or a click on it. | S | 1 |
| S4 | **The game refuses to run below 1024×576 CSS px**, so zooming to 150% on a 1280×800 window shows "needs a bigger screen". The canvas already scales. | `site/game/src/main.ts:89` | 1.4.4 Resize Text | Serious | Lower the limit (about 640×360), or offer *Play anyway*. | S | 2 (game) |
| S5 | **The game's words are only on the canvas, for 2–4 s**: the ocelot's lines, "Wrong slot…", "Hands full…", the directions. Never read by a screen reader, can't be read again. | `site/game/src/game/game.ts:190-196,475-476` | 4.1.3; 2.2.1; 1.1.1 | Serious (optional content) | Mirror `say()` and `notice()` into an `aria-live` log in the HUD that stays until the next line. | S–M | 2 (game) |
| S6 | **Forced colours**: the SVG diagrams keep their light fills on a white page, so "Clip each page", "Fill" and the dashed box nearly vanish; `.button` has `border: 0` and loses its outline; every tab gets an underline, so the current one can't be told. | `site/style.css:190-216,77-80,30` | 1.4.3; 1.4.11 | Serious (for those users) | A `forced-colors` block: fills and strokes to `CanvasText`/`Canvas`/`LinkText`; `border: 1px solid transparent` on buttons; the current tab bordered in `Highlight`. | M | 1 |
| S7 | **The game has no pause**, and keeps running and making sound when the tab or window loses focus. It has no time limit and no way to lose. | `site/game/src/main.ts` | 2.2.2 (arguably essential); 2.2.4 (AAA) | Minor | P or Escape and a button to pause; pause on `visibilitychange` and `blur`. | S | 2 (game) |
| S8 | **Single-key controls in the game** (F for full screen, A/D/W/S/E) can't be turned off or changed. They only work while the game has focus, which is the criterion's exception. | `site/play.html:362-366`; the game | 2.1.4 | Minor | A setting for single-key controls, or remapping. | M | 2 (game) |
| S9 | **The game's markup**: `aria-label` on a `<canvas>` with no role; `lang="en"` (the site is en-GB); no `<h1>`; `#help` outside any landmark; *Sound on/off* changes its label *and* `aria-pressed` ("Sound off, pressed"); the banner and end panels appear unannounced. | `site/game/index.html:2,24,26-46`; `site/game/src/main.ts:55` | 1.1.1; 1.3.1; 3.1.1; 4.1.2 | Minor | `role=img` with a description of the goal and controls; en-GB; an h1; a fixed *Mute* label with `aria-pressed`; focus to the panels' buttons. On play.html, a short text "what the game shows" (the end panel already says it). | S | 2 (game) |
| S10 | **Game control borders 2.16:1 and 1.74:1; a chip letter 4.09:1 at 11 px.** | `site/game/src/style.css:18` | 1.4.11; 1.4.3 | Minor | Border `#6c7c84`; white or black text on the chips. | S | 2 (game) |
| S11 | **Scrolling code blocks and table wrappers aren't focusable** (`pre` on How it works and Reviewers; `.scroll` tables at 320 px on Privacy and How it works). Current Firefox makes scrollers focusable itself, so this mostly affects older browsers and assistive technology. | `site/how-it-works.html:208,210`; `site/reviewers.html:32,74`; `.scroll` | 2.1.1 | Minor | `tabindex="0" role="region" aria-label` on `.scroll`, as `.diagram-scroll` already has (`tools/how-it-works.mjs:191`); `pre { white-space: pre-wrap }` when narrow. | S | 1 |
| S12 | **Reviewers scrolls sideways at 320 px** (a long link as its own text; the permissions table isn't in `.scroll`). | `site/reviewers.html:40,79` | 1.4.10 | Minor | `overflow-wrap: anywhere` on links in `.prose`; wrap the table. | S | 1 |
| S13 | **`aria-labelledby` on a plain `<div class="flowcard">`** is ignored. | `site/index.html:24` | 4.1.2 | Minor | Make it a `<section>`. | S | 1 |
| S14 | **Control borders at 1.83–1.92:1** (`--line`): the ghost button (identified by its text, so fine) and the guidance textarea on Create. | `site/style.css:82,131` | 1.4.11 | Minor | A stronger border token (`#6c7c84`, about 4:1) for controls. | S | 2 (create.html is being edited) |
| S15 | **"▶ Play" is read as "black right-pointing triangle Play".** | `tools/build-site.mjs:46` | 1.1.1 (good practice) | Minor | The ▶ in `<span aria-hidden="true">`. | S | 2 (file being edited) |
| S16 | **The red `#e8483f`** passes on the page (4.68:1) but would fail on `--panel` (4.17:1). | `site/style.css` | 1.4.3 | Watch | Use `--red-2` for text. | S | 1 |

**The training pages** (`setup.html`, `try.html`, `create.html`) were checked only lightly as they are being edited:
the `pre` blocks on Setup aren't focusable (S11), the Create textarea border (S14); headings and reflow were fine.
They get the full check in Phase 2. **AAA worth doing on the site:** reduced motion in the game (the swinging
cases, the white flash when a case closes and the lamp blinking at 2.9 Hz, `cases.ts:298,309,375`; today only CSS
transitions are covered), a 3 px focus ring, 44 px game HUD buttons.

### 3. The demo pages

The markup is better than their deliberately old look suggests: every input has a working label, `lang` and
titles are right, the generated systems (Case Manager, BIV, Harbour, Messages, Intranet) have landmarks, table
captions, `scope` and `aria-current`, and axe found nothing on any of the 15 generated pages checked. They are
training material and what the films show, so they should be exemplary; the issues are:

| # | Finding | Where | WCAG | Severity | Fix | Size |
|---|---|---|---|---|---|---|
| D1 | **Pages scroll sideways at 320 px**: a fixed 180–200 px label column, and no viewport meta on any page but `referral.html`. Widths at 320: client pages 467, employment 426, BIV income 438, cm case 373. The referral form is 406 px (a grid item without `min-width: 0`). | `demo/assets/systems.css:17`; `client-1042.html:13`, `client-2077.html:13`, `employment-1042.html:12`, `rent-account-1042.html:12`; `referral.html:21` | 1.4.10 Reflow | Serious | One column under 40em; viewport meta (once, in the generator, and in each hand page); `main > * { min-width: 0 }`; scrollable, focusable wrappers for wide tables. | S |
| D2 | **Referral form field borders are 1.31:1** (dark mode 1.42:1). | `referral.html:29,36` | 1.4.11 | Serious | Border at 3:1 or more (`#8a949e` light, `#6b7682` dark). | S |
| D3 | **The accordion's focus ring is yellow on white (1.35:1).** Otherwise right: button in the heading, `aria-expanded`, Enter and Space. Its name includes the "+" glyph. | `demo/assets/systems.css:50` | 2.4.7; 1.4.11 | Serious | GOV.UK focus; `content: "+" / ""`. | S |
| D4 | **Required fields aren't marked and no format is given** (NI number, money). `dhp.html` has no required/optional marks; `referral.html` says "Fields marked optional can be left blank" and marks none. No validation, so no errors to describe; DHP and rent review are financial decisions with no check step. | `dhp.html:23-36`; `referral.html:48,58`; `rent-review.html:22` | 3.3.2; 3.3.1/3.3.3; 3.3.4 | Serious | `required` and "(optional)", hints with `aria-describedby`, an error summary and inline errors in the GOV.UK pattern. Also useful to show what Power Loader does with a form that checks itself. | M |
| D5 | **No header landmark or skip link on the hand-written pages**; `index.html` has no `<main>`; breadcrumbs are a `<p>`; `href="#"` links that go nowhere. | `dhp.html:19`, `cases.html:19`, `case-notes-1042.html:19`, `index.html`; `client-1042.html:25,29` | 1.3.1; 2.4.1 | Minor | `<header>`, `<main>`, a skip link in the generator, `<nav aria-label="Breadcrumb">`. | S |
| D6 | **The referral household table**: an empty `<th>`, the ✕ named only by `title`, focus lost when a row is removed, the result appears silently. | `referral.html:87,103,116` | 1.3.1; 2.4.3; 4.1.3 | Minor | Hidden "Remove" header text, `aria-label="Remove member N"`, focus to the next row, `role=status`. | S |
| D7 | **Hand-written tables have no caption or scope**; a blank "To" cell for a current job. | `cases.html:27`, `client-1042.html:49`, `rent-account-1042.html:36`, `employment-1042.html:35,42` | 1.3.1 | Minor | Caption, `scope="col"`, "Current". | S |
| D8 | **Paging links are 9×20 px**, about 21 px apart. | `demo/assets/systems.css:30` | 2.5.8 | Minor | 24×24 minimum. | S |
| D9 | **Filtering the case list says nothing**. | `demo/assets/casework.js:54-58` | 4.1.3 | Minor | A `role=status` "Showing 12 of 25". | S |
| D10 | **"Pick up" repeats on every queue row**, two tab stops per row. | generated `cm/queue` | 2.4.9 (AAA) | Minor | Hidden case reference in the link. | S |

Keep `autocomplete="off"` on the demo forms (`dhp.html:21`, `referral.html:51`, `rent-review.html:13`): the
fields hold a client's details, not the caseworker's, so 1.3.5 doesn't apply, and tokens such as `given-name`
would make Firefox offer the caseworker's own name.

## The plan

### Phase 1: sensible to do now

High impact, low risk, each self-contained, no owner decision needed. In this order:

| Order | What | Findings | Size | Done |
|---|---|---|---|---|
| 1 | **Focus goes somewhere after every action.** `rerender()` takes a fallback; the sidebar sends focus to the open step's main button after Start, Clip, Go to, Skip/Mark as done and a page change (only if focus was in the sidebar), else to the panel. A jsdom test per action in `tests/js/steps-sidebar.test.js`, and one keyboard walk in `tests/firefox` (the suite already does "keyboard sidebar navigation"). | E1 | M | Done. `focusFallback()` in `ui/dom.js`; `mainControl()` in `sidebar/steps.js` (main button, else Finish case, else the panel); `ui.focusMain` after Start, Clip, Next, Mark as done and a page opened from the sidebar, dropped when the sidebar loses focus. jsdom tests and a keyboard walk (Start, then each clip) in `tests/firefox/workflow.js`. |
| 2 | **One visible focus style everywhere**, sidebar, pages, the in-page picker and the demo pages: yellow with a dark ring. | E3, D3 | S | Done. Value rows are yellow with a dark edge; the picker is yellow between two dark rings. |
| 3 | **Values and buttons wrap in a narrow sidebar**; header case name wraps. Check at 200 px in the lab. | E2, E11 | S | Done. Values and labels wrap at every width (an address or email now takes two lines in the step), label above value under 260 px (a container query). |
| 4 | **Errors stay until the next action**, and repeats are announced. | E4 | M | Done. `announce(text, { error: true })` keeps a notice with Dismiss in the open step (top of the panel elsewhere) until the next button pressed; about 20 error messages marked. |
| 5 | **Nothing covers the focused control**: toast above the footer, scroll padding. | E5 | S | Done. |
| 6 | **24 px targets**: star, summary, link-buttons, chips, checkboxes. | E6, D8 | S | Done (checkboxes are 24 px now). |
| 7 | **A keyboard shortcut to open the sidebar**, and the capture command declared. | E7 | S | Done: Alt+Shift+L, **the default pending the owner's confirmation** (decision 5; one line in `manifest.json`). The capture command is declared with no key; an organisation build with capture off leaves it out. Not yet on the site's setup page, which is a training page (Phase 2). |
| 8 | **Forced colours**: one media block in `ui/base.css`. | E8 | M | Done. Not yet seen in a real Windows contrast theme (Phase 3). |
| 9 | **Small markup fixes in the sidebar**: hidden h1, close-note in the header, `aria-controls`, "waiting" text, darker amber for glyphs, the ungated pulse. | E9, E10, E13, E14, E15 | S | Done. `--amber-text` (#b35000, 5:1) for glyphs and thin edges. |
| 10 | **Demo pages: reflow, borders, landmarks, tables, the household table, status line**, mostly once in `tools/build-demo-systems.mjs` and `demo/assets/`. Check the films and the lab walk still pass afterwards (`node lab/baseline.mjs`, `node lab/film/record.mjs --no-voice`): they look for text and positions on these pages. | D1-D3, D5-D9 | M | Done. No text, ids, names or addresses changed. The skip link's target is a span before `<main>`, not an id on it, so pick mode's selectors don't change. "Current" in the blank To cell is in the table's hidden caption instead: the library reads that cell as a date. |
| 11 | **Site fixes that don't touch the pages being edited**: the hero's keys only while it has focus, and a pause; no focus into the game on load; forced colours; focusable scrollers; Reviewers at 320 px; the flowcard; the red. | S1-S3, S6, S11-S13, S16 | M | Done. New on the site: a Pause animation button by the hero, a Start playing button on the Play page. |

All of it is CSS, a few attributes and one change to `ui/dom.js`; none of it changes what Power Loader does.
About three days in all. It goes out in one publish (extension, demo and site together), and the release notes
say what changed for keyboard and screen-reader users.

### Phase 2: bigger pieces, still ours to do

1. **Automated checks in the tests.** axe-core vendored like the other third-party files (`tools/vendor.mjs`,
   pinned and checksummed, `check:vendor`), never fetched at test time.
   - The extension: an `a11y` step in the existing **Firefox suite** (`tests/tools/firefox-suite.mjs`), which
     already drives the real sidebar: run axe in each state it reaches, fail on any `serious` or `critical`
     violation, report the rest. It runs where the suite runs: locally through `tools/ci-local.sh --only firefox`
     before publishing, and on the **public repo's** pull requests (the `firefox` job in `ci.yml`), where minutes
     are free. Nothing new on the private repo, which runs no Actions.
   - The site: axe on every built page in `tools/check-site.mjs` (the `site` job, also public-only). **After** the
     training-page work lands, as that agent is editing `check-site.mjs` now.
   - The demo pages: axe on the hand-written pages and one of each generated page type, in the `test` job
     (`pnpm check:demo`), in jsdom if axe runs there acceptably, else in the Firefox suite.
   - A lab script (`lab/a11y.mjs`) for the sidebar walk with focus recorded after each action, as used for this
     audit, for quick local checks; not in CI (the lab never is).
   - Cost: a few seconds per job; no new job, so no new minutes on any repo.
2. **Everything E12 needs**: choosing a place on a page by keyboard (override and notes).
3. **The full case page at 320 px and 400% zoom** (E17), and the ⤢ button's wording.
4. **Demo forms that check themselves** (D4): required marks, hints, an error summary. Done with the films in mind:
   the how-to film fills `rent-review.html`.
5. **The training pages on the site**, once the work on them now in progress has landed: the same checks as the
   rest of the site, with the film's captions and transcript (see the site table).

### Phase 3: people, and the statement

1. **A manual test script**, `docs/accessibility-testing.md`, short enough to run before each release (about an
   hour): keyboard only through the rent support review; NVDA + Firefox on Windows through the same; Orca +
   Firefox on Linux for the start, clip and fill; Windows high contrast; Firefox zoom at 200% and 400% with the full
   case page; reduce motion on; the site and the game by keyboard. Each check says what should happen.
2. **A screen-reader pass with a real user**, someone who uses NVDA or JAWS for casework every day, on the demo
   systems, before claiming conformance. JAWS is what many UK public bodies issue; check with JAWS + Firefox too,
   or say it isn't tested.
3. **An accessibility statement** on the site (`site/accessibility.html`, linked from every footer), in the GOV.UK
   model form the regulations expect: what conforms, what doesn't and when it will be fixed, how it was tested,
   how to report a problem and the enforcement procedure. Organisations deploying Power Loader (HMRC) adapt it for
   their own statement; give them the text and the test results.
4. **Keep it**: new UI goes through the same focus/announce/target rules; the axe checks catch regressions.

## Decisions for the owner

1. **The conformance claim.** "Fully conforms to WCAG 2.2 AA" needs Phase 3's real-user pass and no known
   failures; until then "partially conforms" with the list. Which do you want to aim for, and by which release?
2. **The game.** Is it essential content or a fun extra? It has no time limit and no way to lose, which helps. If
   it is an extra (as it seems), the plan is S4, S5, S7, S9 and S10 (play when zoomed, its words in a live log, a
   pause, proper names, contrast) and a short text saying what it shows, and the statement says a canvas game
   can't be fully accessible. If it is meant to teach something the rest of the site doesn't, that lesson also
   needs a version that isn't a game.
3. **Who does the screen-reader testing**, and is there budget for a disabled user tester or an audit (for
   example from the Digital Accessibility Centre, which many government services use)?
4. **Where the statement lives**: one statement on the site for the add-on and site, which deploying organisations
   adapt; or a statement only for the site, and organisations write their own for the tool.
5. **A keyboard shortcut** (E7): which key. Alt+Shift+L is free in Firefox on Windows and Linux; organisations can
   change it in *Manage Extension Shortcuts*.

## Overlaps with work in flight

- **The site's training pages** (`site/setup.html`, `site/try.html`, `site/create.html`, the new training page,
  `tools/build-site.mjs`, `tools/check-site.mjs`) are being edited now. This plan doesn't touch them in Phase 1;
  they are audited and fixed in Phase 2, after that work lands, and the axe check goes into `check-site.mjs` then.
- **The films** (`howto-film.md`, `film-remake.md`) run on the demo pages and the real sidebar. Phase 1 changes to
  focus, wrapping and demo layout may move things the recorder checks: run both recorders without voice after
  Phase 1 items 1, 3 and 10. The films themselves need captions (they have `.vtt` from the recorder) and a text
  transcript wherever they are published (1.2.2 Captions; 1.2.3/1.2.5 Audio Description), and what the screen
  shows without words (the drawn stand-ins of Firefox's prompts, the race clocks) has to be said in the narration
  or the transcript. Check that when each film is finished.
- **The game** (`site/game/`) is being worked on by another agent: its findings (S4, S5, S7-S10) are in the site
  table for that work to pick up. S3 (focus on load) is in `site/play.html`, outside the game, and is in Phase 1.
