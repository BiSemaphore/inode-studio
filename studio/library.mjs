// What the studio knows about every video, read from the project's files each time. The files are the only source of
// truth: motion/<topic>/<part>/ is where a video is made, videos/<topic>/<part>/<version>/ is where it is posted from.
import fs from 'node:fs';
import path from 'node:path';

export const STAGES = ['idea', 'story', 'visuals', 'review', 'ready', 'posted', 'aside'];

const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const mtime = (p) => { try { return fs.statSync(p).mtimeMs; } catch { return 0; } };
const dirs = (p) => (isDir(p) ? fs.readdirSync(p).filter((n) => !n.startsWith('.') && isDir(path.join(p, n))) : []);
const posix = (p) => p.split(path.sep).join('/');

function readJson(file, problems) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return null; }
  try { return JSON.parse(text); } catch (e) {
    problems.push(`${path.basename(file)} is not valid JSON: ${e.message}`);
    return null;
  }
}
const record = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

/** Where a video stands. A written "stage" wins, then the posting status, then what has been made so far. */
export function stageOf(meta, made) {
  if (meta.status === 'dropped') return 'aside';
  if (meta.status === 'posted') return 'posted';
  if (STAGES.includes(meta.stage)) return meta.stage;
  if (made.finished) return 'ready';
  if (made.render) return 'review';
  if (made.film) return 'visuals';
  if (made.beats || made.storylines) return 'story';
  return 'idea';
}

