# inode-studio architecture

Narrated vertical videos (Instagram 1080x1920) with a 16:9 twin (LinkedIn 1920x1080), made from code.

## The pipeline

```
choose a theme      tools/themes.py                     list the looks; the owner picks one
start a piece       tools/new_piece.py <group>/<slug> --theme <name>
facts               motion/<group>/<slug>/run/          local measurement script + log (fact-checker agent re-runs it)
script              beats.json                          one beat per idea: "show" (screen/subtitles), "say" (voice, [[word|phonemes]])
voice               explainer/voice.py                  Kokoro TTS -> voice/voice.wav + voice/timings.json (word times)
verify voice        tools/verify_voice.py               transcribes each beat; every phoneme-marked term must be heard
page                page.html                           the theme's template + content; every frame is a pure function of time t
stills + review     render.js <piece> <t...>            then the video-reviewer agent
render              explainer/frames/render.js          4 Chromes draw PNG frames -> ffmpeg -> out/<slug>.mp4 (+ --landscape)
sound               explainer/mix.py                    cues from the page (pen, taps, cuts) + ambient bed -> audio.wav
check               tools/check_video.py                every frame decoded and checked for breaks
cover + caption     cover.html, meta.json               clean covers in both shapes; layered caption
publish (local)     tools/publish.py                    copies the finished files into videos/<topic>/<part>/<version>/ (nothing goes online)
post                videos/POSTING.md                   the queue (generated): what to post next, which folder; --posted marks one done
```

## Folders

| Folder | What lives there |
|---|---|
| `explainer/frames/runtime.js` | the timeline engine: frames, appear/fade, pens, subtitles; `window.renderFrame(t)` |
| `explainer/frames/render.js` | render command line; modules in `explainer/frames/render/` |
| `explainer/frames/render/` | `capture.js` (Chrome, frames, settle wait, profiling), `encode.js` (ffmpeg settings), `workers.js` (parallel ranges + join), `progress.js` |
| `explainer/frames/themes/<name>/` | one folder per theme: `theme.json`, CSS, JS, assets, `template.html` |
| `explainer/voice.py`, `explainer/mix.py` | narration and sound |
| `explainer/*` (build.py, kit.js, scenes.py, ...) | the older whiteboard kit, used only by the first inode episodes |
| `tools/` | small single-purpose scripts (themes, new piece, verify, check, publish, status, surface/leaf bakers) |
| `motion/<topic>/<NN-part>/` | a video's sources (not in git): beats, page, voice, run, out; named like `videos/`, deleted once published |
| `measurements/<topic>/` | the local measurement scripts and results our on-screen numbers come from (kept after the source is deleted) |
| `videos/<topic>/[<part>/]<version>/` | finished files to post (not in git): instagram.mp4, linkedin.mp4, both covers, caption.txt; `videos/POSTING.md` is the generated queue |
| `archive/` | compressed old or replaced pieces; `archive/INDEX.md` says what each is and how to restore it |
| `brand/references/` | the owner's references and study cards (`studies/`) |
| `.claude/` | the playbook skill, the reviewer and fact-checker agents, hooks |

## Themes

A theme is a package. `theme.json` is its single source of truth: what it is for, what it extends, the files to load in
order (`css`, `js_before_runtime`, `js_after_runtime`), its components with usage, its variants, an example piece and a
preview image. Themes form a short chain and never reach sideways:

```
base  ── field ── notebook
   │         └─ punch
   └─ card
```

- **base**: frames, element timing, subtitle structure, the 16:9 stage. No colours, fonts or figures.
- **field**: forest green, leaf light, cream ink people (`#stand #think #point #work #hold`), brush capitals.
- **notebook**: field + one notebook sheet the camera zooms into (the default explainer format).
- **punch**: field + one huge lowercase punchline and tiny flat figures.
- **card**: one idea per card on a plain page (white, or `data-page="green"` paper); thin coloured stick people,
  line icons, vectors in JetBrains Mono, math in STIX Two.

Add a theme: make `themes/<name>/` with `theme.json`, its files and `template.html` (load lines in the order the json
gives), then run `tools/themes.py check`. Never edit an approved theme's look for one video; add a variant instead.

## Rendering, measured (2026-10-24, 16 GB Mac)

Per frame at `--scale=2`: screenshot about 260 ms (the bottleneck), settle wait about 65 ms, drawing 1 ms, encoder wait
under 10 ms. 4 workers by default (9.2 frames/s; 6 gives only 10.4). Motion blur is the default (drawn at 60 fps,
each output frame blends a pair): a 65 s video takes about 10 minutes per shape; `--no-blur` halves that for drafts.
The settle wait stays at the proven `full` setting; see `render/capture.js` for what each faster setting broke.
Only delivery files are written: no masters.

Re-renders draw only what changed. Frames are cut into 2 s chunks; each chunk is cached in `out/cache/` under a
hash of what is visible in every one of its frames (fingerprinted from the page state, about 1 ms a frame) plus the
engine and theme files, timings and settings. Measured on a 65 s draft: first render 77 s, unchanged re-render
10 s, one word changed on one card 27 s (6 of 33 chunks drawn, the rest reused; result identical to a fresh
render apart from Chrome's own sub-pixel text jitter). An edit to an engine or theme file redraws everything.
`--draft` (1x, no blur, `<name>-draft.mp4`) is for previews.

## Rules that are enforced, not remembered

- `.claude/hooks/prepublish.sh`: no publish without verified narration, 0 broken frames and a minimal caption.
- `.claude/hooks/no-dashes.sh`: no em or en dashes.
- `tools/verify_voice.py`: a beat fails if any phoneme-marked term is not heard (small and medium Whisper models).
- `tools/themes.py check`: themes, files and templates agree.

## The studio page

`npm run studio` opens a page with every video. It reads the project's files on each request and keeps no data of its
own. `studio/library.mjs` reads and writes them, `studio/server.mjs` serves them to this machine only, and
`studio/compose.mjs` with `studio/public/bridge.js` plays a film without a render.

Where a video stands comes from `meta.json`, in this order:

1. `status: "dropped"` is set aside; `status: "posted"` is posted.
2. `stage`, when it is written: `idea`, `story`, `visuals`, `review`, `ready`, `posted` or `aside`.
3. Otherwise, what exists: a finished file in `videos/` is ready to post, a render is in review, a film is in visuals,
   beats or storylines are in story, and nothing yet is an idea.

Other fields the page uses: `title`, `series`, `project` (default `Binary Semaphore`), and `waiting`, a question for the
owner: `{"question": "...", "options": [{"key": "A", "label": "...", "detail": "..."}]}`. The choice is added to it as
`answer` and `answered` (the date), and as one line in `BRIEF.md`. A beat in `beats.json` may have a `name`, which
labels its scene.

Notes live in the piece's `notes.json`: `id`, `time`, `scene` and `offset` (seconds into that scene, which wins over
`time` while the scene exists), `text`, `status` (`open` or `fixed`), `created`, `fixed` and `change`. Pictures of scenes
and of the frame each note was written on are in the piece's `.studio/` folder; it can be deleted at any time. "Mark as
posted" runs `tools/publish.py`, which keeps the posting rules. "Approve and
render" runs `tools/render_final.sh` and then `tools/qa.py`, one video at a time; the last result and the full log are
in `.studio/render.json` and `.studio/render.log`.
