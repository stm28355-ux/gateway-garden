import { test } from 'node:test';
import assert from 'node:assert/strict';
import { turnServers, TURN_URL, chooseLink, relayWorks, linkText } from '../src/net/turn.js';

const dataUrl = (v) => `data:application/json,${encodeURIComponent(JSON.stringify(v))}`;

test('TURN の鍵がなければ null（今までどおり直接だけでつなぐ）', async () => {
  assert.equal(await turnServers(''), null);
  assert.equal(typeof TURN_URL, 'string');
});

test('TURN の並びから turn: と turns: だけを渡す（STUN は Trystero が持っている）', async () => {
  const list = [
    { urls: 'stun:stun.example.org:80' },
    { urls: 'turn:turn.example.org:80', username: 'u', credential: 'c' },
    { urls: ['turns:turn.example.org:443?transport=tcp', 'stun:x:1'], username: 'u', credential: 'c' },
  ];
  assert.deepEqual(await turnServers(dataUrl(list)), [
    { urls: ['turn:turn.example.org:80'], username: 'u', credential: 'c' },
    { urls: ['turns:turn.example.org:443?transport=tcp'], username: 'u', credential: 'c' },
  ]);
  assert.deepEqual(await turnServers(dataUrl({ iceServers: [list[1]] })), [{ urls: ['turn:turn.example.org:80'], username: 'u', credential: 'c' }]);
});

test('取れないときは null（つなぐのは止めない）', async () => {
  assert.equal(await turnServers(dataUrl([{ urls: 'stun:only' }])), null);
  assert.equal(await turnServers('data:application/json,not-json'), null);
});

// TURN 優先（2026-11-30）：使えるなら中継だけで、鍵が取れない・中継が使えないなら TURN なし
const turnList = [{ urls: 'turn:turn.example.org:80', username: 'u', credential: 'c' }];

test('つなぎ方：TURN が使えるなら中継だけでつなぐ（TURN 優先）', async () => {
  const link = await chooseLink({ url: dataUrl(turnList), check: async () => true });
  assert.equal(link.via, 'turn');
  assert.equal(link.rtcConfig.iceTransportPolicy, 'relay');
  assert.deepEqual(link.rtcConfig.iceServers, [{ urls: ['turn:turn.example.org:80'], username: 'u', credential: 'c' }]);
  assert.match(linkText(link), /TURN の中継/);
});

test('つなぎ方：中継が使えない（使用量が切れたなど）・鍵が取れないなら TURN なし', async () => {
  const relay = await chooseLink({ url: dataUrl(turnList), check: async () => false });
  assert.deepEqual(relay, { via: 'direct', reason: 'relay' });
  assert.match(linkText(relay), /使用量/);
  let checked = false;
  const key = await chooseLink({ url: '', check: async () => { checked = true; return true; } });
  assert.deepEqual(key, { via: 'direct', reason: 'key' });
  assert.equal(checked, false, '鍵が取れなければ中継は確かめない');
  assert.match(linkText({ via: 'direct', reason: 'peer' }), /つなぎ直しました/);
});

test('中継の確かめは、ブラウザの外では false（つなぐのは止めない）', async () => {
  assert.equal(await relayWorks(null), false);
  assert.equal(await relayWorks(turnList), false);
});
