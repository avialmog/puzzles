<img src="icon.svg" width="96" height="96" alt="">

# Puzzles

A puzzle web app in Hebrew and English: play Sudoku, Word Search and Word Scramble,
or photograph a puzzle from a newspaper and import it.

- React 19 + TypeScript + Vite, `react-router-dom` (HashRouter)
- CSS Modules, no UI framework
- `i18next` — Hebrew and English, RTL-aware
- Progress is kept in `localStorage`; there are no accounts
- A Cloudflare Worker for the parts that need a server-held API key
- Vitest over the pure domain logic (109 tests)

## What it does

| Puzzle | Play | Scan from a photo | Solve |
|---|---|---|---|
| Sudoku | ✅ | ✅ | ✅ local solver |
| Word Search | ✅ | ✅ | ✅ local solver |
| Word Scramble | ✅ | — | — |
| Crossword | — | ✅ | ✅ via Claude |
| Arrow Crossword | — | ✅ | ✅ via Claude |
| Codeword | — | ✅ | ✅ via Claude |

Diagonal Sudoku, where both long diagonals also hold 1-9, can be played and scanned. A scan
that has several solutions as a regular Sudoku but one with the diagonal rule is taken to be
diagonal.

Sudoku and Word Search are solved locally — a backtracking solver and a word-placement
search, both covered by tests. The crossword family needs language knowledge, not an
algorithm, so those go to the Worker.

## Layout

```
src/domain/     pure logic, no React, no DOM, no vendor SDK — where the tests live
src/pages/      one folder per screen, with its CSS module
src/shared/     image processing, scan UI, progress store, i18n switcher, api base
src/locales/    he.json · en.json
worker/         the Cloudflare Worker — the only code that holds the API key
```

`src/domain/` holds no framework imports on purpose: generators, solvers, grid numbering,
clue parsing and prompt building are all testable without a browser. The Worker imports
the prompt builders straight out of it, so prompts stay under test even though they are
only ever sent from the server.

## Scanning a photo

The user frames the puzzle by tapping its four corners. The image is then
perspective-corrected into a square (`shared/imageProcessing` — homography, bilinear
sampling, per-cell extraction, ink-ratio detection of empty cells, and a grid-size
estimator for puzzles whose dimensions are not fixed).

The warp reads the **original image** off-screen, not the preview canvas on which the
corners were tapped: that canvas is capped at `MAX_DISPLAY_WIDTH` (420 px) and has the
corner markers painted over it, so reading pixels from it fed OCR a downscaled photo
with lines drawn across the puzzle border. `warpFromImage` rescales the tapped corners
into image space instead. Warping costs one pass per *output* pixel, so the sharper
source is no slower.

Reading the characters out of the cells runs **in the browser via `tesseract.js`**, one
cell at a time. Every scan screen then shows the result for review and correction before
it is accepted — the OCR is not trusted.

### Saving photos for testing

Every scan screen can keep the current photo on the device, in IndexedDB, together with
its corners and grid size. Opening it again restores all three, so the same scan can be
repeated after a change to the scanner. Saved photos can also be downloaded. Nothing is
uploaded.

### Language models

Every worker is created through `shared/scan/ocr.ts`; no screen talks to `tesseract.js`
directly. The models are committed under `public/tessdata`, so scanning needs no network:
the library would otherwise fetch them from a CDN on first use, which an app that keeps
its state in `localStorage` has no business depending on.

| File | Tier | Size | Why |
|---|---|---|---|
| `heb.traineddata.gz` | accurate | 2.1 MB | Hebrew is the hard case: whole clue lines, printed text |
| `eng.traineddata.gz` | fast | 1.9 MB | only ever asked for one character out of a whitelist, where the 10.9 MB model earns nothing |

Which model a scan uses follows the interface language, except for digit-only scans
(Sudoku, codeword numbers), which always use the English model because digits are the
same either way. Codeword cells go through `SINGLE_WORD` rather than `SINGLE_CHAR`,
since a cell there can hold a two-digit number.

## The Worker

`worker/` is a Cloudflare Worker with two POST routes:

| Route | Used by | Model |
|---|---|---|
| `/solve-crossword` | the three crossword screens | `claude-opus-5-6`, text-only, with thinking |
| `/read-grid` | a separate .NET MAUI port, not this app | `claude-opus-5-6`, vision |

Both force a tool call, so the model answers in a fixed shape rather than in prose.

Every solve request carries a `language`, taken from the interface language. It decides
which alphabet counts as a letter, and in Hebrew it adds the rule the puzzle depends on:
answers must use standard letter forms, never final (sofit) ones. A square belongs to
both its across and its down answer, so ending a word with ם would put a letter in it
that the crossing answer cannot use. `domain/crossword/letters.ts` states the rule, folds
any final form the model returns anyway, and is covered by tests.

`/read-grid` takes an image and returns a structured grid; it supports every puzzle type
including Sudoku, but no screen here calls it — the web app reads grids locally.

The key lives only in the Worker's `ANTHROPIC_API_KEY` secret. It is never shipped to the
browser and no request from the page carries it. Unlike the Netlify functions this
replaced, the Worker sits on its own origin, so it checks `Origin` against
`ALLOWED_ORIGINS` — otherwise any site could spend the API credit.

### Deploying it

```
cd worker
npx wrangler login
npx wrangler secret put ANTHROPIC_API_KEY
npx wrangler deploy
```

`ALLOWED_ORIGINS` in `wrangler.toml` already names the published site. Build the app with
`VITE_API_BASE` set to the address `wrangler deploy` prints.

`Origin` can be forged outside a browser, so also set a monthly spend limit on the API key.

## Known gaps

- **Hebrew OCR accuracy is unmeasured.** The Hebrew model is wired in and the whitelists
  are right, but nobody has yet checked it against real newspaper puzzles. Printed Hebrew
  is harder than printed English, and every scan screen stays reviewable for that reason.
- `ScanArrowCrossword.tsx` has a `useMemo` whose dependency changes every render, so it
  memoizes nothing (`oxlint` reports it).
- The build is one 413 KB chunk, so the five scan screens load even for a player who
  only wants Sudoku.
- Sudoku scanning now gets the full-resolution image and 100 px cells, but it is still
  Tesseract. `/read-grid` would read it in one call and far more accurately; wiring it up
  is a small change if per-scan cost is acceptable.

## Development

```
npm install
npm run dev        # vite
npm run test       # vitest
npm run lint       # oxlint
npm run build      # tsc -b && vite build
```

To work on anything that solves a crossword, run the Worker alongside it:

```
cd worker && npm install && npx wrangler dev   # listens on 127.0.0.1:8787
```

`src/shared/api/api.ts` defaults to that address in dev, so no configuration is needed
locally. A production build must set `VITE_API_BASE`; without it the app throws a named
error instead of silently POSTing to the static host.
