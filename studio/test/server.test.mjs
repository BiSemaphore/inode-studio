import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createStudio } from '../server.mjs';
import { listVideos, stageOf } from '../library.mjs';

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'studio-')));
const put = (p, text) => { fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true }); fs.writeFileSync(path.join(root, p), typeof text === 'string' ? text : JSON.stringify(text)); };
let server, port;

before(async () => {
  put('motion/bees/01-dance/meta.json', { title: 'The dance', waiting: { question: 'Which one?', options: [{ key: 'A', label: 'Round' }] } });
  put('motion/bees/01-dance/BRIEF.md', '# Brief\n');
  put('motion/bees/01-dance/index.html', '<html><head></head><body><div id="f" data-composition-id="f" data-composition-src="compositions/f.html" data-start="0"></div></body></html>');
  put('motion/bees/01-dance/compositions/f.html', '<template><p>film</p></template>');
  put('motion/bees/01-dance/beats.json', { beats: [{ show: 'Bees dance to show the way.' }, { name: 'The turn', show: 'x' }] });
  put('motion/bees/01-dance/voice/timings.json', [{ start: 0.3, end: 2, words: [] }, { start: 2.5, end: 4, words: [] }]);
  put('motion/bees/01-dance/assets/a.txt', '0123456789');
  put('motion/bees/02-broken/meta.json', '{ not json');
  put('motion/bees/03-list/meta.json', '[1, 2]');
  put('videos/bees/1-dance/v1/instagram.mp4', 'video');
  put('videos/bees/1-dance/v1/caption.txt', 'hello');
  put('videos/bees/1-dance/v1/.meta.json', { source: 'motion/bees/01-dance', status: 'draft' });
  put('videos/old/v1/instagram.mp4', 'video');
  put('videos/old/v1/.meta.json', { title: 'Old one', source: 'motion/gone/old', status: 'posted', posted: '2026-01-02' });
  put('secret.txt', 'secret');
  fs.symlinkSync(path.join(root, 'secret.txt'), path.join(root, 'motion/bees/01-dance/assets/link.txt'));
  server = createStudio(root);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
});
after(() => { server.closeAllConnections(); server.close(); fs.rmSync(root, { recursive: true, force: true }); });

// A raw request: fetch() would tidy up the very paths and headers these tests are about.
const ask = (url, { method = 'GET', headers = {}, body } = {}) => new Promise((done, fail) => {
  const req = http.request({ host: '127.0.0.1', port, path: url, method, headers: { host: `localhost:${port}`, ...headers } }, (res) => {
    let text = ''; res.on('data', (c) => { text += c; }).on('end', () => done({ status: res.statusCode, text, headers: res.headers }));
  });
  req.on('error', fail); req.end(body);
});
const change = (route, value, headers = {}) => ask(`/api/${route}`, { method: 'POST', body: JSON.stringify(value),
  headers: { 'content-type': 'application/json', origin: `http://localhost:${port}`, ...headers } });

test('each video appears once, and a broken file is named', async () => {
  const list = JSON.parse((await ask('/api/videos')).text);
  assert.deepEqual(list.map((v) => v.id).sort(), ['motion/bees/01-dance', 'motion/bees/02-broken', 'motion/bees/03-list', 'videos/old/v1']);
  const dance = list.find((v) => v.title === 'The dance');
  assert.equal(dance.video, 'videos/bees/1-dance/v1/instagram.mp4');
  const broken = list.find((v) => v.id.endsWith('02-broken'));
  assert.equal(broken.title, 'Broken');
  assert.match(broken.problems[0], /meta\.json is not valid JSON/);
});

test('a video has its caption and named scenes', async () => {
  const v = JSON.parse((await ask('/api/video?id=motion/bees/01-dance')).text);
  assert.equal(v.caption, 'hello');
  assert.deepEqual(v.scenes.map((s) => [s.name, s.start]), [['Bees dance to show', 0], ['The turn', 2.5]]);
  assert.equal((await ask('/api/video?id=motion/none/here')).status, 404);
});

test('the live page holds the film', async () => {
  const r = await ask('/files/motion/bees/01-dance/index.html');
  assert.match(r.text, /<p>film<\/p>/);
  assert.match(r.text, /bridge\.js/);
});

