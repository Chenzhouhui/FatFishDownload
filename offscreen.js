/* 大肥鱼 · 视频嗅探下载器 —— 离屏文档
 * 职责：解析 HLS / DASH、下载分片、AES-128 解密、合并 Blob、触发保存
 * 说明：本文件顶部的解析函数不依赖 DOM，方便单独测试。
 */
'use strict';

const CONCURRENCY = 4;
const MAX_SEGMENTS = 20000;

const util = typeof SniffUtil !== 'undefined'
  ? SniffUtil
  : (typeof require === 'function' ? require('./common.js') : null);

/** @type {Map<string, AbortController>} */
const active = new Map();
/** @type {Map<string, Promise<CryptoKey>>} */
const keyCache = new Map();
/** @type {Map<string, any>} */
const blobRevokeTimers = new Map();

/* ============================== 基础工具 ============================== */

function absUrl(u, base) {
  try {
    return new URL(u, base).href;
  } catch (_) {
    return u;
  }
}

function parseAttrs(str) {
  const out = {};
  const re = /([A-Za-z0-9-]+)=("[^"]*"|[^,]*)/g;
  let m;
  while ((m = re.exec(str))) out[m[1]] = m[2].replace(/^"|"$/g, '');
  return out;
}

function parseByteRange(value) {
  if (!value) return null;
  const parts = String(value).trim().split('@');
  const length = parseInt(parts[0], 10);
  if (!(length > 0)) return null;
  if (parts.length > 1) {
    return { length, offset: parseInt(parts[1], 10) || 0, explicitOffset: true };
  }
  return { length, offset: 0, explicitOffset: false };
}

function parseIsoDuration(value) {
  if (!value) return 0;
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?)?$/.exec(String(value).trim());
  if (!m) return 0;
  return (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (parseFloat(m[4]) || 0);
}

function hexToBytes(hex) {
  const clean = String(hex || '').replace(/^0x/i, '').replace(/\s+/g, '');
  const h = clean.padStart(32, '0').slice(-32);
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16) || 0;
  return out;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function shortUrl(u) {
  try {
    const url = new URL(u);
    return url.host + url.pathname.slice(-40);
  } catch (_) {
    return String(u).slice(-60);
  }
}

function formatBytes(n) {
  if (!n) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return v.toFixed(i === 0 ? 0 : 1) + ' ' + units[i];
}

/* ============================== HLS 解析 ============================== */

/**
 * 解析 master playlist（多码率列表）
 * @returns {{variants: any[], media: any[]}}
 */
function parseMasterPlaylist(text, baseUrl) {
  const lines = String(text).replace(/^\uFEFF/, '').split(/\r?\n/);
  const variants = [];
  const media = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    if (line.startsWith('#EXT-X-MEDIA:')) {
      const a = parseAttrs(line.slice(13));
      media.push({
        type: a.TYPE || '',
        groupId: a['GROUP-ID'] || '',
        name: a.NAME || '',
        language: a.LANGUAGE || '',
        uri: a.URI ? absUrl(a.URI, baseUrl) : null,
        isDefault: a.DEFAULT === 'YES'
      });
      continue;
    }

    if (line.startsWith('#EXT-X-STREAM-INF:')) {
      const a = parseAttrs(line.slice(18));
      let uri = '';
      for (let j = i + 1; j < lines.length; j++) {
        const next = lines[j].trim();
        if (!next || next.startsWith('#')) continue;
        uri = next;
        i = j;
        break;
      }
      if (!uri) continue;

      let width = 0;
      let height = 0;
      if (a.RESOLUTION) {
        const m = a.RESOLUTION.match(/(\d+)x(\d+)/);
        if (m) {
          width = parseInt(m[1], 10);
          height = parseInt(m[2], 10);
        }
      }

      variants.push({
        url: absUrl(uri, baseUrl),
        width,
        height,
        bandwidth: parseInt(a.BANDWIDTH || a['AVERAGE-BANDWIDTH'] || '0', 10) || 0,
        codecs: a.CODECS || '',
        frameRate: a['FRAME-RATE'] ? parseFloat(a['FRAME-RATE']) : 0,
        audioGroup: a.AUDIO || '',
        name: a.NAME || ''
      });
    }
  }

  variants.sort((a, b) => (b.height - a.height) || (b.bandwidth - a.bandwidth));
  return { variants, media };
}

