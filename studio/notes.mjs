// Notes on a moment of a video, kept in the piece's notes.json. A note remembers its scene and how far into it, so it
// still points to the right place after the voice is recorded again.
//   npm run notes -- motion/<topic>/<part>                       open notes, oldest moment first
//   npm run notes -- motion/<topic>/<part> fixed <id> "what changed"
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { videoDetail, writeJson } from './library.mjs';

const store = (root, id) => path.join(root, id, 'notes.json');
function read(file) {
  if (!fs.existsSync(file)) return [];
  const list = JSON.parse(fs.readFileSync(file, 'utf8'));   // a broken file is an error, never an empty list: that would erase it
  if (!Array.isArray(list)) throw new Error('notes.json is not a list');
  return list;
}

export function listNotes(root, video) {
  return read(store(root, video.id)).map((n) => {
    const scene = video.scenes.find((s) => s.id === n.scene);
    return { ...n, at: scene ? scene.start + n.offset : n.time, sceneName: scene ? scene.name : null };
  }).sort((a, b) => a.at - b.at);
}

export function addNote(root, video, { time, text }) {
  const words = typeof text === 'string' ? text.trim() : '';
  if (!words || words.length > 2000) return { error: 'write a note of up to 2,000 characters', status: 400 };
  if (!Number.isFinite(time) || time < 0) return { error: 'the note needs a time', status: 400 };
  const file = store(root, video.id), list = read(file), scene = video.scenes.filter((s) => s.start <= time + 0.01).pop();
  const round = (n) => Math.round(n * 1000) / 1000;
  const note = { id: Math.max(0, ...list.map((n) => n.id || 0)) + 1, time: round(time), scene: scene ? scene.id : null,
    offset: round(scene ? time - scene.start : time), text: words, status: 'open', created: new Date().toISOString() };
  writeJson(file, [...list, note]);
  return { ok: true, note };
}

export function setNote(root, id, noteId, status, change) {
  if (!['open', 'fixed'].includes(status)) return { error: 'a note is open or fixed', status: 400 };
  const file = store(root, id), list = read(file), note = list.find((n) => n.id === noteId);
  if (!note) return { error: 'no such note', status: 404 };
  note.status = status;
  if (status === 'fixed') { note.fixed = new Date().toISOString(); if (change) note.change = String(change); } else { delete note.fixed; delete note.change; }
  writeJson(file, list);
  return { ok: true, note };
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.dirname(path.dirname(fileURLToPath(import.meta.url))), [piece = '', verb, which, ...change] = process.argv.slice(2);
  const video = videoDetail(root, piece.replace(/\/+$/, ''));
  const stop = (m) => { console.error(m); process.exit(1); };
  if (!video || !video.id.startsWith('motion/')) stop('which piece? For example: npm run notes -- motion/<topic>/<part>');
  if (verb && verb !== 'fixed') stop('use: npm run notes -- <piece> fixed <id> "what changed"');
  if (verb) {
    const r = setNote(root, video.id, Number(which), 'fixed', change.join(' '));
    if (r.error) stop(r.error);
    console.log(`note ${which} is fixed`);
  } else {
    const all = listNotes(root, video), open = all.filter((n) => n.status === 'open');
    for (const n of open) console.log(`[${n.id}] ${n.at.toFixed(2)} s, ${n.sceneName || 'no scene'}: ${n.text}\n    still: ${path.join(video.id, '.studio', 'notes', `${n.id}.jpg`)}`);
    console.log(`${open.length} open, ${all.length - open.length} fixed`);
  }
}
