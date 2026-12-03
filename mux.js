/* 大肥鱼 · 视频嗅探下载器 —— 音视频合并（分片 MP4 级别封装）
 * 把同一视频的「只有画面」和「只有声音」两个 fMP4 文件封成一个 mp4：
 * 合并 moov（两条 trak + mvex），再把两边分片按时间交错排好，顺便改写 track_ID / 序号 / base_data_offset。
 * 纯函数，浏览器与 Node 都能跑（Node 18+ 自带 Blob）。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SniffMux = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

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
  function fourcc(b, o) {
    return String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
  }
  function concat(parts) {
    let len = 0;
    for (let i = 0; i < parts.length; i++) len += parts[i].length;
    const out = new Uint8Array(len);
    let off = 0;
    for (let j = 0; j < parts.length; j++) {
      out.set(parts[j], off);
      off += parts[j].length;
    }
    return out;
  }
  function makeBox(type, payload) {
    const size = 8 + payload.length;
    const head = concat([p32(size), new Uint8Array([type.charCodeAt(0), type.charCodeAt(1), type.charCodeAt(2), type.charCodeAt(3)])]);
    return concat([head, payload]);
  }
  function parseBoxes(bytes, start, end) {
    const out = [];
    let off = start;
    while (off + 8 <= end) {
      let size = u32(bytes, off);
      const type = fourcc(bytes, off + 4);
      let header = 8;
      if (size === 1) {
        if (off + 16 > end) break;
        size = u64(bytes, off + 8);
        header = 16;
      } else if (size === 0) {
        size = end - off;
      }
      if (size < header || off + size > end) break;
      out.push({ type, start: off, size, header, end: off + size });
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
    const kids = children(bytes, box);
    for (let i = 0; i < kids.length; i++) if (kids[i].type === type) return kids[i];
    return null;
  }

  async function readHead(blob, off) {
    if (off + 8 > blob.size) return null;
    const bytes = new Uint8Array(await blob.slice(off, Math.min(off + 16, blob.size)).arrayBuffer());
    let size = u32(bytes, 0);
    const type = fourcc(bytes, 4);
    let header = 8;
    if (size === 1) {
      if (bytes.length < 16) return null;
      size = u64(bytes, 8);
      header = 16;
    } else if (size === 0) {
      size = blob.size - off;
    }
    if (size < header || off + size > blob.size) return null;
    return { type, size, header, offset: off };
  }

  async function scan(blob, onProgress) {
    let ftyp = null;
    let moov = null;
    const fragments = [];
    let off = 0;
    while (true) {
      const head = await readHead(blob, off);
      if (!head) break;
      if (head.type === 'ftyp' && !ftyp) {
        ftyp = new Uint8Array(await blob.slice(head.offset, head.offset + head.size).arrayBuffer());
        off += head.size;
      } else if (head.type === 'moov' && !moov) {
        moov = new Uint8Array(await blob.slice(head.offset, head.offset + head.size).arrayBuffer());
        off += head.size;
      } else if (head.type === 'moof') {
        const moofBytes = new Uint8Array(await blob.slice(head.offset, head.offset + head.size).arrayBuffer());
        let cursor = head.offset + head.size;
        let mdatOffset = cursor;
        let mdatSize = 0;
        while (true) {
          const next = await readHead(blob, cursor);
          if (!next || next.type === 'moof') {
            off = next ? next.offset : blob.size;
            break;
          }
          if (next.type === 'mdat') {
            mdatOffset = next.offset;
            mdatSize = next.size;
            off = next.offset + next.size;
            break;
          }
          cursor += next.size;
        }
        if (mdatSize === 0) throw new Error('分片缺少 mdat 数据块');
        fragments.push({ moof: moofBytes, moofOffset: head.offset, mdatOffset, mdatSize });
      } else {
        off += head.size;
      }
      if (onProgress && (fragments.length % 10 === 0)) onProgress(off);
    }
    if (!moov) throw new Error('找不到 moov，不是可合并的 MP4');
    if (!fragments.length) throw new Error('找不到 moof，不是分片 MP4');
    return { ftyp, moov, fragments };
  }

  function infoOfMoov(moovBytes) {
    const moovBox = parseBoxes(moovBytes, 0, moovBytes.length)[0];
    if (!moovBox || moovBox.type !== 'moov') throw new Error('moov 结构异常');
    const kids = children(moovBytes, moovBox);
    const info = { mvhd: null, trak: null, mvex: null, udta: null, trakBytes: null };
    for (let i = 0; i < kids.length; i++) {
      const k = kids[i];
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
    const tkhd = findChild(bytes, trakBox, 'tkhd');
    if (!tkhd) return 0;
    const version = bytes[tkhd.start + tkhd.header];
    const off = tkhd.start + tkhd.header + 4 + (version === 1 ? 16 : 8);
    return u32(bytes, off);
  }

  function timescaleOf(bytes, trakBox) {
    const mdia = findChild(bytes, trakBox, 'mdia');
    const mdhd = mdia ? findChild(bytes, mdia, 'mdhd') : null;
    if (!mdhd) return 0;
    const version = bytes[mdhd.start + mdhd.header];
    const off = mdhd.start + mdhd.header + 4 + (version === 1 ? 16 : 8);
    return u32(bytes, off);
  }

  function patchTrackId(trakBytes, newId) {
    const trakBox = parseBoxes(trakBytes, 0, trakBytes.length)[0];
    const tkhd = findChild(trakBytes, trakBox, 'tkhd');
    if (!tkhd) return;
    const version = trakBytes[tkhd.start + tkhd.header];
    const off = tkhd.start + tkhd.header + 4 + (version === 1 ? 16 : 8);
    trakBytes.set(p32(newId), off);
  }

  function patchTrexTrackId(mvexBytes, newId) {
    const mvexBox = parseBoxes(mvexBytes, 0, mvexBytes.length)[0];
    const trex = findChild(mvexBytes, mvexBox, 'trex');
    if (!trex) return null;
    const out = mvexBytes.slice(trex.start, trex.end);
    const outBox = parseBoxes(out, 0, out.length)[0];
    out.set(p32(newId), outBox.start + outBox.header + 4);
    return out;
  }

  function describe(moofBytes, timescale) {
    const moofBox = parseBoxes(moofBytes, 0, moofBytes.length)[0];
    const kids = children(moofBytes, moofBox);
    let mfhd = null;
    let traf = null;
    for (let i = 0; i < kids.length; i++) {
      if (kids[i].type === 'mfhd') mfhd = kids[i];
      else if (kids[i].type === 'traf') traf = kids[i];
    }
    let tfhd = null;
    let tfdt = null;
    const truns = [];
    const tkids = traf ? children(moofBytes, traf) : [];
    for (let j = 0; j < tkids.length; j++) {
      if (tkids[j].type === 'tfhd') tfhd = tkids[j];
      else if (tkids[j].type === 'tfdt') tfdt = tkids[j];
      else if (tkids[j].type === 'trun') truns.push(tkids[j]);
    }
    if (!tfhd) throw new Error('分片缺少 tfhd');
    const flags = u32(moofBytes, tfhd.start + tfhd.header) & 0xffffff;
    const trackId = u32(moofBytes, tfhd.start + tfhd.header + 4);
    const origBase = flags & 0x000001 ? u64(moofBytes, tfhd.start + tfhd.header + 8) : 0;
    let time = 0;
    if (tfdt) {
      const v = moofBytes[tfdt.start + tfdt.header];
      time = v === 1 ? u64(moofBytes, tfdt.start + tfdt.header + 4) : u32(moofBytes, tfdt.start + tfdt.header + 4);
    }
    return { mfhd, tfhd, truns, flags, trackId, origBase, time: itemTime(time, timescale) };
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
    const opts = options || {};
    const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : function () {};

    onProgress({ phase: '分析画面' });
    const video = await scan(videoBlob, (read) => onProgress({ phase: '分析画面', read }));
    onProgress({ phase: '分析声音' });
    const audio = await scan(audioBlob, (read) => onProgress({ phase: '分析声音', read }));

    const vin = infoOfMoov(video.moov);
    const ain = infoOfMoov(audio.moov);
    const vId = vin.trackId || 1;
    const aId = ain.trackId || 1;
    const newAId = aId === vId ? aId + 1 : aId;

    // —— 音频 trak / trex ——
    const aTrakBytes = ain.trakBytes;
    if (aId !== newAId) patchTrackId(aTrakBytes, newAId);
    let aTrex = null;
    if (ain.mvex) {
      const aMvexBytes = sliceBox(audio.moov, ain.mvex);
      aTrex = patchTrexTrackId(aMvexBytes, newAId);
    }
    if (!aTrex) throw new Error('声音文件缺少 trex');

    // —— 视频 mvhd / trak / trex ——
    const mvhdBytes = sliceBox(video.moov, vin.mvhd);
    const mvhdBox = parseBoxes(mvhdBytes, 0, mvhdBytes.length)[0];
    const mvhdVer = mvhdBytes[mvhdBox.start + mvhdBox.header];
    const nextIdOff = mvhdBox.start + mvhdBox.header + (mvhdVer === 1 ? 108 : 96);
    if (nextIdOff + 4 <= mvhdBytes.length) {
      mvhdBytes.set(p32(Math.max(vId, newAId) + 1), nextIdOff);
    }
    if (!vin.mvex) throw new Error('画面文件缺少 mvex');
    const vMvexBytes = sliceBox(video.moov, vin.mvex);
    const vTrex = patchTrexTrackId(vMvexBytes, vId);
    if (!vTrex) throw new Error('画面文件缺少 trex');

    const mvex = makeBox('mvex', concat([vTrex, aTrex]));
    const moovParts = [mvhdBytes, vin.trakBytes, aTrakBytes, mvex];
    if (vin.udta) moovParts.push(sliceBox(video.moov, vin.udta));
    const moov = makeBox('moov', concat(moovParts));

    const ftyp = video.ftyp || audio.ftyp || makeBox('ftyp', new Uint8Array([0x69, 0x73, 0x6f, 0x6d, 0, 0, 2, 0, 0x69, 0x73, 0x6f, 0x6d, 0x69, 0x73, 0x6f, 0x32, 0x61, 0x76, 0x63, 0x31, 0x6d, 0x70, 0x34, 0x31]));

    // —— 分片按播放时间交错 ——
    const vs = [];
    for (let i = 0; i < video.fragments.length; i++) {
      vs.push({ kind: 'v', frag: video.fragments[i], desc: describe(video.fragments[i].moof, vin.timescale) });
    }
    const as = [];
    for (let j = 0; j < audio.fragments.length; j++) {
      as.push({ kind: 'a', frag: audio.fragments[j], desc: describe(audio.fragments[j].moof, ain.timescale) });
    }
    const merged = [];
    let vi = 0;
    let ai = 0;
    while (vi < vs.length || ai < as.length) {
      let pickVideo;
      if (vi >= vs.length) pickVideo = false;
      else if (ai >= as.length) pickVideo = true;
      else pickVideo = vs[vi].desc.time <= as[ai].desc.time;
      merged.push(pickVideo ? vs[vi++] : as[ai++]);
    }

    const parts = [ftyp, moov];
    let base = ftyp.length + moov.length;
    let seq = 0;
    for (let idx = 0; idx < merged.length; idx++) {
      const item = merged[idx];
      const srcBlob = item.kind === 'v' ? videoBlob : audioBlob;
      const moofBytes = new Uint8Array(item.frag.moof);
      if (item.kind === 'a' && item.desc.trackId !== newAId) {
        moofBytes.set(p32(newAId), item.desc.tfhd.start + item.desc.tfhd.header + 4);
      }
      const origEffectiveBase = item.desc.flags & 0x000001 ? item.desc.origBase : item.frag.moofOffset;
      if (item.desc.flags & 0x000001) {
        const off64 = item.desc.tfhd.start + item.desc.tfhd.header + 8;
        const hi = Math.floor(base / 4294967296);
        const lo = base % 4294967296;
        moofBytes.set(p32(hi), off64);
        moofBytes.set(p32(lo), off64 + 4);
      }
      const delta = (origEffectiveBase - item.frag.mdatOffset) + moofBytes.length;
      if (delta !== 0) {
        for (let t = 0; t < item.desc.truns.length; t++) {
          const trun = item.desc.truns[t];
          if (trun.start + trun.header + 12 > trun.end) continue;
          const trunFlags = u32(moofBytes, trun.start + trun.header) & 0xffffff;
          if (trunFlags & 0x000001) {
            const dataOffPos = trun.start + trun.header + 8;
            const origDataOff = i32(moofBytes, dataOffPos);
            moofBytes.set(p32(origDataOff + delta), dataOffPos);
          }
        }
      }
      if (item.desc.mfhd) {
        seq += 1;
        moofBytes.set(p32(seq), item.desc.mfhd.start + item.desc.mfhd.header + 4);
      }
      const mdat = srcBlob.slice(item.frag.mdatOffset, item.frag.mdatOffset + item.frag.mdatSize);
      parts.push(new Blob([moofBytes, mdat]));
      base += moofBytes.length + item.frag.mdatSize;
      if (idx % 20 === 0 || idx === merged.length - 1) {
        onProgress({ phase: '合并音视频', done: idx + 1, total: merged.length });
      }
    }
    return new Blob(parts, { type: 'video/mp4' });
  }

  return { muxFragmentedMp4, parseBoxes };
});