/** 从多码率中挑选：优先完全匹配高度，其次最接近，未指定则最高 */
function pickVariant(variants, height) {
  if (!variants || !variants.length) return null;
  if (!height || height === 'best') return variants[0];
  const target = Number(height) || 0;
  let best = variants[0];
  let bestScore = Infinity;
  for (const v of variants) {
    const h = v.height || 0;
    const score = h === target ? -1 : Math.abs(h - target);
    if (score < bestScore) {
      bestScore = score;
      best = v;
    }
  }
  return best;
}

/**
 * 解析 media playlist（分片列表），支持 BYTERANGE、EXT-X-MAP、AES-128 KEY
 */
function parseMediaPlaylist(text, baseUrl) {
  const lines = String(text).replace(/^\uFEFF/, '').split(/\r?\n/);
  const segments = [];
  const rangeCursor = new Map();
  let seq = 0;
  let lastKey = null;
  let map = null;
  let pendingDuration = 0;
  let pendingRange = null;
  let hasKey = false;
  let endList = false;

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;

    if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) {
      seq = parseInt(line.slice(22), 10) || 0;
      continue;
    }
    if (line.startsWith('#EXT-X-KEY:')) {
      const a = parseAttrs(line.slice(11));
      if (!a.METHOD || a.METHOD === 'NONE') {
        lastKey = null;
      } else {
        lastKey = { method: a.METHOD, uri: a.URI ? absUrl(a.URI, baseUrl) : '', iv: a.IV || '' };
        hasKey = true;
      }
      continue;
    }
    if (line.startsWith('#EXT-X-MAP:')) {
      const a = parseAttrs(line.slice(11));
      map = { uri: absUrl(a.URI, baseUrl), range: parseByteRange(a.BYTERANGE) };
      continue;
    }
    if (line.startsWith('#EXTINF:')) {
      pendingDuration = parseFloat(line.slice(8)) || 0;
      continue;
    }
    if (line.startsWith('#EXT-X-BYTERANGE:')) {
      pendingRange = parseByteRange(line.slice(17));
      continue;
    }
    if (line.startsWith('#EXT-X-ENDLIST')) {
      endList = true;
      continue;
    }
    if (line.startsWith('#')) continue;

    const url = absUrl(line, baseUrl);
    let range = null;
    if (pendingRange) {
      const cursor = rangeCursor.get(url) || 0;
      const offset = pendingRange.explicitOffset ? pendingRange.offset : cursor;
      range = { length: pendingRange.length, offset };
      rangeCursor.set(url, offset + pendingRange.length);
    }

    segments.push({
      url,
      duration: pendingDuration,
      range,
      key: lastKey,
      seq: seq + segments.length,
      map
    });
    pendingDuration = 0;
    pendingRange = null;
  }

  return { segments, map, isFmp4: !!map, hasKey, endList };
}

/* ============================== DASH 解析 ============================== */

function xmlChildren(el, name) {
  const out = [];
  if (!el) return out;
  for (const child of el.children) {
    if (child.nodeType === 1 && (!name || child.localName === name)) out.push(child);
  }
  return out;
}

function xmlChild(el, name) {
  if (!el) return null;
  for (const child of el.children) {
    if (child.nodeType === 1 && child.localName === name) return child;
  }
  return null;
}

function xmlText(el) {
  return el ? (el.textContent || '').trim() : '';
}

function resolveBase(el, parentBase) {
  const baseEl = xmlChild(el, 'BaseURL');
  const raw = xmlText(baseEl);
  return raw ? absUrl(raw, parentBase) : parentBase;
}

/** 替换 DASH 模板中的 $Number$ / $Time$ / $RepresentationID$ / $Bandwidth$ */
function fillTemplate(tpl, vars) {
  return String(tpl).replace(/\$\$|\$([A-Za-z]+)(?:%0(\d+)d)?\$/g, (match, name, pad) => {
    if (match === '$$') return '$';
    if (!(name in vars)) return match;
    const v = String(vars[name]);
    return pad ? v.padStart(parseInt(pad, 10), '0') : v;
  });
}

