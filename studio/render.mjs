// The final render, started from the page: tools/render_final.sh, then tools/qa.py, one video at a time.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { writeJson } from './library.mjs';

const clean = (s) => String(s || '').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '');

/** The name of the finished file: the one meta.json already points to, else the slug, else the folder. */
export function renderName(root, id, slug) {
  let listed = '';
  try { listed = JSON.parse(fs.readFileSync(path.join(root, id, 'meta.json'), 'utf8')).files['video.mp4']; } catch { /* not set yet */ }
  const file = /^renders\/([\w-]+)\.mp4$/.exec(listed);
  return file ? file[1] : clean(slug) || clean(path.basename(id));
}

export function createRenders(root) {
  let job = null, child = null;
  const busy = () => job && ['drawing', 'checking'].includes(job.phase);
  const resultFile = (id) => path.join(root, id, '.studio', 'render.json');

  function run(command, args, log, online) {
    return new Promise((done) => {
      // Its own process group, so stopping it stops the browsers it started and nothing else.
      child = spawn(command, args, { cwd: root, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
      let rest = '', last = '';
      const take = (chunk) => {
        log.write(chunk);
        const lines = (rest + chunk).split(/[\r\n]+/);
        rest = lines.pop();
        for (const l of lines) { if (l.trim()) last = l.trim(); online(l); }
      };
      for (const s of [child.stdout, child.stderr]) { s.setEncoding('utf8'); s.on('data', take); }
      child.on('error', (e) => { last = e.message; });
      child.on('close', (code) => { if (rest.trim()) { last = rest.trim(); online(rest); } child = null; done({ code, last }); });
    });
  }

  async function work(j, name) {
    const dir = path.join(root, j.id, '.studio');
    fs.mkdirSync(dir, { recursive: true });
    const log = fs.createWriteStream(path.join(dir, 'render.log'));
    const end = (phase, error) => {
      Object.assign(j, { phase, error: error || null, seconds: Math.round((Date.now() - j.began) / 1000) });
      log.end();
      if (phase !== 'cancelled') writeJson(resultFile(j.id), j);
    };
    let why = '';
    const drawn = await run(path.join(root, 'tools/render_final.sh'), [j.id, name], log, (l) => {
      const at = l.indexOf('@hf-progress ');
      if (at >= 0) try { const p = JSON.parse(l.slice(at + 13)); j.percent = Math.max(j.percent, Math.min(100, p.pct || 0)); } catch { /* a cut line */ }
      if (/✗|^Error|error:/i.test(l)) why = l.replace(/^[\s✗]+/, '').slice(0, 300);
    });
    if (j.cancelled) return end('cancelled');
    if (drawn.code !== 0) return end('failed', why || drawn.last);
    Object.assign(j, { phase: 'checking', percent: 100, file: `${j.id}/renders/${name}.mp4` });
    const checked = await run(path.join(root, '.venv/bin/python'), [path.join(root, 'tools/qa.py'), j.id, `renders/${name}.mp4`], log, (l) => {
      const m = /^(PASS|FAIL)\s+(\S+)\s+(.*)$/.exec(l);
      if (m) j.checks.push({ ok: m[1] === 'PASS', name: m[2], detail: m[3] });
    });
    if (j.cancelled) return end('cancelled');
    if (!j.checks.length || (checked.code !== 0 && j.checks.every((c) => c.ok))) return end('failed', `The video is drawn, but the checks stopped: ${checked.last}`);
    return end('done');
  }

  const view = (j) => j && ({ ...j, seconds: j.seconds ?? Math.round((Date.now() - j.began) / 1000) });
  return {
    start(video) {
      if (busy()) return { error: job.id === video.id ? 'this video is already being rendered' : 'another video is being rendered; wait for it to finish', status: 409 };
      job = { id: video.id, version: video.version, phase: 'drawing', percent: 0, checks: [], file: null, error: null, began: Date.now() };
      const j = job;
      work(j, renderName(root, video.id, video.slug)).catch((e) => { j.phase = 'failed'; j.error = e.message; });
      return { ok: true };
    },
    cancel(id) {
      if (!busy() || job.id !== id) return { error: 'this video is not being rendered', status: 409 };
      job.cancelled = true;
      if (child) try { process.kill(-child.pid, 'SIGTERM'); } catch { /* it ended by itself */ }
      return { ok: true };
    },
    /** The job for a video, or its last result. */
    get(id) {
      if (job && job.id === id) return view(job);
      try { return JSON.parse(fs.readFileSync(resultFile(id), 'utf8')); } catch { return null; }
    },
    stop() { if (busy()) this.cancel(job.id); },
  };
}