const words = (folder) => {
  const s = folder.replace(/^\d+-/, '').replace(/-/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const newest = (dir, ext) => (isDir(dir) ? fs.readdirSync(dir) : []).filter((n) => n.endsWith(ext) && !n.startsWith('.'))
  .map((n) => path.join(dir, n)).sort((a, b) => mtime(b) - mtime(a))[0] || null;

function finishedFolders(root) {
  const out = [], base = path.join(root, 'videos');
  const walk = (dir, depth) => {
    if (fs.existsSync(path.join(dir, 'instagram.mp4')) || fs.existsSync(path.join(dir, '.meta.json'))) { out.push(dir); return; }
    if (depth < 3) for (const n of dirs(dir)) walk(path.join(dir, n), depth + 1);
  };
  walk(base, 0);
  return out;
}

const first = (root, files) => { const f = files.find((p) => p && fs.existsSync(p)); return f ? posix(path.relative(root, f)) : null; };

function describe(root, { piece, finished }) {
  const problems = [], from = (dir, name) => (dir ? path.join(dir, name) : null);
  const own = piece ? readJson(from(piece, 'meta.json'), problems) : null;
  const sent = finished ? readJson(from(finished, '.meta.json'), problems) : null;
  const meta = { ...record(sent), ...record(own) };
  const made = {
    film: !!piece && fs.existsSync(path.join(piece, 'index.html')) && isDir(path.join(piece, 'compositions'))
      && fs.readdirSync(path.join(piece, 'compositions')).some((n) => n.endsWith('.html')),
    beats: !!piece && fs.existsSync(path.join(piece, 'beats.json')),
    storylines: !!piece && fs.existsSync(path.join(piece, 'STORYLINES.md')),
    render: piece && (newest(path.join(piece, 'renders'), '.mp4') || newest(path.join(piece, 'out'), '.mp4')),
    finished: !!finished && fs.existsSync(path.join(finished, 'instagram.mp4')),
  };
  const dir = piece || finished;
  const waiting = record(meta.waiting);
  return {
    id: posix(path.relative(root, dir)),
    title: typeof meta.title === 'string' && meta.title ? meta.title : words(path.basename(dir)),
    series: typeof meta.series === 'string' ? meta.series : '',
    project: typeof meta.project === 'string' ? meta.project : 'Binary Semaphore',
    slug: meta.slug || null,
    stage: stageOf(meta, made),
    posted: meta.posted || null,
    order: Number.isFinite(meta.order) ? meta.order : 999,
    live: made.film,
    video: first(root, [from(finished, 'instagram.mp4'), made.render]),
    cover: first(root, [from(finished, 'instagram-cover.png'), from(piece, 'cover/cover-reel.png'), from(piece, 'out/cover-reel.png')]),
    folder: finished ? posix(path.relative(root, finished)) : null,
    waiting: waiting.question && !waiting.answer ? { question: waiting.question, options: waiting.options || [] } : null,
    problems,
  };
}

/** Every video once, even when it exists both where it is made and where it is posted from. */
export function listVideos(root) {
  const bySource = new Map(), alone = [];
  for (const dir of finishedFolders(root)) {
    const source = record(readJson(path.join(dir, '.meta.json'), [])).source;
    const piece = typeof source === 'string' ? path.join(root, source) : null;
    if (piece && isDir(piece) && piece.startsWith(path.join(root, 'motion') + path.sep)) bySource.set(path.resolve(piece), dir);
    else alone.push(dir);
  }
  const out = [], base = path.join(root, 'motion');
  for (const topic of dirs(base).filter((t) => t !== 'examples')) {
    for (const part of dirs(path.join(base, topic))) {
      const piece = path.join(base, topic, part);
      out.push(describe(root, { piece, finished: bySource.get(piece) }));
    }
  }
  return [...out, ...alone.map((finished) => describe(root, { finished }))];
}

const clip = (s, n = 4) => s.split(/\s+/).slice(0, n).join(' ').replace(/[.,:;!?]+$/, '');

/** The scenes of a video: one per narrated beat, else one per scene file, with where each starts. */
function scenesOf(piece) {
  const timings = readJson(path.join(piece, 'voice/timings.json'), []);
  const beats = record(readJson(path.join(piece, 'beats.json'), [])).beats;
  if (Array.isArray(timings) && timings.length) {
    return timings.map((t, i) => {
      const beat = record(Array.isArray(beats) ? beats[i] : null);
      const said = beat.show || (t.words || []).map((w) => w[0]).join(' ');
      return { id: beat.id || `scene-${i + 1}`, name: beat.name || clip(said) || `Scene ${i + 1}`, start: i ? t.start : 0 };
    });
  }
  let index = '';
  try { index = fs.readFileSync(path.join(piece, 'index.html'), 'utf8'); } catch { return []; }
  return [...index.matchAll(/<div\b[^>]*\sdata-composition-src="[^"]*"[^>]*>/g)].map(([tag]) => {
    const get = (k) => (tag.match(new RegExp(`\\s${k}="([^"]*)"`)) || [])[1];
    return { id: get('data-composition-id'), name: words(get('data-composition-id') || 'scene'), start: parseFloat(get('data-start')) || 0 };
  }).sort((a, b) => a.start - b.start);
}

/** Changes whenever a file that the live film is made from changes. */
export function versionOf(piece) {
  let latest = 0;
  const look = (p, depth) => {
    latest = Math.max(latest, mtime(p));
    if (isDir(p) && depth < 3) for (const n of fs.readdirSync(p)) if (!n.startsWith('.')) look(path.join(p, n), depth + 1);
  };
  for (const n of ['index.html', 'compositions', 'assets', 'beats.json', 'voice/timings.json']) look(path.join(piece, n), 0);
  return Math.round(latest);
}

export function videoDetail(root, id) {
  const v = listVideos(root).find((x) => x.id === id);
  if (!v) return null;
  const dir = path.join(root, id), piece = id.startsWith('motion/');
  let caption = null;
  if (v.folder) try { caption = fs.readFileSync(path.join(root, v.folder, 'caption.txt'), 'utf8'); } catch { /* none yet */ }
  return { ...v, caption, scenes: piece ? scenesOf(dir) : [], version: piece ? versionOf(dir) : 0 };
}

/** The real path of a file inside one known video folder, or null. Links that leave the folder are refused. */
export function resolveFile(root, relative) {
  const parts = relative.split('/');
  if (relative.includes('\0') || relative.includes('\\') || parts.some((p) => !p || p.startsWith('.'))) return null;
  const known = listVideos(root).flatMap((v) => [v.id, v.folder]).filter(Boolean);
  const home = known.find((k) => relative.startsWith(k + '/'));
  if (!home) return null;
  try {
    const real = fs.realpathSync(path.join(root, relative)), base = fs.realpathSync(path.join(root, home));
    return real.startsWith(base + path.sep) && fs.statSync(real).isFile() ? real : null;
  } catch { return null; }
}

/** Replace a JSON file in one step, so a crash cannot leave half of it. */
export function writeJson(file, value) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 1) + '\n');
  fs.renameSync(tmp, file);
}

/** Save the chosen option with its date, in meta.json and as one line in BRIEF.md. */
export function answer(root, id, key, today = new Date().toLocaleDateString('sv')) {
  if (!listVideos(root).some((v) => v.id === id) || !id.startsWith('motion/')) return { error: 'no such video', status: 404 };
  const file = path.join(root, id, 'meta.json'), meta = record(readJson(file, [])), w = record(meta.waiting);
  const option = (w.options || []).find((o) => o.key === key);
  if (!w.question || w.answer) return { error: 'nothing is waiting for an answer here', status: 409 };
  if (!option) return { error: 'that is not one of the options', status: 400 };
  meta.waiting = { ...w, answer: key, answered: today };
  writeJson(file, meta);
  const brief = path.join(root, id, 'BRIEF.md');
  if (fs.existsSync(brief)) {
    const text = fs.readFileSync(brief, 'utf8');
    fs.writeFileSync(brief, `${text.replace(/\n*$/, '\n')}- ${today}: ${w.question} ${option.label}.\n`);
  }
  return { ok: true };
}