function parseSegmentTemplate(tmplEl, base, periodDur, vars) {
  const timescale = parseInt(tmplEl.getAttribute('timescale') || '1', 10) || 1;
  const startNumber = parseInt(tmplEl.getAttribute('startNumber') || '1', 10) || 1;
  const mediaTpl = tmplEl.getAttribute('media') || '';
  const initTpl = tmplEl.getAttribute('initialization') || '';
  const duration = parseFloat(tmplEl.getAttribute('duration') || '0') || 0;

  const result = {
    init: initTpl ? absUrl(fillTemplate(initTpl, vars), base) : null,
    segments: [],
    singleFile: false
  };
  if (!mediaTpl) return result;

  const timeline = xmlChild(tmplEl, 'SegmentTimeline');
  if (timeline) {
    let num = startNumber;
    let t = 0;
    for (const s of xmlChildren(timeline, 'S')) {
      const tAttr = s.getAttribute('t');
      if (tAttr != null) t = parseFloat(tAttr);
      const d = parseFloat(s.getAttribute('d') || '0');
      if (!(d > 0)) continue;
      let repeat = parseInt(s.getAttribute('r') || '0', 10);
      if (repeat < 0) {
        const end = periodDur > 0 ? periodDur * timescale : t + d;
        repeat = Math.max(0, Math.ceil((end - t) / d) - 1);
      }
      for (let k = 0; k <= repeat; k++) {
        result.segments.push({
          url: absUrl(fillTemplate(mediaTpl, Object.assign({}, vars, { Number: String(num), Time: String(Math.round(t)) })), base)
        });
        num += 1;
        t += d;
        if (result.segments.length >= MAX_SEGMENTS) break;
      }
      if (result.segments.length >= MAX_SEGMENTS) break;
    }
  } else if (duration > 0 && periodDur > 0) {
    const count = Math.min(MAX_SEGMENTS, Math.ceil((periodDur * timescale) / duration));
    for (let k = 0; k < count; k++) {
      result.segments.push({
        url: absUrl(
          fillTemplate(mediaTpl, Object.assign({}, vars, { Number: String(startNumber + k), Time: String(Math.round(k * duration)) })),
          base
        )
      });
    }
  }

  if (!result.segments.length) result.singleFile = true;
  return result;
}

function parseSegmentList(listEl, base) {
  const result = { init: null, segments: [], singleFile: false };
  const initEl = xmlChild(listEl, 'Initialization');
  if (initEl) {
    const src = initEl.getAttribute('sourceURL');
    if (src) result.init = absUrl(src, base);
  }
  for (const su of xmlChildren(listEl, 'SegmentURL')) {
    const media = su.getAttribute('media');
    if (!media) continue;
    const seg = { url: absUrl(media, base) };
    const range = su.getAttribute('mediaRange');
    if (range) {
      const m = /^(\d+)-(\d+)$/.exec(range);
      if (m) seg.range = { offset: parseInt(m[1], 10), length: parseInt(m[2], 10) - parseInt(m[1], 10) + 1 };
    }
    result.segments.push(seg);
  }
  if (!result.segments.length) result.singleFile = true;
  return result;
}

function parseMpd(xml, mpdUrl) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const root = doc.documentElement;
  if (!root || root.localName !== 'MPD' || doc.getElementsByTagName('parsererror').length) {
    throw new Error('MPD 解析失败，文件格式不正确');
  }

  const mpdDuration = parseIsoDuration(root.getAttribute('mediaPresentationDuration'));
  const drm = doc.getElementsByTagName('ContentProtection').length > 0;
  const result = { video: [], audio: [], drm, duration: mpdDuration };

  const mpdBase = resolveBase(root, mpdUrl);
  const periods = xmlChildren(root, 'Period');
  if (!periods.length) throw new Error('MPD 中没有 Period');

  for (const period of periods) {
    const periodBase = resolveBase(period, mpdBase);
    const periodDur = parseIsoDuration(period.getAttribute('duration')) || mpdDuration;

    for (const adaptation of xmlChildren(period, 'AdaptationSet')) {
      const contentType = adaptation.getAttribute('contentType') || (adaptation.getAttribute('mimeType') || '').split('/')[0] || '';
      const asBase = resolveBase(adaptation, periodBase);

      for (const rep of xmlChildren(adaptation, 'Representation')) {
        const repBase = resolveBase(rep, asBase);
        const mimeType = rep.getAttribute('mimeType') || adaptation.getAttribute('mimeType') || '';
        const ct = contentType || mimeType.split('/')[0];
        if (ct !== 'video' && ct !== 'audio') continue;

        const info = {
          id: rep.getAttribute('id') || '',
          bandwidth: parseInt(rep.getAttribute('bandwidth') || '0', 10) || 0,
          width: parseInt(rep.getAttribute('width') || adaptation.getAttribute('width') || '0', 10) || 0,
          height: parseInt(rep.getAttribute('height') || adaptation.getAttribute('height') || '0', 10) || 0,
          codecs: rep.getAttribute('codecs') || adaptation.getAttribute('codecs') || '',
          mimeType,
          baseUrl: repBase,
          init: null,
          segments: [],
          singleFile: false
        };

        const vars = { RepresentationID: info.id, Bandwidth: String(info.bandwidth) };
        const tmplEl = xmlChild(rep, 'SegmentTemplate') || xmlChild(adaptation, 'SegmentTemplate');
        const listEl = xmlChild(rep, 'SegmentList') || xmlChild(adaptation, 'SegmentList');
        const baseEl = xmlChild(rep, 'SegmentBase') || xmlChild(adaptation, 'SegmentBase');

        if (tmplEl) {
          const parsed = parseSegmentTemplate(tmplEl, repBase, periodDur, vars);
          Object.assign(info, parsed);
        } else if (listEl) {
          Object.assign(info, parseSegmentList(listEl, repBase));
        } else if (baseEl) {
          info.singleFile = true;
        } else {
          info.singleFile = true;
        }

        if (ct === 'video') result.video.push(info);
        else result.audio.push(info);
      }
    }
  }

  result.video.sort((a, b) => (b.height - a.height) || (b.bandwidth - a.bandwidth));
  result.audio.sort((a, b) => b.bandwidth - a.bandwidth);
  return result;
}

