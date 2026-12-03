'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const SniffMux = require('../mux.js');

function u32(b, o) {
  return ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
}
function i32(b, o) {
  return (b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3];
}
function u64(b, o) {
  return u32(b, o) * 4294967296 + u32(b, o + 4);
}
function p32(v) {
  return new Uint8Array([(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]);
}
function p64(v) {
  const hi = Math.floor(v / 4294967296);
  const lo = v % 4294967296;
  return concat([p32(hi), p32(lo)]);
}
function concat(parts) {
  const len = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(len);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}
function box(type, payload) {
  const head = concat([p32(8 + payload.length), Buffer.from(type, 'ascii')]);
  return concat([head, payload]);
}
function fullBox(type, version, flags, payload) {
  const vf = new Uint8Array([version, (flags >>> 16) & 255, (flags >>> 8) & 255, flags & 255]);
  return box(type, concat([vf, payload]));
}

function buildInitTrack({ trackId, timescale, mvhdVersion = 0 }) {
  const ftyp = box('ftyp', Buffer.from('isom\x00\x00\x02\x00isomiso2avc1mp41', 'latin1'));
  const mvhdPayload = mvhdVersion === 1
    ? new Uint8Array(108)
    : new Uint8Array(96);
  mvhdPayload.set(p32(trackId + 1), mvhdPayload.length - 4);
  const mvhd = fullBox('mvhd', mvhdVersion, 0, mvhdPayload);

  const tkhdPayload = new Uint8Array(80);
  tkhdPayload.set(p32(trackId), 8);
  const tkhd = fullBox('tkhd', 0, 3, tkhdPayload);

  const mdhdPayload = new Uint8Array(20);
  mdhdPayload.set(p32(timescale), 8);
  const mdhd = fullBox('mdhd', 0, 0, mdhdPayload);
  const mdia = box('mdia', mdhd);
  const trak = box('trak', concat([tkhd, mdia]));

  const trexPayload = concat([p32(trackId), p32(1), p32(0), p32(0), p32(0)]);
  const trex = fullBox('trex', 0, 0, trexPayload);
  const mvex = box('mvex', trex);

  const moov = box('moov', concat([mvhd, trak, mvex]));
  return concat([ftyp, moov]);
}

function buildFragment({ seq, trackId, baseMediaTime, payloadBytes, insertPrft = false, origBaseZero = false, currentFileOffset = 0 }) {
  const mfhd = fullBox('mfhd', 0, 0, p32(seq));
  const tfhdFlags = origBaseZero ? 0x000001 : 0x020000;
  const tfhdPayload = origBaseZero ? concat([p32(trackId), p64(0)]) : p32(trackId);
  const tfhd = fullBox('tfhd', 0, tfhdFlags, tfhdPayload);
  const tfdt = fullBox('tfdt', 0, 0, p32(baseMediaTime));

  // Build trun with placeholder data_offset, then patch it accurately for source layout
  const trunPlaceholder = fullBox('trun', 0, 0x000001, concat([p32(1), p32(0)]));
  const traf = box('traf', concat([tfhd, tfdt, trunPlaceholder]));
  const moof = box('moof', concat([mfhd, traf]));

  const prft = insertPrft ? box('prft', new Uint8Array(16)) : new Uint8Array(0);
  const mdat = box('mdat', payloadBytes);

  const mdatPayloadStart = currentFileOffset + moof.length + prft.length + 8;
  const baseInSource = origBaseZero ? 0 : currentFileOffset;
  const realDataOffset = mdatPayloadStart - baseInSource;

  // Locate trun inside moof and patch data_offset
  const moofBoxes = SniffMux.parseBoxes(moof, 0, moof.length);
  const moofKids = SniffMux.parseBoxes(moof, moofBoxes[0].start + 8, moofBoxes[0].end);
  const trafBox = moofKids.find((b) => b.type === 'traf');
  const trafKids = SniffMux.parseBoxes(moof, trafBox.start + 8, trafBox.end);
  const trunBox = trafKids.find((b) => b.type === 'trun');
  moof.set(p32(realDataOffset), trunBox.start + trunBox.header + 8);

  return concat([moof, prft, mdat]);
}

test('muxFragmentedMp4 remaps conflicting track IDs, updates mvhd.next_track_ID, and interleaves by timestamp', async () => {
  const vInit = buildInitTrack({ trackId: 1, timescale: 1000, mvhdVersion: 0 });
  const aInit = buildInitTrack({ trackId: 1, timescale: 48000, mvhdVersion: 0 });

  const vPay1 = Uint8Array.from([1, 2, 3, 4]);
  const vPay2 = Uint8Array.from([5, 6, 7, 8]);
  const aPay1 = Uint8Array.from([11, 12, 13]);
  const aPay2 = Uint8Array.from([14, 15, 16]);

  const vFrag1 = buildFragment({ seq: 1, trackId: 1, baseMediaTime: 0, payloadBytes: vPay1, currentFileOffset: vInit.length });
  const vFrag2 = buildFragment({ seq: 2, trackId: 1, baseMediaTime: 2000, payloadBytes: vPay2, currentFileOffset: vInit.length + vFrag1.length });
  const aFrag1 = buildFragment({ seq: 1, trackId: 1, baseMediaTime: 24000, payloadBytes: aPay1, currentFileOffset: aInit.length }); // 0.5s
  const aFrag2 = buildFragment({ seq: 2, trackId: 1, baseMediaTime: 120000, payloadBytes: aPay2, currentFileOffset: aInit.length + aFrag1.length }); // 2.5s

  const videoBlob = new Blob([vInit, vFrag1, vFrag2]);
  const audioBlob = new Blob([aInit, aFrag1, aFrag2]);

  const outBlob = await SniffMux.muxFragmentedMp4(videoBlob, audioBlob);
  const out = new Uint8Array(await outBlob.arrayBuffer());
  const topBoxes = SniffMux.parseBoxes(out, 0, out.length);

  assert.equal(topBoxes[0].type, 'ftyp');
  assert.equal(topBoxes[1].type, 'moov');

  const moovKids = SniffMux.parseBoxes(out, topBoxes[1].start + 8, topBoxes[1].end);
  const mvhd = moovKids.find((b) => b.type === 'mvhd');
  const nextTrackId = u32(out, mvhd.start + mvhd.header + 96);
  assert.equal(nextTrackId, 3);

  const traks = moovKids.filter((b) => b.type === 'trak');
  assert.equal(traks.length, 2);
  const tkhd1 = SniffMux.parseBoxes(out, traks[0].start + 8, traks[0].end).find((b) => b.type === 'tkhd');
  const tkhd2 = SniffMux.parseBoxes(out, traks[1].start + 8, traks[1].end).find((b) => b.type === 'tkhd');
  assert.equal(u32(out, tkhd1.start + tkhd1.header + 12), 1);
  assert.equal(u32(out, tkhd2.start + tkhd2.header + 12), 2);

  // Interleave order: v1 (0s), a1 (0.5s), v2 (2.0s), a2 (2.5s)
  const moofs = topBoxes.filter((b) => b.type === 'moof');
  const mdats = topBoxes.filter((b) => b.type === 'mdat');
  assert.equal(moofs.length, 4);
  assert.equal(mdats.length, 4);

  const payloads = mdats.map((m) => Array.from(out.slice(m.start + 8, m.end)));
  assert.deepEqual(payloads, [
    Array.from(vPay1),
    Array.from(aPay1),
    Array.from(vPay2),
    Array.from(aPay2)
  ]);

  // Sequence numbers should be 1, 2, 3, 4 and track IDs 1, 2, 1, 2
  const seqsAndTracks = moofs.map((m) => {
    const kids = SniffMux.parseBoxes(out, m.start + 8, m.end);
    const mfhd = kids.find((k) => k.type === 'mfhd');
    const traf = kids.find((k) => k.type === 'traf');
    const tfhd = SniffMux.parseBoxes(out, traf.start + 8, traf.end).find((k) => k.type === 'tfhd');
    return {
      seq: u32(out, mfhd.start + mfhd.header + 4),
      trackId: u32(out, tfhd.start + tfhd.header + 4)
    };
  });
  assert.deepEqual(seqsAndTracks, [
    { seq: 1, trackId: 1 },
    { seq: 2, trackId: 2 },
    { seq: 3, trackId: 1 },
    { seq: 4, trackId: 2 }
  ]);
});

test('muxFragmentedMp4 skips boxes between moof and mdat (prft) and recalculates sidx base_data_offset=0 + trun.data_offset', async () => {
  const vInit = buildInitTrack({ trackId: 1, timescale: 1000, mvhdVersion: 1 });
  const aInit = buildInitTrack({ trackId: 2, timescale: 1000, mvhdVersion: 1 });

  const vPay = Uint8Array.from([0xaa, 0xbb, 0xcc, 0xdd, 0xee]);
  const aPay = Uint8Array.from([0x10, 0x20, 0x30]);

  const vFrag = buildFragment({
    seq: 1,
    trackId: 1,
    baseMediaTime: 0,
    payloadBytes: vPay,
    insertPrft: true,
    origBaseZero: true,
    currentFileOffset: vInit.length
  });
  const aFrag = buildFragment({
    seq: 1,
    trackId: 2,
    baseMediaTime: 0,
    payloadBytes: aPay,
    insertPrft: false,
    origBaseZero: true,
    currentFileOffset: aInit.length
  });

  const outBlob = await SniffMux.muxFragmentedMp4(new Blob([vInit, vFrag]), new Blob([aInit, aFrag]));
  const out = new Uint8Array(await outBlob.arrayBuffer());
  const topBoxes = SniffMux.parseBoxes(out, 0, out.length);

  const mvhd = SniffMux.parseBoxes(out, topBoxes[1].start + 8, topBoxes[1].end).find((b) => b.type === 'mvhd');
  assert.equal(u32(out, mvhd.start + mvhd.header + 108), 3);

  const moofBoxes = topBoxes.filter((b) => b.type === 'moof');
  const mdatBoxes = topBoxes.filter((b) => b.type === 'mdat');
  assert.equal(moofBoxes.length, 2);
  assert.equal(mdatBoxes.length, 2);

  for (let i = 0; i < 2; i++) {
    const moof = moofBoxes[i];
    const mdat = mdatBoxes[i];
    const traf = SniffMux.parseBoxes(out, moof.start + 8, moof.end).find((b) => b.type === 'traf');
    const tkids = SniffMux.parseBoxes(out, traf.start + 8, traf.end);
    const tfhd = tkids.find((b) => b.type === 'tfhd');
    const trun = tkids.find((b) => b.type === 'trun');

    const newBase = u64(out, tfhd.start + tfhd.header + 8);
    const newDataOffset = i32(out, trun.start + trun.header + 8);
    assert.equal(newBase, moof.start);
    assert.equal(newBase + newDataOffset, mdat.start + 8);
  }

  assert.deepEqual(Array.from(out.slice(mdatBoxes[0].start + 8, mdatBoxes[0].end)), Array.from(vPay));
  assert.deepEqual(Array.from(out.slice(mdatBoxes[1].start + 8, mdatBoxes[1].end)), Array.from(aPay));
});
