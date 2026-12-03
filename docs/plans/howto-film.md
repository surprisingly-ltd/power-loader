# The how-to film: work a case with a ready-made flow

**Status: In progress.** Built and recorded with voice (one take a line), and recorded again on the Phase 1 sidebar and the new *Set up* page; waits for the owner to watch and listen. Reviewed 2026-12-03.

Created: 2026-12-03. A second film beside the first (`film-remake.md`, `lab/film/`). The first says what Power
Loader is for and why. This one shows a newcomer how to use it: install the add-on, open the sidebar, connect the
demo library, and work the rent support review on the demo's made-up case 1001. It races the same case done by
hand to show how much quicker it is.

## What's built

`node lab/howto/record.mjs` records `dist/lab/howto.mp4` (with `.vtt` and `.json`), checking every line against
the screen as it goes. With voice it is 2 minutes 29 seconds (shorter than the four to five minutes guessed above: part 1 takes about a minute, and Power Loader is quick) long.

- **The two times** (case 1001, from the work queue open to *Submit review*): **Power Loader 39 seconds (39.3 s)**, at real
  speed with auto-clip on, every pause for the narration included; **by hand 3 minutes 21 seconds (201.35 s)**, scripted at the pace below.
  When Power Loader had submitted, the by-hand run was 61 seconds in; the rest of it plays 11.7 times faster, its clock
  with it. (The first recording, before Phase 1 of `accessibility.md`: Power Loader 41.2 s, by hand 201.35 s.)
- **Part 1** is the lab with `?addon=new&library=none`: a stand-in for the website's *Set up* page
  (`lab/howto/download.html`: the top of `site/setup.html` and its *1. Install the add-on* section, the link
  *the latest signed release* pressed; its address shown as `powerloader.surprisingly.ltd/setup`), then Firefox's screens
  drawn in `lab/shell/firefox.js`: *Firefox prevented this site from asking you to install software* (an extra
  screen, not in the draft: Firefox shows it for any site other than its own add-ons site), *Add Power Loader?*
  with what it asks for, *Power Loader was added*, the jigsaw's Extensions menu with Power Loader's cog and
  *Pin to Toolbar*, and the button arriving in the toolbar. The sidebar loads when that button is pressed and its
  real first run opens at Settings with *Welcome to Power Loader*; the address is typed into the real Forms
  library card and **Connect** pressed; the shell's `permissions.request` shows a drawn *Power Loader requests
  additional permissions* (*Access your data for localhost*) and waits for **Allow**; the real sync follows, and the
  Case tab lists the library's flows.
- **The by-hand run** is `lab/howto/byhand.html` and `.js`, on the first film's desk (`lab/film/desk.js`, now
  shared with `before.js`): the case system's window and, once opened from the case, the form's window. It opens
  case 1001 from the queue, the form from the case, copies the case's eight values, opens the rent account (a link)
  and the income record (typed address), copies two from each, opens the client's messages and reads all six,
  copying two from message 4, types the recommendation and presses *Submit review*. Each step takes exactly its
  time in `lab/howto/pace.js`; the recorder stops if the run is more than 0.8 s off the sum, or if any step
  overruns. It is recorded in a browser of its own, so its visits don't change the queue the lab shows.
- **Power Loader's run** stars and starts the flow, opens case 1001 as the open step says, ticks auto-clip in the
  case step (which clips the case), takes **Next** to the rent account and the income record (both auto-clipped),
  presses *Fetch 6 pages*, then fills the form (*Fill 14 boxes*: the recorder checks it is the same fourteen the
  by-hand run copies), types the same recommendation at the same speed, and submits. Its clock starts at the
  `start` line, with the work queue open and nothing done, and stops at the submit click.
- **Putting it together** (`ffmpeg`, in `record.mjs`): each picture's frames are laid on the film's timeline; the
  by-hand picture covers the lab's for `byhand`, shrinks over a second into a bordered window bottom right (36%),
  runs there in step, and at `done` grows back and plays faster to its end, held for a moment on its finish; under it
  the lab has drawn both times, and then the name.