/* ============================== 网络与解密 ============================== */

async function fetchText(url, signal) {
  let lastError = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, { credentials: 'include', cache: 'no-store', signal });
      if (!res.ok) throw new Error('HTTP ' + res.status + '：' + shortUrl(url));
      return await res.text();
    } catch (e) {
      if (e && e.name === 'AbortError') throw e;
      lastError = e;
      await sleep(400 * (attempt + 1));
    }
  }
  throw lastError || new Error('读取播放列表失败');
}

async function fetchBuf(url, headers, signal) {
  let lastError = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, {
        headers: headers || {},
        credentials: 'include',
        cache: 'no-store',
        signal
      });
      if (!res.ok) throw new Error('HTTP ' + res.status + '：' + shortUrl(url));
      const buf = await res.arrayBuffer();
      if (!buf.byteLength) throw new Error('分片内容为空：' + shortUrl(url));
      return buf;
    } catch (e) {
      if (e && e.name === 'AbortError') throw e;
      lastError = e;
      await sleep(400 * (attempt + 1));
    }
  }
  throw lastError || new Error('下载分片失败');
}

async function getKey(uri, signal) {
  if (keyCache.has(uri)) return keyCache.get(uri);
  const promise = (async () => {
    const raw = await fetchBuf(uri, {}, signal);
    return await crypto.subtle.importKey('raw', raw, { name: 'AES-CBC' }, false, ['decrypt']);
  })();
  keyCache.set(uri, promise);
  try {
    return await promise;
  } catch (e) {
    keyCache.delete(uri);
    throw e;
  }
}

async function decryptSegment(buf, segment, keyInfo, signal) {
  if (keyInfo.method === 'SAMPLE-AES') throw new Error('该视频使用 SAMPLE-AES 加密，暂不支持下载');
  if (keyInfo.method !== 'AES-128') throw new Error('不支持的加密方式：' + keyInfo.method);
  if (!keyInfo.uri) throw new Error('缺少解密密钥地址');
  const key = await getKey(keyInfo.uri, signal);
  let iv;
  if (keyInfo.iv) {
    iv = hexToBytes(keyInfo.iv);
  } else {
    iv = new Uint8Array(16);
    new DataView(iv.buffer).setBigUint64(8, BigInt(segment.seq || 0));
  }
  try {
    return await crypto.subtle.decrypt({ name: 'AES-CBC', iv }, key, buf);
  } catch (e) {
    throw new Error('分片解密失败：' + ((e && e.message) || e));
  }
}

/* ============================== 保存与命名 ============================== */

function sanitizeName(s, fallback) {
  if (util && typeof util.sanitizeName === 'function') {
    return util.sanitizeName(s, fallback);
  }
  let n = String(s || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!n) n = fallback || 'video';
  if (n.length > 80) n = n.slice(0, 80);
  return n.replace(/[. ]+$/, '') || fallback || 'video';
}

function buildFileName(title, height, ext, suffix) {
  const base = sanitizeName(title);
  const parts = [base];
  const h = Number(height) || 0;
  const hasHeight = h && new RegExp('(?:^|[\\s_.-])' + h + 'p$', 'i').test(base);
  if (h && !hasHeight) parts.push(h + 'p');
  if (suffix) parts.push(suffix);
  return parts.join('_') + ext;
}

function revokeBlobUrl(blobUrl) {
  if (!blobUrl) return;
  const timer = blobRevokeTimers.get(blobUrl);
  if (timer) {
    clearTimeout(timer);
    blobRevokeTimers.delete(blobUrl);
  }
  try {
    URL.revokeObjectURL(blobUrl);
  } catch (_) {}
}

