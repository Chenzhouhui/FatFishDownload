'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const Offscreen = require('../offscreen.js');

if (!globalThis.crypto) {
  globalThis.crypto = webcrypto;
}

test('hexToBytes pads short IVs to 16 bytes and round-trips WebCrypto AES-128-CBC decryptSegment', async () => {
  const shortIv = Offscreen.hexToBytes('0x1');
  assert.equal(shortIv.length, 16);
  assert.equal(shortIv[15], 1);
  assert.equal(shortIv[0], 0);

  const zeroIv = Offscreen.hexToBytes('0x0');
  assert.equal(zeroIv.length, 16);
  assert.deepEqual(Array.from(zeroIv), new Array(16).fill(0));

  // Real AES-128-CBC encryption -> decryptSegment with key fetch deduplication
  const rawKey = Uint8Array.from({ length: 16 }, (_, i) => i + 1);
  const plain = Buffer.from('Hello FatFishDownload AES-128 Segment!');
  const cryptoKey = await webcrypto.subtle.importKey('raw', rawKey, { name: 'AES-CBC' }, false, ['encrypt']);
  const cipher = await webcrypto.subtle.encrypt({ name: 'AES-CBC', iv: shortIv }, cryptoKey, plain);

  let fetchCalls = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    fetchCalls += 1;
    return {
      ok: true,
      status: 200,
      arrayBuffer: async () => rawKey.buffer.slice(0)
    };
  };

  try {
    const keyInfo = { method: 'AES-128', uri: 'https://cdn.example.com/test.key?id=dedupe', iv: '0x1' };
    const [d1, d2] = await Promise.all([
      Offscreen.decryptSegment(cipher, { seq: 0 }, keyInfo),
      Offscreen.decryptSegment(cipher, { seq: 0 }, keyInfo)
    ]);
    assert.equal(fetchCalls, 1);
    assert.equal(Buffer.from(d1).toString('utf8'), plain.toString('utf8'));
    assert.equal(Buffer.from(d2).toString('utf8'), plain.toString('utf8'));
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('parseMasterPlaylist, pickVariant, and handleResolve flag EXT-X-MEDIA separate audio', async () => {
  const m3u8 = [
    '#EXTM3U',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Chinese",DEFAULT=YES,URI="audio/main.m3u8"',
    '#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1920x1080,AUDIO="aud",CODECS="avc1.640028"',
    'video/1080.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=1200000,RESOLUTION=1280x720,AUDIO="aud",CODECS="avc1.4d401f"',
    'video/720.m3u8'
  ].join('\n');

  const master = Offscreen.parseMasterPlaylist(m3u8, 'https://example.com/live/master.m3u8');
  assert.equal(master.media.length, 1);
  assert.equal(master.media[0].uri, 'https://example.com/live/audio/main.m3u8');
  assert.equal(master.variants.length, 2);
  assert.equal(Offscreen.pickVariant(master.variants, 720).height, 720);
  assert.equal(Offscreen.pickVariant(master.variants, 'best').height, 1080);

  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    text: async () => m3u8
  });
  try {
    const resolved = await Offscreen.handleResolve({ url: 'https://example.com/live/master.m3u8', kind: 'hls' });
    assert.equal(resolved.ok, true);
    assert.equal(resolved.hasSeparateAudio, true);
    assert.match(resolved.note, /EXT-X-MEDIA/);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('parseMediaPlaylist tracks BYTERANGE, EXT-X-MAP, EXT-X-KEY and seq numbers', () => {
  const mediaText = [
    '#EXTM3U',
    '#EXT-X-MEDIA-SEQUENCE:10',
    '#EXT-X-MAP:URI="init.mp4",BYTERANGE="720@0"',
    '#EXT-X-KEY:METHOD=AES-128,URI="enc.key"',
    '#EXTINF:4.5,',
    '#EXT-X-BYTERANGE:1000@720',
    'seg.m4s',
    '#EXTINF:5.5,',
    '#EXT-X-BYTERANGE:1500',
    'seg.m4s',
    '#EXT-X-ENDLIST'
  ].join('\n');

  const parsed = Offscreen.parseMediaPlaylist(mediaText, 'https://cdn.example.com/v/index.m3u8');
  assert.equal(parsed.isFmp4, true);
  assert.equal(parsed.hasKey, true);
  assert.equal(parsed.endList, true);
  assert.equal(parsed.segments.length, 2);
  assert.equal(parsed.segments[0].seq, 10);
  assert.deepEqual(parsed.segments[0].range, { length: 1000, offset: 720 });
  assert.equal(parsed.segments[1].seq, 11);
  assert.deepEqual(parsed.segments[1].range, { length: 1500, offset: 1720 });
});

test('fillTemplate, parseIsoDuration, and buildFileName avoid duplicate height suffixes', () => {
  assert.equal(
    Offscreen.fillTemplate('chunk_$RepresentationID$_$Number%04d$_$$.m4s', { RepresentationID: 'v1', Number: '7' }),
    'chunk_v1_0007_$.m4s'
  );
  assert.equal(Offscreen.parseIsoDuration('PT1H2M3.5S'), 3723.5);
  assert.equal(Offscreen.buildFileName('测试视频 1080p', 1080, '.ts'), '测试视频 1080p.ts');
  assert.equal(Offscreen.buildFileName('测试视频', 1080, '.ts'), '测试视频_1080p.ts');
  assert.equal(Offscreen.buildFileName('CON', 0, '.mp4', 'audio'), '_CON_audio.mp4');
});