- `lab/film/voiceover.mjs --film howto` made the clips (`lab/howto/audio/`), in the first film's voice and settings.
  The first film's recorder now shares the screencast, pointer and checks with this one (`lab/film/kit.mjs`) and
  still records (`node lab/film/record.mjs --no-voice`).

### Words changed from the draft, to match the screen

- `install`: Firefox first stops a download from a site that isn't its own, so: *Press the link on its website,
  let Firefox continue, and when it asks whether to add it, choose **Add**.*
- `pin`: Pin is in Power Loader's own menu in the Extensions panel: *From Power Loader’s menu there, choose
  **Pin to Toolbar**, so its button is always in view.*
- `sidebar`: names what the first run shows: *It stays open from page to page. The first time, it opens at
  **Settings**, with what to set up.*
- `allow`: the flows are on the Case tab: *…and on the **Case** tab its flows are ready to start.*
- `start`: on the work queue the first step has no green button; it says to open the case: *…and the open step says
  what to do next: here, open the case.*
- `autoclip`: auto-clip is turned on in the case step, and the green button reads *Next*: *Turn on auto-clip, and
  opening a page is enough: each value is outlined, then gathered into the case. The green **Next** button takes
  you on.*
- `fill`: *One press reads the client’s messages without opening them.* (the draft's first sentence, made active).
- `end`: the run takes about a dozen presses, more than "a few": *Install once and connect
  the library once. After that, each case is the flow’s steps, a press at a time.*
- `intro`, `library`, `byhand`, `race`, `done`: as drafted.

### Recorded again on the Phase 1 sidebar and the site in four parts (2026-12-03)

After Phase 1 of `accessibility.md` (focus, wrapping, errors that stay, messages above the footer) and the site
in four parts (`site-sections.md`):

- `download.html` now matches the new *Set up* page: its header and tabs (*Set up* current), *Set up Power
  Loader*, the lede, and *1. Install the add-on* with the page's four steps; the link *the latest signed release*
  is what's pressed, where a yellow *Add Power Loader to Firefox* button was. The sections between (*Before you
  start*, *A few words*) are left out so the install step is in view. `install` ("Press the link on its website")
  stays true.
- `end`: there are no training pages now. *The training pages on the website go further.* became *The Try it
  and Customise pages on the website go further.* (written without bold: the words aren't on the screen at
  that moment; 30 words). Its clip was made again, one take; no other line's words changed.
- `--no-voice` passed every check first time: Phase 1 didn't move anything the recorder looks at. Not changed in
  `extension/` or `demo/`.
- `SHOWS`: `intro` and `install` describe the link, not a button; `sidebar` quotes *Done for now: go to the Case
  tab* as the sidebar writes it.
- The pointer was left on the end card, over the site's address; it now moves aside under the by-hand picture
  before the times come up.

## Who it is for

Someone who has **never used a browser add-on**. So the film says what an add-on is, where Firefox keeps its
button, what the sidebar is, and why Firefox asks before an add-on reads a site. It doesn't explain building flows
(the first film does) or the AI (not used here).

## Decisions (owner, 2026-12-03)

1. **Installing is shown with drawn stand-ins** of Firefox's own screens: the *Add Power Loader?* prompt, the
   jigsaw (Extensions) menu with its pin, and the prompt to allow access to a site. Drawn in HTML from scratch,
   like the Notepad, Word and Excel mock-ups in the first film: no Mozilla logos, icons or fonts copied.
2. **The flow is the rent support review**, from the demo library, on case 1001 (Sophie Harrison, NC-5347).
3. **How much quicker, as a race.** "Start with the manual one, but scripted. Then move it to a small
   window-in-window and use most of the space to show the Power Loader version with auto-clip on. Then when Power
   Loader is finished keep its finish time up, re-expand the manual version and speed it up, along with its clock,
   to show how long it takes."