async function saveBlob(blob, filename) {
  const blobUrl = URL.createObjectURL(blob);
  let saved = false;
  try {
    const res = await chrome.runtime.sendMessage({ target: 'background', type: 'save-blob', blobUrl, filename });
    if (res && res.ok) saved = true;
  } catch (_) {}

  if (!saved) {
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = filename.split('/').pop();
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
  const timer = setTimeout(() => revokeBlobUrl(blobUrl), saved ? 120000 : 300000);
  blobRevokeTimers.set(blobUrl, timer);
  return filename;
}

/* ============================== 进度与任务 ============================== */

function makeProgress(jobId) {
  let last = 0;
  return (patch) => {
    const now = Date.now();
    if (!patch.force && now - last < 400) return;
    last = now;
    const payload = Object.assign({ target: 'background', type: 'job-progress', jobId }, patch);
    delete payload.force;
    try {
      chrome.runtime.sendMessage(payload).catch(() => {});
    } catch (_) {}
  };
}

function reportDone(payload) {
  try {
    chrome.runtime.sendMessage(Object.assign({ target: 'background', type: 'job-done' }, payload)).catch(() => {});
  } catch (_) {}
}

function reportError(jobId, message, canceled) {
  try {
    chrome.runtime
      .sendMessage({ target: 'background', type: 'job-error', jobId, error: message, canceled: !!canceled })
      .catch(() => {});
  } catch (_) {}
}

async function ensureReferer(urls, pageUrl) {
  if (!pageUrl) return;
  const hosts = [];
  for (const u of urls) {
    try {
      hosts.push(new URL(u).hostname);
    } catch (_) {}
  }
  if (!hosts.length) return;
  try {
    await chrome.runtime.sendMessage({ target: 'background', type: 'add-referer-hosts', hosts, pageUrl });
  } catch (_) {}
}

/** 并发下载一组分片，返回 Blob 数组（保持原顺序） */
async function downloadSegments(segments, signal, onProgress, decrypt) {
  const parts = new Array(segments.length);
  const queue = segments.map((_, i) => i);
  let done = 0;
  let bytes = 0;

  const worker = async () => {
    while (queue.length) {
      if (signal.aborted) throw new DOMException('已取消', 'AbortError');
      const index = queue.shift();
      const seg = segments[index];
      let buf = await fetchBuf(
        seg.url,
        seg.range ? { Range: 'bytes=' + seg.range.offset + '-' + (seg.range.offset + seg.range.length - 1) } : {},
        signal
      );
      if (decrypt && seg.key) buf = await decrypt(buf, seg, seg.key, signal);
      parts[index] = new Blob([buf]);
      done += 1;
      bytes += buf.byteLength;
      onProgress(done, bytes, segments.length);
    }
  };

  const workers = [];
  for (let i = 0; i < Math.min(CONCURRENCY, segments.length); i++) workers.push(worker());
  await Promise.all(workers);
  return { parts, bytes };
}

/* ============================== HLS 任务 ============================== */

async function runHlsJob(msg) {
  const { jobId, url, pageUrl, title } = msg;
  const ctrl = new AbortController();
  active.set(jobId, ctrl);
  const progress = makeProgress(jobId);

  try {
    progress({ phase: '读取播放列表', force: true });

    let playlistUrl = url;
    let text = await fetchText(playlistUrl, ctrl.signal);
    const master = parseMasterPlaylist(text, playlistUrl);
    let chosen = null;

    if (master.variants.length) {
      chosen = pickVariant(master.variants, msg.height);
      if (!chosen) throw new Error('没有可用的清晰度');
      playlistUrl = chosen.url;
      progress({ phase: '选择 ' + (chosen.height ? chosen.height + 'p' : '自适应') + '，读取分片列表', force: true });
      text = await fetchText(playlistUrl, ctrl.signal);
    }

    const media = parseMediaPlaylist(text, playlistUrl);
    if (!media.segments.length) throw new Error('播放列表里没有视频分片');
    if (!media.endList) progress({ phase: '直播 / 未结束的播放列表，下载当前已列出的 ' + media.segments.length + ' 个分片', force: true });

    const refererUrls = [playlistUrl];
    if (media.map) refererUrls.push(media.map.uri);
    for (const seg of media.segments.slice(0, 10)) {
      refererUrls.push(seg.url);
      if (seg.key && seg.key.uri) refererUrls.push(seg.key.uri);
    }
    await ensureReferer(refererUrls, pageUrl);

    const initParts = [];
    if (media.map) {
      const initBuf = await fetchBuf(
        media.map.uri,
        media.map.range ? { Range: 'bytes=' + media.map.range.offset + '-' + (media.map.range.offset + media.map.range.length - 1) } : {},
        ctrl.signal
      );
      initParts.push(new Blob([initBuf]));
    }

    progress({ phase: '下载分片', done: 0, total: media.segments.length, force: true });
    const { parts, bytes } = await downloadSegments(media.segments, ctrl.signal, (done, loaded, total) => {
      progress({ done, bytes: loaded, total, phase: '下载分片' });
    }, decryptSegment);

    const ext = media.isFmp4 ? '.mp4' : '.ts';
    const mime = media.isFmp4 ? 'video/mp4' : 'video/mp2t';
    const blob = new Blob([...initParts, ...parts], { type: mime });
    const filename = buildFileName(title, chosen && chosen.height, ext);

    progress({ phase: '保存文件（' + formatBytes(blob.size) + '）', force: true, done: media.segments.length, total: media.segments.length, bytes });
    await saveBlob(blob, filename);

    reportDone({ jobId, bytes: blob.size, filename });
  } catch (e) {
    if ((e && e.name === 'AbortError') || ctrl.signal.aborted) reportError(jobId, '已取消', true);
    else reportError(jobId, String((e && e.message) || e));
  } finally {
    active.delete(jobId);
  }
}

/* ============================== DASH 任务 ============================== */

async function runDashJob(msg) {
  const { jobId, url, pageUrl, title } = msg;
  const kind = msg.kind === 'audio' ? 'audio' : 'video';
  const ctrl = new AbortController();
  active.set(jobId, ctrl);
  const progress = makeProgress(jobId);

  try {
    progress({ phase: '读取 MPD', force: true });
    const xml = await fetchText(url, ctrl.signal);
    const mpd = parseMpd(xml, url);
    if (mpd.drm) throw new Error('该视频受 DRM 版权保护，扩展无法下载');

    const list = kind === 'audio' ? mpd.audio : mpd.video;
    if (!list.length) throw new Error(kind === 'audio' ? '没有找到音频轨道' : '没有找到视频轨道');
    const rep = list[Math.min(Math.max(0, msg.repIndex || 0), list.length - 1)];

    const refererUrls = [url, rep.baseUrl];
    if (rep.init) refererUrls.push(rep.init);
    for (const seg of rep.segments.slice(0, 10)) refererUrls.push(seg.url);
    await ensureReferer(refererUrls, pageUrl);

    const mime = rep.mimeType || (kind === 'audio' ? 'audio/mp4' : 'video/mp4');
    const ext = mime.indexOf('webm') >= 0 ? '.webm' : kind === 'audio' ? '.m4a' : '.mp4';
    const filename = buildFileName(title, kind === 'video' ? rep.height : 0, ext, kind === 'audio' ? 'audio' : '');

    let blob;
    if (rep.singleFile || !rep.segments.length) {
      progress({ phase: '下载整段文件', force: true });
      const buf = await fetchBuf(rep.baseUrl, {}, ctrl.signal);
      blob = new Blob([buf], { type: mime });
    } else {
      const initParts = [];
      if (rep.init) {
        const initBuf = await fetchBuf(rep.init, {}, ctrl.signal);
        initParts.push(new Blob([initBuf]));
      }
      progress({ phase: '下载分片', done: 0, total: rep.segments.length, force: true });
      const { parts, bytes } = await downloadSegments(rep.segments, ctrl.signal, (done, loaded, total) => {
        progress({ done, bytes: loaded, total, phase: '下载分片' });
      });
      blob = new Blob([...initParts, ...parts], { type: mime });
      progress({ phase: '保存文件（' + formatBytes(blob.size) + '）', force: true, bytes, done: rep.segments.length, total: rep.segments.length });
    }

    await saveBlob(blob, filename);
    reportDone({ jobId, bytes: blob.size, filename });
  } catch (e) {
    if ((e && e.name === 'AbortError') || ctrl.signal.aborted) reportError(jobId, '已取消', true);
    else reportError(jobId, String((e && e.message) || e));
  } finally {
    active.delete(jobId);
  }
}

/* ============================== 音视频合并任务 ============================== */

/**
 * 下载一个整文件并返回 Blob。分块读入、每块立刻转成 Blob 存放，
 * 这样 250MB 的视频也不会在 JS 堆里留一大堆 Uint8Array。
 */
async function fetchBlobTracked(url, signal, onBytes) {
  const res = await fetch(url, { credentials: 'include', signal });
  if (!res.ok) throw new Error('下载失败：HTTP ' + res.status);
  const info = util
    ? util.sizeFromResponse(res.status, (n) => res.headers.get(n) || '')
    : { size: Number(res.headers.get('content-length') || 0) || 0 };
  const total = info.size || Number(res.headers.get('content-length') || 0) || 0;
  if (!res.body) {
    const buf = await res.arrayBuffer();
    onBytes(buf.byteLength, total || buf.byteLength);
    return new Blob([buf], { type: 'video/mp4' });
  }
  const reader = res.body.getReader();
  const chunks = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(new Blob([value]));
    loaded += value.byteLength;
    onBytes(loaded, total);
  }
  return new Blob(chunks, { type: 'video/mp4' });
}

