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