## The story

About four to five minutes. Two parts.

### Part 1: set up (about 1 minute 20 seconds; untimed)

| # | id | Line (draft) | On screen |
|---|---|---|---|
| 1 | `intro` | This shows how to work a case with Power Loader, using a ready-made flow and a made-up council. Nobody in it is real. | The stand-in browser on the demo's home page; no sidebar. |
| 2 | `install` | Power Loader is an add-on: a small program that adds to Firefox. From its download page, press the link, and Firefox asks whether to add it. Choose **Add**. | A stand-in download page; the drawn *Add Power Loader?* prompt; **Add** pressed; *Power Loader was added*. |
| 3 | `pin` | Firefox keeps add-ons behind the jigsaw button in its toolbar. Pin Power Loader there, so its button is always in view. | The drawn Extensions menu; the pin; the Power Loader button appears in the toolbar. |
| 4 | `sidebar` | Press that button, and the sidebar opens beside the page. It stays open as you move from page to page, and it is where you work a case. | The real sidebar opening (first run: it opens at Settings). |
| 5 | `library` | A team keeps its flows in a forms library. In **Settings**, enter the library’s address, and press **Connect**. | The real Settings, the address typed, **Connect**. |
| 6 | `allow` | Firefox asks before an add-on reads a new site. Choose **Allow**. Power Loader checks the library, and its flows are ready to start. | The drawn site-access prompt, **Allow**; the sidebar lists the library's flows. |

### Part 2: the race (both clocks are real; see *Honesty*)

| # | id | Line (draft) | On screen |
|---|---|---|---|
| 7 | `byhand` | First, a case done by hand, as the council’s procedure says: open each system, find each detail, copy it, and paste it into the form. | The by-hand run, full screen, its clock in the corner. |
| 8 | `race` | Now the same case with Power Loader. The by-hand version carries on in the corner, and each clock shows how long it has taken. | The by-hand run shrinks to a window-in-window; the lab browser fills the frame, its own clock starting. |
| 9 | `start` | Star the rent support review and start it. Its steps are listed in order, and the green button is always the next thing to do. | Star, start, the steps, the green button. |
| 10 | `autoclip` | With auto-clip on, opening a page is enough. Each value is outlined, then gathered into the case, and the green button takes you on. | Work queue → case 1001 → rent account → income record, auto-clipped. |
| 11 | `fill` | The client’s messages are read without opening them. Then one press fills the form: check it, add your recommendation, and submit it yourself. | The fetch step; *Fill n boxes*; the reason typed; submit. Power Loader's clock stops at submit. |
| 12 | `done` | Power Loader is done. By hand, the same case is still going: here it is, sped up, to the end. | Power Loader's finish time stays on screen; the by-hand run grows back to full and plays fast, clock and all, to submit. |
| 13 | `end` | Install once, connect the library once, and every case after that is a few presses. The training pages on the website go further. | Both times side by side; then the name. |

The rules for a line are the first film's (`lab/film/script.mjs`): one or two sentences, 15 to 35 words, written
to be heard, **bold** for words on the screen, **no numbers spoken** (the clocks and the screen show them). Check
every line against the sidebar as built and change the words to match it; record what changed here.

## Honesty

The film's rule stays: **it only says what is true of the screen**, and the recorder stops if the screen disagrees.
For the race in particular:

- **Each clock is part of its own picture**, drawn by its own page from the time of its own recording. When a
  picture is sped up, its clock speeds up with it, so the time it shows is always the run's own.
- **Power Loader is never sped up in the race.** Its run is real time, at a person's pace: a short look (about a
  second and a half) before each press, and the pauses the narration needs. Pauses only make it slower, so the
  comparison is conservative. Its clock stops when the form is submitted.