async function fetchBlobWithFallback(urls, pageUrl, signal, onBytes) {
  const candidates = [...new Set((urls || []).filter(Boolean))];
  if (!candidates.length) throw new Error('没有可用的下载地址');
  await ensureReferer(candidates, pageUrl);

  let lastError = null;
  for (let i = 0; i < candidates.length; i++) {
    const targetUrl = candidates[i];
    for (let attempt = 0; attempt < 2; attempt++) {
      if (signal.aborted) throw new DOMException('已取消', 'AbortError');
      try {
        return await fetchBlobTracked(targetUrl, signal, onBytes);
      } catch (e) {
        if (e && e.name === 'AbortError') throw e;
        lastError = e;
        await sleep(350 * (attempt + 1));
      }
    }
  }
  throw lastError || new Error('下载失败');
}

/**
 * 抖音等站点的画面和声音是两个分片 MP4：分别下载后交给 SniffMux 在分片级别合并。
 */
async function runMergeJob(msg) {
  const { jobId, videoUrl, audioUrl, videoBackupUrls, audioBackupUrls, pageUrl, title } = msg;
  const ctrl = new AbortController();
  active.set(jobId, ctrl);
  const progress = makeProgress(jobId);

  try {
    const vCandidates = [videoUrl, ...(Array.isArray(videoBackupUrls) ? videoBackupUrls : [])].filter(Boolean);
    const aCandidates = [audioUrl, ...(Array.isArray(audioBackupUrls) ? audioBackupUrls : [])].filter(Boolean);

    let expected = 0;
    let base = 0;

    progress({ phase: '下载画面', force: true, bytes: 0, total: 0 });
    const videoBlob = await fetchBlobWithFallback(vCandidates, pageUrl, ctrl.signal, (loaded, total) => {
      if (total) expected = total;
      progress({ phase: '下载画面', bytes: base + loaded, total: expected });
    });
    base = videoBlob.size;
    if (ctrl.signal.aborted) throw new DOMException('已取消', 'AbortError');

    const videoTotal = expected;
    progress({ phase: '下载声音', force: true, bytes: base, total: expected });
    const audioBlob = await fetchBlobWithFallback(aCandidates, pageUrl, ctrl.signal, (loaded, total) => {
      if (total) expected = videoTotal + total;
      progress({ phase: '下载声音', bytes: base + loaded, total: expected });
    });

    const totalBytes = videoBlob.size + audioBlob.size;
    progress({ phase: '合并音视频', force: true, bytes: totalBytes, total: totalBytes });

    const merged = await SniffMux.muxFragmentedMp4(videoBlob, audioBlob, {
      onProgress: (p) => {
        if (p.phase === '合并音视频' && p.total) {
          progress({ phase: '合并音视频 ' + p.done + '/' + p.total, bytes: totalBytes, total: totalBytes });
        } else if (p.phase) {
          progress({ phase: p.phase, force: true });
        }
      }
    });

    const filename = buildFileName(title, 0, '.mp4');
    progress({ phase: '保存文件（' + formatBytes(merged.size) + '）', force: true, bytes: merged.size, total: merged.size });
    await saveBlob(merged, filename);
    reportDone({ jobId, bytes: merged.size, filename });
  } catch (e) {
    if ((e && e.name === 'AbortError') || ctrl.signal.aborted) reportError(jobId, '已取消', true);
    else reportError(jobId, String((e && e.message) || e));
  } finally {
    active.delete(jobId);
  }
}

