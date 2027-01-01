import test from 'node:test';
import assert from 'node:assert/strict';
import { compose, inlineScene } from '../compose.mjs';

const index = `<html><head></head><body><div id="root" data-composition-id="main" data-duration="4">
<div id="a" data-composition-id="a" data-composition-src="compositions/a.html" data-start="0"></div>
<div id="b" data-composition-id="b" data-composition-src="compositions/b.html" data-start="2"></div>
</div></body></html>`;
const scene = (name) => `<template><style>#root { color: red; }</style><div id="root">${name}</div><script>const tl = "${name} $& $1";</script></template>`;

test('puts every scene in its own host, before the player', () => {
  const page = compose(index, (p) => scene(p));
  assert.match(page, /data-start="0"><style>#root-a [\s\S]*compositions\/a\.html/);
  assert.match(page, /data-start="2"><style>#root-b [\s\S]*compositions\/b\.html/);
  assert.ok(page.indexOf('root-b') < page.indexOf('/studio/bridge.js'));
  assert.ok(page.indexOf('window.__timelines = {}') < page.indexOf('root-a'));
});

test('scenes that use the same script names do not collide', () => {
  const page = compose(index, (p) => scene(p));
  assert.equal(page.match(/\(\(\) => \{const tl/g).length, 2);
});

test('text that looks like a replacement pattern is kept as written', () => {
  assert.ok(compose(index, () => scene('x')).includes('x $& $1'));
});

test('a scene file without a template is named in the error', () => {
  assert.throws(() => inlineScene('<div></div>', 'hook'), /scene "hook"/);
});
