# The site in four parts: home, set up, try it, customise

**Status: In progress.** Planned 2026-12-03. The site and the films' place on it are built (branch
`site-sections`, see *Built* at the end); the films were recorded again on 2026-12-03 and wait to be uploaded
(*Then: the films again*).

Created: 2026-12-03, from the owner's request: the site should be

- **Home**: what Power Loader is and why you would want it, with the first film.
- **Set up Power Loader**: how to install it, with links to pages elsewhere that explain the basics (what an
  add-on is, the toolbar, permissions).
- **Try Power Loader**: the demo pages and the walk-throughs, with the how-to film.
- **Customise it for your organisation**: how to make your own local or private version.

Then both films are recorded again, with the Phase 1 sidebar (`accessibility.md`) and the new site and demo.

## What changes

### The tabs

`Home · Set up · Try it · Customise · ▶ Play` (in `TABS`, `tools/build-site.mjs`). The numbered training
levels go: they were one path, and there are now three for three kinds of reader (someone installing it,
someone trying it, someone deploying it).

**No address changes.** `/setup` and `/try` stay. `/advanced` stays and becomes the second half of *Try it*
(its tab shows *Try it* as current). `/create` stays and becomes part of *Customise* (a team building its own
flows is customising it). `/customise` is new. GitHub Pages has no redirects, the films show `/setup`, and other
pages and AMO's notes link the old addresses, so nothing moves. Anchors other pages link (`/setup#policy`,
`/how-it-works#choices`, …) keep working: where a section moves, the old page keeps a short paragraph with that
id pointing to its new place.

The *Next: level n* link at the foot of each page becomes a *Next* link along the reading order
Set up → Try it → Bigger cases (`/advanced`) → Customise → Create a flow. Titles lose "training, level n".

### Home (`site/index.html`)

- Keep: the hero, the case diagram, *Why it's a good idea*, *Who it's for*, the bay and the game.
- Add: **the first film** (`lab/film`, about three minutes: the job by hand today, building the flow, another
  caseworker using it), under the hero, with a poster, captions (`.vtt`, off by default: the films burn their captions into a strip under the picture), and its transcript
  under it in a `<details>`. No autoplay.
- Replace *Training* (the four levels) with **three cards**: *Set up Power Loader*, *Try it on our demo
  pages*, *Customise it for your organisation*, each a sentence on who it's for.
- The hero's buttons: *Set up Power Loader* and *Try it*. The bay's heading no longer says "Level 1"
  (the game's own words are the game's, and are left alone).

### Set up (`site/setup.html`)

For someone who has never installed an add-on.

- **Before you start**, short and plain, each with a link to Mozilla's own help: what an add-on (extension) is
  and how one is installed; getting Firefox; the Extensions button (the jigsaw) and pinning; why Firefox asks
  for permissions; changing an add-on's keyboard shortcut. Links go to `support.mozilla.org` and
  `mozilla.org` only, are checked to resolve (`check-site --external`), and are written as what they explain,
  not "click here".
- **A few words** box: add-on, sidebar, flow, case, forms library — one line each, linking to where each is
  shown.