/* ============================== 解析入口 ============================== */

async function handleResolve(msg) {
  const url = msg.url;
  const text = await fetchText(url);
  const head = text.slice(0, 500);
  const isDash = msg.kind === 'dash' || /\.mpd(\?|#|$)/i.test(url) || /<MPD[\s>]/i.test(head);

  if (isDash) {
    const mpd = parseMpd(text, url);
    return {
      ok: true,
      kind: 'dash',
      drm: mpd.drm,
      duration: mpd.duration,
      video: mpd.video.map((r) => ({ height: r.height, width: r.width, bandwidth: r.bandwidth, codecs: r.codecs, mimeType: r.mimeType, segments: r.segments.length })),
      audio: mpd.audio.map((r) => ({ bandwidth: r.bandwidth, codecs: r.codecs, mimeType: r.mimeType, segments: r.segments.length }))
    };
  }

  const master = parseMasterPlaylist(text, url);
  if (master.variants.length) {
    const hasSeparateAudio =
      master.media.some((m) => m.type === 'AUDIO' && m.uri) &&
      master.variants.some((v) => v.audioGroup);
    return {
      ok: true,
      kind: 'hls',
      master: true,
      hasSeparateAudio,
      note: hasSeparateAudio
        ? '该 HLS 流采用音画分离（EXT-X-MEDIA 独立音轨），当前下载仅包含画面；如需有声文件请配合 ffmpeg 合并音轨。'
        : '',
      variants: master.variants.map((v) => ({
        height: v.height,
        width: v.width,
        bandwidth: v.bandwidth,
        codecs: v.codecs,
        frameRate: v.frameRate,
        audioGroup: v.audioGroup,
        url: v.url
      }))
    };
  }

  const media = parseMediaPlaylist(text, url);
  if (!media.segments.length) throw new Error('没有识别到视频分片，可能不是有效的播放列表');
  return {
    ok: true,
    kind: 'hls',
    master: false,
    segments: media.segments.length,
    encrypted: media.hasKey,
    isFmp4: media.isFmp4,
    duration: media.segments.reduce((sum, s) => sum + s.duration, 0)
  };
}

/* ============================== 大小探测 ============================== */

/**
 * 探测真实文件大小：发一个 Range: bytes=0-0 的请求，读 Content-Range 的总字节数。
 * 抖音等站点的视频是分片下发的，嗅探到的 content-length 常常只是第一片（200KB）。
 */
async function probeSize(msg) {
  const url = msg.url;
  if (!/^https?:/i.test(url || '')) return { ok: false, error: '只支持 http/https 链接' };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10000);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Range: 'bytes=0-0' },
      credentials: 'include',
      cache: 'no-store',
      signal: ctrl.signal
    });
    const info = SniffUtil.sizeFromResponse(res.status, (n) => res.headers.get(n) || '');
    try {
      if (res.body) await res.body.cancel();
    } catch (_) {}
    return { ok: true, size: info.size, complete: info.complete, status: res.status };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  } finally {
    clearTimeout(timer);
    ctrl.abort();
  }
}

