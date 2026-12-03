'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const SniffUtil = require('../common.js');
const VSPref = require('../pref.js');

test('parseContentRange handles 206, 416 and unknown total', () => {
  assert.deepEqual(SniffUtil.parseContentRange('bytes 0-204799/5242880'), {
    start: 0,
    end: 204799,
    total: 5242880,
    complete: true
  });
  assert.deepEqual(SniffUtil.parseContentRange('bytes */5242880'), {
    start: -1,
    end: -1,
    total: 5242880,
    complete: true
  });
  assert.deepEqual(SniffUtil.parseContentRange('bytes 0-1/*'), {
    start: 0,
    end: 1,
    total: 0,
    complete: false
  });
  assert.equal(SniffUtil.parseContentRange('invalid'), null);
});

test('sizeFromResponse distinguishes 200, 206 with total, 206 without total and 416', () => {
  const mkHeaders = (map) => (k) => map[String(k).toLowerCase()] || '';

  assert.deepEqual(
    SniffUtil.sizeFromResponse(206, mkHeaders({ 'content-range': 'bytes 0-0/1048576', 'content-length': '1' })),
    { size: 1048576, complete: true, partial: true }
  );

  assert.deepEqual(
    SniffUtil.sizeFromResponse(206, mkHeaders({ 'content-range': 'bytes 0-1/*', 'content-length': '2' })),
    { size: 0, complete: false, partial: true }
  );

  assert.deepEqual(
    SniffUtil.sizeFromResponse(200, mkHeaders({ 'content-length': '9999' })),
    { size: 9999, complete: true, partial: false }
  );

  assert.deepEqual(
    SniffUtil.sizeFromResponse(416, mkHeaders({ 'content-range': 'bytes */8888' })),
    { size: 8888, complete: true, partial: false }
  );
});

test('sanitizeName strips illegal chars, trailing dots, long titles and Windows reserved names', () => {
  assert.equal(SniffUtil.sanitizeName('a/b\\c:d*e?"f<g>h|i'), 'a b c d e f g h i');
  assert.equal(SniffUtil.sanitizeName('hello...  '), 'hello');
  assert.equal(SniffUtil.sanitizeName('CON'), '_CON');
  assert.equal(SniffUtil.sanitizeName('nul.mp4'), '_nul.mp4');
  assert.equal(SniffUtil.sanitizeName('com3'), '_com3');
  assert.equal(SniffUtil.sanitizeName('   ***   ', 'fallback'), 'fallback');
  assert.equal(SniffUtil.sanitizeName('a'.repeat(100)).length, 80);
});

test('VSPref normalizes preferences and picks matching resolutions', () => {
  assert.equal(VSPref.parsePref(null), 'auto');
  assert.equal(VSPref.parsePref('1080'), 1080);
  assert.equal(VSPref.parsePref('-5'), 'auto');
  assert.equal(VSPref.prefLabel('auto'), '最高可用');
  assert.equal(VSPref.prefLabel(1080), '1080p');

  const heights = [2160, 1080, 720, 480];
  assert.equal(VSPref.pickIndex(heights, 'auto'), 0);
  assert.equal(VSPref.pickIndex(heights, 1080), 1);
  assert.equal(VSPref.pickIndex(heights, 900), 2);
  assert.equal(VSPref.pickIndex(heights, 360), 3);
  assert.equal(VSPref.pickIndex([0, 0], 720), 0);
  assert.equal(VSPref.pickIndex([], 720), -1);
});