- **Install** on one computer (the steps the how-to film shows: the link, Firefox's *continue*, **Add**, pin).
- **Open the sidebar**: the button, or **Alt+Shift+L**, and how to change the key.
- **Connect your team's forms library**, the privacy model and the AI gateway stay, as optional steps, then
  *Check it's ready*.
- **Moved to Customise**: *For a whole organisation* (installing by enterprise policy) and *Settings by policy,
  for IT*. Setup keeps one paragraph for each, with their ids, linking there.

### Try it (`site/try.html`, `site/advanced.html`)

- **The how-to film** at the top (install, connect the demo library, case 1001 by hand against Power Loader),
  with captions and transcript, as on Home.
- **The demo pages**: what they are (a made-up council, nobody real) and the list, moved up from the foot of
  the page.
- **Your first case**: the current walk-through.
- **Bigger cases**: a card linking `/advanced` (unchanged walk-through, retitled *Bigger cases*), and
  *Running the demo on your own computer* stays.

### Customise (`site/customise.html`, new; `site/create.html`)

For a team lead, IT or a security reviewer: how to make Power Loader your organisation's own, from least to
most work.

1. **Your own flows**: build flows for your own forms and pages; links `/create` (unchanged walk-through,
   retitled under Customise).
2. **Your own forms library**: where a team keeps its approved flows (a folder on any web server or a git
   host's raw files), how people connect, how it's checked (hashes), how a flow gets in (export, review).
3. **Settings for everyone, by Firefox policy**: install by enterprise policy, and the `3rdparty` settings
   (moved from Setup, with their ids).
4. **Your own build**: an organisation build with a policy file built into the signed package: what it can fix
   (AI on or off, endpoint and model, library, model files, the sites it may touch, no posting), and how to
   check and build one. From `docs/organisation-builds.md` (which stays the full reference; the page links it
   on GitHub), in the site's plain words, with one short sample policy file.
5. **Keep it private**: your own AI gateway (or none), the privacy model's files on an internal server, the
   demo and site you can run yourself.
6. **For your security team**: links `/how-it-works` and `/privacy`.

### The films on the site

The films are large (`base.mp4` 18 MB, `howto.mp4` 13 MB) and will be made again more than once, so they are
**not committed**. They are assets of one release on the public repository, tag `films`, replaced when a film is
made again, the way signed XPIs come in: `tools/fetch-releases.mjs` fetches them into `dist/films/`, and
`tools/build-site.mjs` copies them to `/films/` (`power-loader.mp4`, `.vtt`, `.jpg` poster, and the same for
`howto`). With no films fetched (a fresh clone, or before the first upload), the page shows the transcript
and no player, as `DOWNLOAD_LINK` falls back today, so the build and `check-site` pass either way.

- Encode for the web in the lab's recorder (`lab/film/kit.mjs` or a small `lab/film/web.mjs`): H.264,
  `+faststart`, at most 1280 wide, aiming under 10 MB each; poster from a frame.
- **Transcripts** are made from the films' scripts (`lab/film/script.mjs`, `lab/howto/script.mjs`) and the
  recorder's `.json`, written to `dist/films/<name>.html` fragments the build puts in place, and they say what
  the screen shows without words (the drawn Firefox prompts, the two clocks and their times): WCAG 1.2.2,
  1.2.3 and 1.2.5, as `accessibility.md` asks.
- The `<video>` has `controls`, `preload="metadata"`, `playsinline`, a `<track kind="captions">` (not `default`: see below), and a
  visible link to download it.

### Checks

- `pnpm build:site` and `pnpm check:site` pass with and without films in `dist/films/`.
- Every page keeps the Phase 1 rules: 24 px targets, the one focus outline, nothing cut short, no sideways
  scroll at 320 px.
- The writing follows the site's voice (British English, plain words, the owner's names for things: flow,
  step, case, forms library, policy file; never "profile").
- `tools/ci-local.sh --only site` before merging.

## Built (2026-12-03)

Everything under *What changes* and *Checks*, with these differences and details:

- **Tabs**: `Home · Set up · Try it · Customise · ▶ Play`. `/advanced` marks *Try it* and `/create` marks
  *Customise* with `aria-current="true"` (the page itself is `"page"`). The *Next* links follow `READING` in
  `tools/build-site.mjs`; Create a flow ends with *What next* (the library, GitHub, the game). The rule that
  demo links on guide pages open in a new tab covers the five `READING` pages.
- **Home**: the film block is headed *See it in three minutes*; the three cards are under *Where to start*,
  after *Who it's for*, where *Training* was. The bay's heading is *Or take a break: the game is through that
  door.* The canvas's description still says the door is marked Level 1, because the picture does.
- **Set up**: *Before you start* links Mozilla's pages for getting and updating Firefox, add-ons, the Extensions
  button, permission messages, optional permissions and extension shortcuts (and, under Install, removing an
  add-on). *Get Firefox* links `www.firefox.com`, where `mozilla.org/firefox/new/` now redirects. Mozilla's help
  pages answer automated requests with a bot check (200), so `check-site --external` passes them whatever the
  page; each was confirmed by Mozilla's own search listing instead. *A few words* is a glossary in a note. The old
  *For a whole organisation* and *Settings by policy* keep ids `organisation` and `policy` on two short
  paragraphs under *For IT*, linking `/customise#enterprise-install` and `/customise#policy`. *From source* stays
  under Install, with its own id.
- **Try it**: the walk-through's steps are `h3`s under *Your first case* (ids `load`, `start`, `clip`,
  `wrong-person`, `fill`, `finish`; `import` kept); *Bigger cases* is a card to `/advanced`.