/* ============================== 消息监听 ============================== */

if (typeof document !== 'undefined' && typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || msg.target !== 'offscreen') return;

    if (msg.type === 'resolve') {
      handleResolve(msg)
        .then((res) => sendResponse(res))
        .catch((e) => sendResponse({ ok: false, error: String((e && e.message) || e) }));
      return true;
    }

    if (msg.type === 'start-hls') {
      runHlsJob(msg);
      sendResponse({ ok: true });
      return;
    }

    if (msg.type === 'start-dash') {
      runDashJob(msg);
      sendResponse({ ok: true });
      return;
    }

    if (msg.type === 'start-merge') {
      runMergeJob(msg);
      sendResponse({ ok: true });
      return;
    }

    if (msg.type === 'probe-size') {
      probeSize(msg)
        .then((res) => sendResponse(res))
        .catch((e) => sendResponse({ ok: false, error: String((e && e.message) || e) }));
      return true;
    }

    if (msg.type === 'cancel') {
      const ctrl = active.get(msg.jobId);
      if (ctrl) ctrl.abort();
      sendResponse({ ok: true });
      return;
    }

    if (msg.type === 'revoke-blob') {
      revokeBlobUrl(msg.blobUrl);
      sendResponse({ ok: true });
      return;
    }

    sendResponse({ ok: false, error: '未知消息：' + msg.type });
  });
}

if (typeof module === 'object' && module.exports) {
  module.exports = {
    parseAttrs,
    parseByteRange,
    parseIsoDuration,
    hexToBytes,
    parseMasterPlaylist,
    pickVariant,
    parseMediaPlaylist,
    fillTemplate,
    parseMpd,
    buildFileName,
    decryptSegment,
    handleResolve
  };
}