- **The by-hand run is scripted at a stated steady pace**, and the screen says so (small print under its clock,
  e.g. *By hand, scripted at a steady pace*). The pace, from the intranet procedure's steps, kept modest:

  | Action | Time |
  |---|---|
  | Open a system or page (link or bookmark) and find the right part | 6 s |
  | One copy and paste: select, copy, switch window, find the box, paste | 7 s |
  | Open one of the client's messages and read it | 10 s |
  | Find the recommendation box and click into it | 1 s |
  | Type the recommendation | the same text, at the same typing speed, in both runs (0.15 s a character) |
  | Press Submit review | 2 s |

  It covers what the flow covers, up to submitting the form: the work queue, case 1001, the Harbour Homes rent
  account, the income record, all six of the client's messages, the fourteen boxes (the first film's `COPIES`),
  the recommendation, submit. It doesn't add the scratchpads or anything the flow run doesn't do. Its clock stops
  at submit too. These figures live in one place in the code (`lab/howto/pace.js`), and the plan and the code
  agree. (The two rows for finding the box and pressing submit were added while building; the figures in the
  first draft had no time for either.)
- **Both runs start from the same point**: the work queue open, nothing done. Setting up (part 1) is outside both
  clocks.
- If Power Loader's time isn't clearly shorter, that is a finding to report, not something to tune away.

## How it is made

`lab/howto/`, beside `lab/film/`, reusing its machinery rather than copying it where it can:

- `script.mjs`: the lines and the voice (Isla Skye on Eleven v4, the first film's settings).
- **Voice**: `lab/film/voiceover.mjs` made to take a film (`--film howto`, reading `lab/howto/script.mjs` and
  writing `lab/howto/audio/`), not a copy of it. One take a line; the owner flags lines to remake.
- **The by-hand run**: `byhand.html` and `.js`, grown from `lab/film/before.html`: the real demo pages in windows
  on a desktop, the pointer, a *Copied* chip, the clock, and the pace table above as constants.
- **Firefox stand-ins**: drawn by the lab shell in film mode (`lab/shell/`): the add-on prompt, the Extensions
  menu and pin, the toolbar button appearing, and a site-access prompt shown when the sidebar calls
  `permissions.request` (the shell's stand-in returns `true` at once today; in film mode it waits for **Allow**).
  The sidebar pane is hidden until the toolbar button is pressed.
- **The fresh browser**: nothing set up, not even the library's address (a new `?library=none`, or similar), so
  the sidebar's real first run and the real **Connect** are filmed.
- **Recording**: `record.mjs` records two pictures with the lab's screencast: the by-hand run, and the lab
  (part 1, then the Power Loader run). It keeps the moments that matter (each line, the race start, each finish).
- **Putting it together** with ffmpeg: part 1 full frame; the by-hand run full frame for `byhand`; then the lab
  full frame with the by-hand run scaled into a corner (a window-in-window with a border), the two in step in real
  time; at Power Loader's finish, its picture holds with its time showing (a small card) while the by-hand run grows
  back to full frame and plays sped up to its own finish; then the end card with both times.
- Output: `dist/lab/howto.mp4`, `.vtt` and `.json` (the two times, the pace, the lines).

## Still to do

- The owner watches and listens. Lines to remake: `node lab/film/voiceover.mjs --film howto --only <id> --force`,
  then `node lab/howto/record.mjs --reuse-byhand` (the by-hand run is kept in `dist/lab/howto-byhand/` and recorded
  again by itself if `pace.js` changes).
- Firefox's screens are drawn from memory of Firefox 140 and are approximate in wording (the install and site
  prompts in particular); worth a look beside a real Firefox before the film is shown outside.

## Done when

- `node lab/howto/record.mjs --no-voice` passes every check; then the voice is made (one take a line) and the film
  recorded with it, and watched through once (the checks prove the words, not that the pointer is in the right
  place). The first film still records (`node lab/film/record.mjs --no-voice`).
- `lab/README.md` describes the second film; this plan says what was built and the two times.