- **Customise**: six numbered sections with a contents list; the sample policy file is the one at the top of
  `docs/organisation-builds.md`, which the page links on GitHub.
- **Films**: `<!-- film:<name> --> … {{FILM}} … <!-- /film -->` in a page marks the block. With a film, the
  player (poster, captions track, `preload="metadata"`, `playsinline`, a fallback link inside the video),
  links to download the film and its captions with size and length, and the transcript in a `<details>`; with
  only the `.html`, the transcript; with neither (a fresh clone, or no `films` release yet), the block is left
  out, heading and all, since a transcript can only arrive with the films. `.mp4` without its `.vtt` and `.jpg`
  fails the build. The transcript fragment is refused if it holds scripts, styles, frames, forms or handlers.
  `tools/fetch-releases.mjs` now takes only `v*` tags as add-on releases (a `films` release would otherwise be
  read as one) and fetches the `films` release's assets when it exists, leaving `dist/films/` alone when it
  doesn't. `tools/serve-site.mjs` serves `.mp4` and `.vtt` and answers range requests.
- **`lab/film/web.mjs`** makes `dist/films/` from `dist/lab/`: CRF 26 (a fitted two-pass bitrate if over
  9.5 MB), AAC 96 kb/s mono, `+faststart`, 1280 wide; the poster from *Clip this page* (first film) and from the
  two clocks (how-to). From the current recordings: `power-loader.mp4` 7.3 MB (2:56), `howto.mp4` 5.5 MB (2:30).
  What the screen shows is `SHOWS` in each film's `script.mjs`, keyed by line, with `{figures}` from the
  recorder's `.json` (the clocks, the pace, the boxes copied and filled).
- **Captions twice**: both films already carry their captions in the strip under the picture, so with the
  `.vtt` on by default the words show twice (the track's cues sit over the strip). Re-recording could drop the
  strip, or the track could be left off by default; decided 2026-12-03: the strip stays (it shows everywhere, downloads included) and the track is off by default, there for anyone who wants the player's own captions.

## Then: the films again

**Done 2026-12-03** (on `main`, after the site and Phase 1 landed), except the upload in 5:

1. `lab/howto/download.html` is the top of the new *Set up* page and its *1. Install the add-on* section, with
   the site's header and tabs; the link *the latest signed release* is pressed where a yellow button was.
2. Both recorders passed `--no-voice` first time: Phase 1 moved nothing their checks look at. Fixed only what the
   frames showed: the how-to film's pointer was left over the site's address on the end card.
3. One line's words changed, and one clip was made again (one take): the how-to film's `end`, *The training pages
   on the website go further.* → *The Try it and Customise pages on the website go further.* The first film's
   words are unchanged. `SHOWS` corrected where the screen differs (`howto-film.md`, `film-remake.md`).
4. Recorded with voice, encoded (`lab/film/web.mjs`): `power-loader.mp4` 2:56, 7.7 MB; `howto.mp4` 2:29, 5.8 MB,
   with Power Loader at 39.3 s against 201.35 s by hand. `pnpm build:site` and `pnpm check:site` pass with them,
   and the films and transcripts show on Home and Try it.
5. Uploading to the `films` release on the public repository is an outward step: the owner is asked first, and it
   goes with the next `tools/publish.sh`. **Not done.**
