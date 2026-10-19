/* 大肥鱼 · 视频嗅探下载器 —— 音视频合并（分片 MP4 级别封装）
 * 把同一视频的「只有画面」和「只有声音」两个 fMP4 文件封成一个 mp4：
 * 合并 moov（两条 trak + mvex），再把两边分片按时间交错排好，顺便改写 track_ID / 序号 / base_data_offset。
 * 纯函数，浏览器与 Node 都能跑（Node 18+ 自带 Blob）。
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SniffMux = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function u32(b, o) {
    return ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
  }
  function u64(b, o) {
    return u32(b, o) * 4294967296 + u32(b, o + 4);
  }
  function p32(v) {
    return new Uint8Array([(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]);
  }
  function fourcc(b, o) {
    return String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
  }
  function concat(parts) {
    var len = 0;
    for (var i = 0; i < parts.length; i++) len += parts[i].length;
    var out = new Uint8Array(len);
    var off = 0;
    for (var j = 0; j < parts.length; j++) {
      out.set(parts[j], off);
      off += parts[j].length;
    }
    return out;
  }
  function makeBox(type, payload) {
    var size = 8 + payload.length;
    var head = concat([p32(size), new Uint8Array([type.charCodeAt(0), type.charCodeAt(1), type.charCodeAt(2), type.charCodeAt(3)])]);
    return concat([head, payload]);
  }
  function parseBoxes(bytes, start, end) {
    var out = [];
    var off = start;
    while (off + 8 <= end) {
      var size = u32(bytes, off);
      var type = fourcc(bytes, off + 4);
      var header = 8;
      if (size === 1) {
        if (off + 16 > end) break;
        size = u64(bytes, off + 8);
        header = 16;
      } else if (size === 0) {
        size = end - off;
      }
      if (size < header || off + size > end) break;
      out.push({ type: type, start: off, size: size, header: header, end: off + size });
      off += size;
    }
    return out;
  }
  function children(bytes, box) {
    return box ? parseBoxes(bytes, box.start + box.header, box.end) : [];
  }
  function sliceBox(bytes, box) {
    return bytes.slice(box.start, box.end);
  }
  function findChild(bytes, box, type) {
    var kids = children(bytes, box);
    for (var i = 0; i < kids.length; i++) if (kids[i].type === type) return kids[i];
    return null;
  }

  async function readHead(blob, off) {
    if (off + 8 > blob.size) return null;
    var bytes = new Uint8Array(await blob.slice(off, Math.min(off + 16, blob.size)).arrayBuffer());
    var size = u32(bytes, 0);
    var type = fourcc(bytes, 4);
    var header = 8;
    if (size === 1) {
      size = u64(bytes, 8);
      header = 16;
    } else if (size === 0) {
      size = blob.size - off;
    }
    return { type: type, size: size, header: header, offset: off };
  }

  async function scan(blob, onProgress) {
    var ftyp = null;
    var moov = null;
    var fragments = [];
    var off = 0;
    while (true) {
      var head = await readHead(blob, off);
      if (!head) break;
      if (head.type === 'ftyp' && !ftyp) {
        ftyp = new Uint8Array(await blob.slice(head.offset, head.offset + head.size).arrayBuffer());
        off += head.size;
      } else if (head.type === 'moov' && !moov) {
        moov = new Uint8Array(await blob.slice(head.offset, head.offset + head.size).arrayBuffer());
        off += head.size;
      } else if (head.type === 'moof') {
        var moofBytes = new Uint8Array(await blob.slice(head.offset, head.offset + head.size).arrayBuffer());
        var next = await readHead(blob, head.offset + head.size);
        var mdatOffset = head.offset + head.size;
        var mdatSize = next && next.type === 'mdat' ? next.size : 0;
        fragments.push({ moof: moofBytes, mdatOffset: mdatOffset, mdatSize: mdatSize });
        off = mdatOffset + mdatSize;
      } else {
        off += head.size;
      }
      if (onProgress && (fragments.length % 10 === 0)) onProgress(off);
    }
    if (!moov) throw new Error('找不到 moov，不是可合并的 MP4');
    if (!fragments.length) throw new Error('找不到 moof，不是分片 MP4');
    return { ftyp: ftyp, moov: moov, fragments: fragments };
  }

  function infoOfMoov(moovBytes) {
    var moovBox = parseBoxes(moovBytes, 0, moovBytes.length)[0];
    if (!moovBox || moovBox.type !== 'moov') throw new Error('moov 结构异常');
    var kids = children(moovBytes, moovBox);
    var info = { mvhd: null, trak: null, mvex: null, udta: null, trakBytes: null };
    for (var i = 0; i < kids.length; i++) {
      var k = kids[i];
      if (k.type === 'mvhd') info.mvhd = k;
      else if (k.type === 'trak') info.trak = k;
      else if (k.type === 'mvex') info.mvex = k;
      else if (k.type === 'udta') info.udta = k;
    }
    if (!info.trak) throw new Error('缺少 trak');
    info.trakBytes = sliceBox(moovBytes, info.trak);
    info.timescale = timescaleOf(moovBytes, info.trak);
    info.trackId = trackIdOf(moovBytes, info.trak);
    return info;
  }

  function trackIdOf(bytes, trakBox) {
    var tkhd = findChild(bytes, trakBox, 'tkhd');
    if (!tkhd) return 0;
    var version = bytes[tkhd.start + tkhd.header];
    var off = tkhd.start + tkhd.header + 4 + (version === 1 ? 16 : 8);
    return u32(bytes, off);
  }

  function timescaleOf(bytes, trakBox) {
    var mdia = findChild(bytes, trakBox, 'mdia');
    var mdhd = mdia ? findChild(bytes, mdia, 'mdhd') : null;
    if (!mdhd) return 0;
    var version = bytes[mdhd.start + mdhd.header];
    var off = mdhd.start + mdhd.header + 4 + (version === 1 ? 16 : 8);
    return u32(bytes, off);
  }

  function patchTrackId(trakBytes, newId) {
    var trakBox = parseBoxes(trakBytes, 0, trakBytes.length)[0];
    var tkhd = findChild(trakBytes, trakBox, 'tkhd');
    if (!tkhd) return;
    var version = trakBytes[tkhd.start + tkhd.header];
    var off = tkhd.start + tkhd.header + 4 + (version === 1 ? 16 : 8);
    var id = p32(newId);
    trakBytes.set(id, off);
  }

  function patchTrexTrackId(mvexBytes, newId) {
    var mvexBox = parseBoxes(mvexBytes, 0, mvexBytes.length)[0];
    var trex = findChild(mvexBytes, mvexBox, 'trex');
    if (!trex) return null;
    var out = mvexBytes.slice(trex.start, trex.end);
    var outBox = parseBoxes(out, 0, out.length)[0];
    out.set(p32(newId), outBox.start + outBox.header + 4);
    return out;
  }

  function describe(moofBytes, timescale) {
    var moofBox = parseBoxes(moofBytes, 0, moofBytes.length)[0];
    var kids = children(moofBytes, moofBox);
    var mfhd = null, traf = null;
    for (var i = 0; i < kids.length; i++) {
      if (kids[i].type === 'mfhd') mfhd = kids[i];
      else if (kids[i].type === 'traf') traf = kids[i];
    }
    var tfhd = null, tfdt = null;
    var tkids = traf ? children(moofBytes, traf) : [];
    for (var j = 0; j < tkids.length; j++) {
      if (tkids[j].type === 'tfhd') tfhd = tkids[j];
      else if (tkids[j].type === 'tfdt') tfdt = tkids[j];
    }
    if (!tfhd) throw new Error('分片缺少 tfhd');
    var flags = u32(moofBytes, tfhd.start + tfhd.header) & 0xffffff;
    var trackId = u32(moofBytes, tfhd.start + tfhd.header + 4);
    var time = 0;
    if (tfdt) {
      var v = moofBytes[tfdt.start + tfdt.header];
      time = v === 1 ? u64(moofBytes, tfdt.start + tfdt.header + 4) : u32(moofBytes, tfdt.start + tfdt.header + 4);
    }
    return { mfhd: mfhd, tfhd: tfhd, flags: flags, trackId: trackId, time: itemTime(time, timescale) };
  }

  function itemTime(raw, scale) {
    return scale ? raw / scale : raw;
  }

  /**
   * 合并画面 + 声音。
   * @param {Blob} videoBlob 只有画面的分片 MP4
   * @param {Blob} audioBlob 只有声音的分片 MP4
   * @param {{onProgress?:Function}} [options]
   * @returns {Promise<Blob>}
   */
  async function muxFragmentedMp4(videoBlob, audioBlob, options) {
    var opts = options || {};
    var onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : function () {};

    onProgress({ phase: '分析画面' });
    var video = await scan(videoBlob, function (read) { onProgress({ phase: '分析画面', read: read }); });
    onProgress({ phase: '分析声音' });
    var audio = await scan(audioBlob, function (read) { onProgress({ phase: '分析声音', read: read }); });

    var vin = infoOfMoov(video.moov);
    var ain = infoOfMoov(audio.moov);
    var vId = vin.trackId || 1;
    var aId = ain.trackId || 1;
    var newAId = aId === vId ? aId + 1 : aId;

    // —— 音频 trak / trex ——
    var aTrakBytes = ain.trakBytes;
    if (aId !== newAId) patchTrackId(aTrakBytes, newAId);
    var aTrex = null;
    if (ain.mvex) {
      var aMvexBytes = sliceBox(audio.moov, ain.mvex);
      aTrex = patchTrexTrackId(aMvexBytes, newAId);
    }
    if (!aTrex) throw new Error('声音文件缺少 trex');

    // —— 视频 mvhd / trak / trex ——
    var mvhdBytes = sliceBox(video.moov, vin.mvhd);
    var mvhdBox = parseBoxes(mvhdBytes, 0, mvhdBytes.length)[0];
    mvhdBytes.set(p32(Math.max(vId, newAId) + 1), mvhdBox.start + mvhdBox.header + (mvhdBytes.length - mvhdBox.header - 4));
    if (!vin.mvex) throw new Error('画面文件缺少 mvex');
    var vMvexBytes = sliceBox(video.moov, vin.mvex);
    var vTrex = patchTrexTrackId(vMvexBytes, vId);
    if (!vTrex) throw new Error('画面文件缺少 trex');

    var mvex = makeBox('mvex', concat([vTrex, aTrex]));
    var moovParts = [mvhdBytes, vin.trakBytes, aTrakBytes, mvex];
    if (vin.udta) moovParts.push(sliceBox(video.moov, vin.udta));
    var moov = makeBox('moov', concat(moovParts));

    var ftyp = video.ftyp || audio.ftyp || makeBox('ftyp', new Uint8Array([0x69, 0x73, 0x6f, 0x6d, 0, 0, 2, 0, 0x69, 0x73, 0x6f, 0x6d, 0x69, 0x73, 0x6f, 0x32, 0x61, 0x76, 0x63, 0x31, 0x6d, 0x70, 0x34, 0x31]));

    // —— 分片按播放时间交错 ——
    var vs = [];
    for (var i = 0; i < video.fragments.length; i++) {
      vs.push({ kind: 'v', frag: video.fragments[i], desc: describe(video.fragments[i].moof, vin.timescale) });
    }
    var as = [];
    for (var j = 0; j < audio.fragments.length; j++) {
      as.push({ kind: 'a', frag: audio.fragments[j], desc: describe(audio.fragments[j].moof, ain.timescale) });
    }
    var merged = [];
    var vi = 0, ai = 0;
    while (vi < vs.length || ai < as.length) {
      var pickVideo;
      if (vi >= vs.length) pickVideo = false;
      else if (ai >= as.length) pickVideo = true;
      else pickVideo = vs[vi].desc.time <= as[ai].desc.time;
      merged.push(pickVideo ? vs[vi++] : as[ai++]);
    }

    var parts = [ftyp, moov];
    var base = ftyp.length + moov.length;
    var seq = 0;
    for (var idx = 0; idx < merged.length; idx++) {
      var item = merged[idx];
      var srcBlob = item.kind === 'v' ? videoBlob : audioBlob;
      var moofBytes = new Uint8Array(item.frag.moof);
      if (item.kind === 'a' && item.desc.trackId !== newAId) {
        moofBytes.set(p32(newAId), item.desc.tfhd.start + item.desc.tfhd.header + 4);
      }
      if (item.desc.flags & 0x000001) {
        var off64 = item.desc.tfhd.start + item.desc.tfhd.header + 8;
        var hi = Math.floor(base / 4294967296);
        var lo = base % 4294967296;
        moofBytes.set(p32(hi), off64);
        moofBytes.set(p32(lo), off64 + 4);
      }
      if (item.desc.mfhd) {
        seq += 1;
        moofBytes.set(p32(seq), item.desc.mfhd.start + item.desc.mfhd.header + 4);
      }
      var mdat = srcBlob.slice(item.frag.mdatOffset, item.frag.mdatOffset + item.frag.mdatSize);
      parts.push(new Blob([moofBytes, mdat]));
      base += moofBytes.length + item.frag.mdatSize;
      if (idx % 20 === 0 || idx === merged.length - 1) {
        onProgress({ phase: '合并音视频', done: idx + 1, total: merged.length });
      }
    }
    return new Blob(parts, { type: 'video/mp4' });
  }

  return { muxFragmentedMp4: muxFragmentedMp4, parseBoxes: parseBoxes };
});