test('files outside a known video are not served', async () => {
  for (const p of ['/files/secret.txt', '/files/motion/bees/01-dance/../../../secret.txt', '/files/motion/bees/01-dance/%2e%2e/%2e%2e/%2e%2e/secret.txt',
    '/files/motion/bees/01-dance/assets/link.txt', '/files/videos/old/v1/.meta.json', '/files//etc/hosts', '/studio/../server.mjs', '/studio/%2e%2e%2fserver.mjs'])
    assert.equal((await ask(p)).status, 404, p);
  assert.equal((await ask('/files/%E0%A4%A')).status, 400);
});

test('byte ranges', async () => {
  const get = (range) => ask('/files/motion/bees/01-dance/assets/a.txt', { headers: { range } });
  assert.deepEqual([(await get('bytes=2-4')).text, (await get('bytes=7-')).text, (await get('bytes=-2')).text], ['234', '789', '89']);
  const r = await get('bytes=2-4');
  assert.deepEqual([r.status, r.headers['content-range']], [206, 'bytes 2-4/10']);
  assert.equal((await get('bytes=50-')).status, 416);
});

test('other sites are refused', async () => {
  assert.equal((await ask('/api/videos', { headers: { host: 'evil.example' } })).status, 403);
  assert.equal((await ask('/api/videos', { headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors' } })).status, 403);
  const body = { id: 'motion/bees/01-dance', key: 'A' };
  assert.equal((await change('answer', body, { origin: 'http://evil.example' })).status, 403);
  assert.equal((await change('answer', body, { origin: 'null' })).status, 403);
  assert.equal((await change('answer', body, { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await change('answer', null)).status, 400);
});

test('an answer is saved once, with its date, and written in the brief', async () => {
  const id = 'motion/bees/01-dance';
  assert.equal((await change('answer', { id, key: 'Z' })).status, 400);
  assert.equal((await change('answer', { id, key: 'A' })).status, 200);
  const { waiting } = JSON.parse(fs.readFileSync(path.join(root, id, 'meta.json'), 'utf8'));
  assert.equal(waiting.answer, 'A');
  assert.match(waiting.answered, /^\d{4}-\d\d-\d\d$/);
  assert.match(fs.readFileSync(path.join(root, id, 'BRIEF.md'), 'utf8'), /Which one\? Round\.\n$/);
  assert.equal(listVideos(root).find((v) => v.id === id).waiting, null);
  assert.equal((await change('answer', { id, key: 'A' })).status, 409);
});

test('notes keep their scene when the voice is recorded again', async () => {
  const id = 'motion/bees/01-dance', notes = async () => JSON.parse((await ask(`/api/notes?id=${id}`)).text);
  await Promise.all([change('note', { id, time: 3, text: ' bigger ' }), change('note', { id, time: 1, text: 'slower' })]);
  assert.deepEqual((await notes()).map((n) => [n.text, n.at, n.sceneName, n.status]), [['slower', 1, 'Bees dance to show', 'open'], ['bigger', 3, 'The turn', 'open']]);
  put(`${id}/voice/timings.json`, [{ start: 0.3, end: 5, words: [] }, { start: 6, end: 9, words: [] }]);
  const big = (await notes()).find((n) => n.text === 'bigger');
  assert.equal(big.at, 6.5);
  assert.equal((await change('note-status', { id, note: big.id, status: 'fixed' })).status, 200);
  assert.equal((await notes()).find((n) => n.id === big.id).status, 'fixed');
  assert.equal((await change('note-status', { id, note: 99, status: 'fixed' })).status, 404);
  assert.equal((await change('note', { id, time: 1, text: '  ' })).status, 400);
  assert.equal((await change('note', { id, time: 'x', text: 'a' })).status, 400);
  assert.equal((await change('note', { id: 'videos/old/v1', time: 1, text: 'a' })).status, 409);
});

test('a broken notes file is never written over', async () => {
  put('motion/bees/03-list/notes.json', '[{"id": 1,');
  assert.equal((await change('note', { id: 'motion/bees/03-list', time: 1, text: 'a' })).status, 500);
  assert.equal(fs.readFileSync(path.join(root, 'motion/bees/03-list/notes.json'), 'utf8'), '[{"id": 1,');
});

test('mark as posted runs the publishing tool, and passes on its failure', async () => {
  const ready = 'videos/bees/2-nest/v1', python = path.join(root, '.venv/bin/python');
  put(`${ready}/instagram.mp4`, 'video'); put(`${ready}/.meta.json`, { title: 'The nest', slug: 'nest; rm', source: 'motion/gone/nest' });
  put('.venv/bin/python', `#!/bin/sh\nshift\necho "$@" >> "${root}/ran.txt"\n`); fs.chmodSync(python, 0o755);
  assert.equal((await change('posted', { id: ready })).status, 200);
  assert.equal(fs.readFileSync(path.join(root, 'ran.txt'), 'utf8'), '--posted nest; rm\n--arrange\n');
  put('.venv/bin/python', '#!/bin/sh\necho "no such video" >&2\nexit 1\n');
  const r = await change('posted', { id: ready });
  assert.deepEqual([r.status, JSON.parse(r.text).error], [500, 'publish.py: no such video']);
  assert.equal((await change('posted', { id: 'videos/old/v1' })).status, 409);
});

test('approve and render: one at a time, notes first, and a cancel that stops only its own work', async () => {
  const id = 'motion/bees/01-dance', state = async () => JSON.parse((await ask(`/api/render?id=${id}`)).text);
  const until = async (ok) => { for (let i = 0; i < 100; i++) { const s = await state(); if (s && ok(s)) return s; await new Promise((r) => setTimeout(r, 30)); } assert.fail(JSON.stringify(await state())); };
  const script = (p, body) => { put(p, `#!/bin/sh\n${body}\n`); fs.chmodSync(path.join(root, p), 0o755); };
  const sent = (over) => change('render', { id, ...over });
  script('tools/render_final.sh', `echo '@hf-progress {"pct":36}'; sleep 30 & echo $! > "${root}/helper.pid"; wait`);
  const refused = await sent();
  assert.deepEqual([refused.status, JSON.parse(refused.text).open], [409, 1]);
  assert.equal((await sent({ anyway: true })).status, 200);
  await until((s) => s.percent === 36);
  assert.equal((await sent({ anyway: true })).status, 409);
  const helper = Number(fs.readFileSync(path.join(root, 'helper.pid'), 'utf8'));
  assert.equal((await change('render-cancel', { id })).status, 200);
  await until((s) => s.phase === 'cancelled');
  await new Promise((r) => setTimeout(r, 50));
  assert.throws(() => process.kill(helper, 0), 'the process it started is gone');

  script('tools/render_final.sh', 'echo "✗  No space left"; exit 1');
  await sent({ anyway: true });
  assert.equal((await until((s) => s.phase === 'failed')).error, 'No space left');

  script('tools/render_final.sh', 'echo "$1 $2" > "' + root + '/args.txt"');
  script('.venv/bin/python', 'echo "PASS  voice      OK"; echo "FAIL  loudness   -9 LUFS"; exit 1');
  await sent({ anyway: true });
  const s = await until((x) => x.phase === 'done');
  assert.deepEqual(s.checks, [{ ok: true, name: 'voice', detail: 'OK' }, { ok: false, name: 'loudness', detail: '-9 LUFS' }]);
  assert.equal(fs.readFileSync(path.join(root, 'args.txt'), 'utf8'), `${id} 01-dance\n`);

  script('.venv/bin/python', 'echo "Traceback: no numpy"; exit 1');
  await sent({ anyway: true });
  assert.match((await until((x) => x.phase === 'failed')).error, /checks stopped: Traceback/);
  assert.equal((await change('render', { id: 'motion/bees/02-broken' })).status, 409);
});

test('the server listens on this machine only', () => assert.equal(server.address().address, '127.0.0.1'));

test('where a video stands', () => {
  const s = (meta, made = {}) => stageOf(meta, made);
  assert.equal(s({}), 'idea');
  assert.equal(s({}, { storylines: true }), 'story');
  assert.equal(s({}, { beats: true }), 'story');
  assert.equal(s({}, { beats: true, film: true }), 'visuals');
  assert.equal(s({}, { film: true, render: 'x.mp4' }), 'review');
  assert.equal(s({}, { film: true, render: 'x.mp4', finished: true }), 'ready');
  assert.equal(s({ stage: 'visuals' }, { render: 'x.mp4' }), 'visuals');
  assert.equal(s({ stage: 'nonsense' }), 'idea');
  assert.equal(s({ status: 'posted', stage: 'review' }), 'posted');
  assert.equal(s({ status: 'dropped' }, { finished: true }), 'aside');
});
