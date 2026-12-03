# The how-to film: work a case with a ready-made flow

**Status: Ready for development.** Decisions settled by the owner on 2026-12-03; being built. Reviewed 2026-12-03.

Created: 2026-12-03. A second film beside the first (`film-remake.md`, `lab/film/`). The first says what Power
Loader is for and why. This one shows a newcomer how to use it: install the add-on, open the sidebar, connect the
demo library, and work the rent support review on the demo's made-up case 1001. It races the same case done by
hand to show how much quicker it is.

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
  | Type the recommendation | the same text, at the same typing speed, in both runs |

  It covers what the flow covers, up to submitting the form: the work queue, case 1001, the Harbour Homes rent
  account, the income record, all six of the client's messages, the fourteen boxes (the first film's `COPIES`),
  the recommendation, submit. It doesn't add the scratchpads or anything the flow run doesn't do. Its clock stops
  at submit too. These figures live in one place in the code, and the plan and the code agree.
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

## Done when

- `node lab/howto/record.mjs --no-voice` passes every check; then the voice is made (one take a line) and the film
  recorded with it, and watched through once (the checks prove the words, not that the pointer is in the right
  place). The first film still records (`node lab/film/record.mjs --no-voice`).
- `lab/README.md` describes the second film; this plan says what was built and the two times.
