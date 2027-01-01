// The studio page: every video in one place, watched live from its files. Run `npm run studio`.
// It serves private drafts, so it listens on this machine only, knows only the video folders, and refuses requests
// that come from any other site.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { compose } from './compose.mjs';
import { addNote, listNotes, setNote } from './notes.mjs';
import { createRenders } from './render.mjs';
import { createStills } from './stills.mjs';
import { answer, listVideos, resolveFile, versionOf, videoDetail } from './library.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.txt': 'text/plain; charset=utf-8', '.srt': 'text/plain; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.svg': 'image/svg+xml', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf',
};

class Refused extends Error { constructor(status, message) { super(message); this.status = status; } }

/** Only the studio page itself may ask: no other site, and no other name that points at this machine. */
function guard(req) {
  const host = req.headers.host || '', port = req.socket.localPort;
  if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) throw new Refused(403, 'unknown host');
  const from = req.headers['sec-fetch-site'];
  if (from && from !== 'same-origin' && from !== 'none' && req.headers['sec-fetch-mode'] !== 'navigate') throw new Refused(403, 'other sites may not ask');
  if (req.method === 'GET' || req.method === 'HEAD') return;
  if (req.method !== 'POST') throw new Refused(405, 'not supported');
  if (req.headers.origin !== `http://${host}`) throw new Refused(403, 'only the studio page may change things');
  if (!/^application\/json\b/.test(req.headers['content-type'] || '')) throw new Refused(415, 'send JSON');
}

function readBody(req, limit = 64 * 1024) {
  return new Promise((done, fail) => {
    const parts = []; let size = 0;
    req.on('data', (c) => { size += c.length; if (size > limit) { fail(new Refused(413, 'too long')); req.pause(); } else parts.push(c); });
    req.on('error', fail);
    req.on('end', () => {
      try {
        const body = JSON.parse(Buffer.concat(parts).toString('utf8'));
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
        done(body);
      } catch { fail(new Refused(400, 'not valid JSON')); }
    });
  });
}

function sendFile(req, res, file) {
  const type = TYPES[path.extname(file).toLowerCase()];
  if (!type) throw new Refused(404, 'not found');
  const { size } = fs.statSync(file), range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  const head = { 'content-type': type, 'accept-ranges': 'bytes', 'cache-control': 'no-cache' };
  let start = 0, end = size - 1, status = 200;
  if (range && (range[1] || range[2])) {
    if (range[1]) { start = +range[1]; if (range[2]) end = Math.min(+range[2], size - 1); } else start = Math.max(0, size - +range[2]);
    if (start > end || start >= size) { res.writeHead(416, { 'content-range': `bytes */${size}` }); res.end(); return; }
    status = 206; head['content-range'] = `bytes ${start}-${end}/${size}`;
  }
  res.writeHead(status, { ...head, 'content-length': size ? end - start + 1 : 0 });
  if (req.method === 'HEAD' || !size) { res.end(); return; }
  const stream = fs.createReadStream(file, { start, end });
  stream.on('error', () => res.destroy());
  res.on('close', () => stream.destroy());
  stream.pipe(res);
}

export function createStudio(root) {
  const stills = createStills(root), renders = createRenders(root);
  const json = (res, value, status = 200) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(value));
  };
  const known = (id) => { const v = id && videoDetail(root, id); if (!v) throw new Refused(404, 'no such video'); return v; };
  const made = (id) => { const v = known(id); if (!v.id.startsWith('motion/')) throw new Refused(409, 'this video has no source to write notes on'); return v; };
  const publish = (...args) => new Promise((done, fail) => {
    execFile(path.join(root, '.venv/bin/python'), [path.join(root, 'tools/publish.py'), ...args], { cwd: root }, (e, out, err) => {
      if (e) fail(new Refused(500, `publish.py: ${(err || e.message).trim().split('\n').pop()}`)); else done();
    });
  });
  const result = (res, r) => (r.error ? json(res, { error: r.error }, r.status) : json(res, r));

  const api = {
    'GET videos': (req, res) => json(res, listVideos(root)),
    'GET video': (req, res, q) => json(res, known(q.get('id'))),
    'GET version': (req, res, q) => {
      const { id } = known(q.get('id'));
      json(res, { version: id.startsWith('motion/') ? versionOf(path.join(root, id)) : 0 });
    },
    // A scene is shown late in its time, when everything it builds is on screen.
    'GET still': async (req, res, q) => {
      const v = known(q.get('id')), k = Number(q.get('scene')), scene = v.scenes[k];
      if (!v.live || !scene) throw new Refused(404, 'no such scene');
      const next = v.scenes[k + 1], time = next ? scene.start + (next.start - scene.start) * 0.8 : scene.start + 2;
      sendFile(req, res, await stills.still(v.id, v.version, time, req.socket.localPort));
    },
    'GET notes': (req, res, q) => { const v = known(q.get('id')); json(res, v.id.startsWith('motion/') ? listNotes(root, v) : []); },
    'POST note': async (req, res) => {
      const b = await readBody(req), v = made(b.id), r = addNote(root, v, b);
      result(res, r);
      if (r.ok && v.live) stills.note(v.id, v.version, b.time, r.note.id, req.socket.localPort).catch((e) => console.error(`no still for note ${r.note.id}: ${e.message}`));
    },
    'POST note-status': async (req, res) => { const b = await readBody(req); result(res, setNote(root, made(b.id).id, b.note, b.status)); },
    'GET render': (req, res, q) => json(res, renders.get(known(q.get('id')).id)),
    'POST render': async (req, res) => {
      const b = await readBody(req), v = made(b.id), open = listNotes(root, v).filter((n) => n.status === 'open').length;
      if (!v.live) throw new Refused(409, 'there is no film to render');
      if (open && b.anyway !== true) return json(res, { error: `${open} ${open === 1 ? 'note is' : 'notes are'} still open`, open }, 409);
      result(res, renders.start(v));
    },
    'POST render-cancel': async (req, res) => result(res, renders.cancel(known((await readBody(req)).id).id)),
    // The publishing rules stay in tools/publish.py; this only runs it.
    'POST posted': async (req, res) => {
      const v = known((await readBody(req)).id);
      if (v.stage !== 'ready' || !v.slug) throw new Refused(409, 'this video is not ready to post');
      await publish('--posted', v.slug);
      await publish('--arrange');
      json(res, { ok: true });
    },
    'POST reveal': async (req, res) => {
      const v = known((await readBody(req)).id);
      if (!v.folder || process.platform !== 'darwin') throw new Refused(409, 'there is no folder to show');
      spawn('open', [path.join(root, v.folder)], { stdio: 'ignore' });
      json(res, { ok: true });
    },
    'POST answer': async (req, res) => { const b = await readBody(req); result(res, answer(root, b.id, b.key)); },
  };

  async function handle(req, res) {
    guard(req);
    const url = new URL(req.url, 'http://studio'), at = decodeURIComponent(url.pathname);
    if (at.startsWith('/api/')) {
      const route = api[`${req.method} ${at.slice(5)}`];
      if (!route) throw new Refused(404, 'not found');
      return route(req, res, url.searchParams);
    }
    if (req.method === 'POST') throw new Refused(404, 'not found');
    if (at === '/') return sendFile(req, res, path.join(HERE, 'public/index.html'));
    if (at.startsWith('/studio/')) {
      const name = at.slice('/studio/'.length), file = path.join(HERE, 'public', name);
      if (!/^[\w-]+\.(js|css)$/.test(name) || !fs.existsSync(file)) throw new Refused(404, 'not found');
      return sendFile(req, res, file);
    }
    const file = at.startsWith('/files/') ? resolveFile(root, at.slice('/files/'.length)) : null;
    if (!file) throw new Refused(404, 'not found');
    if (at.startsWith('/files/motion/') && path.basename(file) === 'index.html') {
      const home = at.slice('/files/'.length, -'index.html'.length);
      const page = compose(fs.readFileSync(file, 'utf8'), (p) => {
        const scene = resolveFile(root, home + p);
        if (!scene) throw new Error(`scene file ${p} is missing`);
        return fs.readFileSync(scene, 'utf8');
      });
      res.writeHead(200, { 'content-type': TYPES['.html'], 'cache-control': 'no-store' });
      return res.end(page);
    }
    return sendFile(req, res, file);
  }

  const server = http.createServer((req, res) => {
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('content-security-policy', "frame-ancestors 'self'");
    res.setHeader('referrer-policy', 'no-referrer');
    handle(req, res).catch((e) => {
      const bad = e instanceof URIError, status = e.status || (bad ? 400 : 500);
      if (status === 500) console.error(e);
      if (res.headersSent) res.destroy(); else json(res, { error: bad ? 'bad address' : e.message }, status);
    });
  });
  server.on('close', () => { stills.stop(); renders.stop(); });
  return server;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.STUDIO_PORT) || 4747, address = `http://localhost:${port}`;
  const open = () => { if (process.platform === 'darwin' && !process.argv.includes('--no-open')) spawn('open', [address], { stdio: 'ignore' }); };
  const studio = createStudio(path.dirname(HERE));
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { studio.close(() => process.exit(0)); studio.closeAllConnections(); });
  studio
    .on('error', (e) => {
      console.error(e.code === 'EADDRINUSE' ? `Port ${port} is in use. Is the studio already open at ${address}? Else set STUDIO_PORT.` : e.message);
      process.exit(1);
    })
    .listen(port, '127.0.0.1', () => { console.log(`studio: ${address}  (Ctrl+C to stop)`); open(); });
}
