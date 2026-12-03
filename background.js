/* 大肥鱼 · 视频解析下载器 —— 后台 Service Worker
 * 职责：解析粘贴进来的链接（抖音 / B站 / 直链）、调度下载任务、Referer 规则、落盘
 */
'use strict';

importScripts('common.js', 'linkparse.js');

const JOBS_KEY = 'jobs';
const DOWNLOAD_JOBS_KEY = 'downloadJobs';
const BLOB_DOWNLOADS_KEY = 'blobDownloads';
const DOUYIN_HOOK_ID = 'dfy-douyin-hook';

/** @type {Map<string, any>} jobId -> 任务 */
const jobs = new Map();
/** @type {Map<number, string>} downloadId -> jobId */
const downloadJobs = new Map();
/** @type {Map<number, string>} downloadId -> blobUrl */
const blobDownloads = new Map();
/** @type {Map<string, number>} host|referer -> ruleId */
const refererRules = new Map();

let persistTimer = null;
let ruleSeq = 0;
let creatingOffscreen = null;
let hookReady = null;

/* ============================== 工具 ============================== */

function newJobId() {
  return 'j' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sanitizeName(s, fallback) {
  return SniffUtil.sanitizeName(s, fallback);
}

function isHttpUrl(u) {
  return typeof u === 'string' && /^https?:\/\//i.test(u);
}

function guessExt(url, kind) {
  try {
    const p = new URL(url).pathname.toLowerCase();
    const m = p.match(/\.(mp4|webm|mov|flv|mkv|ts|m4a|mp3|aac)$/);
    if (m) return '.' + m[1];
  } catch (_) {}
  return kind === 'audio' ? '.m4a' : '.mp4';
}

function titleFromUrl(url) {
  try {
    const u = new URL(url);
    const last = u.pathname.split('/').filter(Boolean).pop() || '';
    return decodeURIComponent(last).replace(/\.[a-z0-9]{1,5}$/i, '') || u.hostname;
  } catch (_) {
    return '视频';
  }
}

async function sendToRuntime(msg) {
  try {
    return await chrome.runtime.sendMessage(msg);
  } catch (_) {
    return null;
  }
}

/* ============================== 任务持久化 ============================== */

function schedulePersist() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(persist, 350);
}

async function persist() {
  try {
    await chrome.storage.session.set({
      [JOBS_KEY]: [...jobs.values()].slice(-40),
      [DOWNLOAD_JOBS_KEY]: [...downloadJobs.entries()].slice(-40),
      [BLOB_DOWNLOADS_KEY]: [...blobDownloads.entries()].slice(-20)
    });
  } catch (e) {
    console.warn('[persist]', e);
  }
}

async function syncDirectJob(job) {
  if (!job.downloadId) {
    job.status = 'error';
    job.error = '下载任务未建立';
    job.phase = '失败';
    return;
  }
  try {
    const items = await chrome.downloads.search({ id: job.downloadId });
    const item = items && items[0];
    if (!item) {
      job.status = 'error';
      job.error = '下载记录已不存在';
      job.phase = '已中断';
      return;
    }
    if (item.bytesReceived != null) job.bytes = item.bytesReceived;
    if (item.totalBytes > 0) job.total = item.totalBytes;
    if (item.state === 'complete') {
      job.status = 'done';
      job.phase = '已完成';
      job.done = job.total || job.bytes;
      job.bytes = job.total || job.bytes;
    } else if (item.state === 'interrupted') {
      job.status = 'error';
      job.phase = '失败';
      job.error = '下载中断：' + (item.error || '未知原因');
    } else {
      job.status = item.paused ? 'paused' : 'running';
      job.phase = item.paused ? '已暂停' : '下载中';
    }
  } catch (_) {}
}

async function restore() {
  try {
    const all = await chrome.storage.session.get(null);
    if (Array.isArray(all[JOBS_KEY])) {
      for (const j of all[JOBS_KEY]) jobs.set(j.id, j);
    }
    if (Array.isArray(all[DOWNLOAD_JOBS_KEY])) {
      for (const pair of all[DOWNLOAD_JOBS_KEY]) {
        if (Array.isArray(pair) && pair.length === 2) downloadJobs.set(pair[0], pair[1]);
      }
    }
    if (Array.isArray(all[BLOB_DOWNLOADS_KEY])) {
      for (const pair of all[BLOB_DOWNLOADS_KEY]) {
        if (Array.isArray(pair) && pair.length === 2) blobDownloads.set(pair[0], pair[1]);
      }
    }

    let hasOffscreen = false;
    try {
      hasOffscreen = (await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })).length > 0;
    } catch (_) {}

    let hasActiveJob = false;
    for (const job of jobs.values()) {
      if (job.status === 'running' || job.status === 'pending' || job.status === 'paused') {
        if (job.type === 'direct') {
          await syncDirectJob(job);
        } else if (!hasOffscreen && (job.status === 'running' || job.status === 'pending')) {
          job.status = 'error';
          job.error = '后台已重启，任务中断，请重新下载';
          job.phase = '已中断';
        }
      }
      if (job.status === 'running' || job.status === 'pending' || job.status === 'paused') {
        hasActiveJob = true;
      }
    }

    if (!hasActiveJob) {
      try {
        const rules = await chrome.declarativeNetRequest.getSessionRules();
        if (rules.length) {
          await chrome.declarativeNetRequest.updateSessionRules({
            removeRuleIds: rules.map((r) => r.id)
          });
          refererRules.clear();
        }
      } catch (_) {}
    }

    schedulePersist();
  } catch (e) {
    console.warn('[restore]', e);
  }
}
const ready = restore();

function setJob(job) {
  jobs.set(job.id, job);
  schedulePersist();
  sendToRuntime({ type: 'jobs-updated' });
}

function getJob(jobId) {
  return jobs.get(jobId);
}

function failJob(jobId, message) {
  const job = jobs.get(jobId);
  if (!job) return;
  job.status = 'error';
  job.error = message;
  job.phase = '失败';
  setJob(job);
}

/* ============================== Referer 规则 ============================== */

function expandPlatformHosts(hosts, pageUrl) {
  const list = [...hosts];
  if (/bilibili\.com/i.test(pageUrl)) {
    list.push('bilivideo.com', 'bilivideo.cn');
  } else if (/douyin\.com|iesdouyin\.com/i.test(pageUrl)) {
    list.push('douyinvod.com');
  }
  return [...new Set(list.filter(Boolean))];
}

async function syncSessionRefererRules() {
  try {
    const rules = await chrome.declarativeNetRequest.getSessionRules();
    ruleSeq = rules.reduce((m, r) => Math.max(m, r.id), 100) + 1;
    for (const r of rules) {
      const dom = r.condition && r.condition.requestDomains && r.condition.requestDomains[0];
      const hdr = r.action && r.action.requestHeaders && r.action.requestHeaders[0];
      if (dom && hdr && hdr.value) {
        refererRules.set(dom + '|' + hdr.value, r.id);
      }
    }
  } catch (_) {
    if (!ruleSeq) ruleSeq = 1001;
  }
}

async function addRefererHosts(hosts, pageUrl) {
  if (!Array.isArray(hosts) || !hosts.length) return [];
  if (!pageUrl || !/^https?:/i.test(pageUrl)) return [];
  const referer = pageUrl.split('#')[0];

  if (!ruleSeq) {
    await syncSessionRefererRules();
  }

  const expanded = expandPlatformHosts(hosts, pageUrl);
  const bgTabId = typeof chrome.declarativeNetRequest.TAB_ID_NONE === 'number'
    ? chrome.declarativeNetRequest.TAB_ID_NONE
    : -1;

  const addRules = [];
  for (const host of expanded.slice(0, 12)) {
    const key = host + '|' + referer;
    if (refererRules.has(key)) continue;
    const id = ruleSeq++;
    refererRules.set(key, id);
    addRules.push({
      id,
      priority: 1,
      action: {
        type: 'modifyHeaders',
        requestHeaders: [{ header: 'Referer', operation: 'set', value: referer }]
      },
      condition: {
        requestDomains: [host],
        tabIds: [bgTabId],
        resourceTypes: ['xmlhttprequest', 'media', 'other', 'object']
      }
    });
  }
  if (!addRules.length) return [];

  try {
    await chrome.declarativeNetRequest.updateSessionRules({ addRules });
  } catch (e) {
    console.warn('[dnr] add rules failed', e);
    return [];
  }
  return addRules.map((r) => r.id);
}

async function removeRefererRules(ids) {
  if (!ids || !ids.length) return;
  try {
    await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: ids });
    for (const [key, id] of refererRules) if (ids.includes(id)) refererRules.delete(key);
  } catch (_) {}
}

async function addRefererForUrls(pageUrl, urls) {
  const hosts = [];
  for (const u of urls) {
    try {
      hosts.push(new URL(u).hostname);
    } catch (_) {}
  }
  return addRefererHosts(hosts, pageUrl);
}

/* ============================== 离屏文档 ============================== */

async function ensureOffscreen() {
  try {
    const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
    if (contexts.length) return;
  } catch (_) {}

  if (!creatingOffscreen) {
    creatingOffscreen = chrome.offscreen
      .createDocument({
        url: 'offscreen.html',
        reasons: ['BLOBS', 'WORKERS'],
        justification: '在后台下载并合并视频分片，不需要打开任何页面。'
      })
      .catch((e) => {
        const msg = String((e && e.message) || e);
        if (!msg.includes('single offscreen')) throw e;
      })
      .finally(() => {
        creatingOffscreen = null;
      });
  }
  await creatingOffscreen;
}

async function callOffscreen(msg, timeoutMs) {
  await ensureOffscreen();
  const wait = timeoutMs || 60000;
  const response = await Promise.race([
    chrome.runtime.sendMessage(Object.assign({ target: 'offscreen' }, msg)),
    new Promise((_, reject) => setTimeout(() => reject(new Error('解析超时，请重试')), wait))
  ]);
  if (!response) throw new Error('后台没有响应');
  return response;
}

/* ============================== B 站解析 ============================== */

async function fetchBiliJson(url) {
  await addRefererHosts(['api.bilibili.com'], 'https://www.bilibili.com/');
  const res = await fetch(url, {
    credentials: 'include'
  });
  if (!res.ok) throw new Error('B站接口请求失败：HTTP ' + res.status);
  return await res.json();
}

async function resolveBilibili(info) {
  const viewUrl = info.bvid
    ? 'https://api.bilibili.com/x/web-interface/view?bvid=' + encodeURIComponent(info.bvid)
    : 'https://api.bilibili.com/x/web-interface/view?aid=' + Number(info.aid);
  const view = await fetchBiliJson(viewUrl);
  const meta = LinkParse.biliParseView(view, info.page);

  const playUrl =
    'https://api.bilibili.com/x/player/playurl?bvid=' + encodeURIComponent(meta.bvid) +
    '&cid=' + meta.cid + '&qn=120&fnval=4048&fourk=1';
  const play = await fetchBiliJson(playUrl);
  const parsed = LinkParse.biliParsePlayurl(play);
  if (!parsed.variants.length) throw new Error('B站没有返回可下载的画面轨，可能需要登录或该视频受限');

  const best = parsed.variants[0].height || 0;
  const note = best && best <= 480
    ? '未登录 B 站时最高只能拿到 480P；在浏览器里登录 B 站后重新解析，可拿到更高清晰度。'
    : '';

  return {
    ok: true,
    result: {
      kind: 'bilibili',
      source: 'bilibili',
      title: meta.title,
      cover: meta.cover,
      owner: meta.owner,
      duration: meta.duration,
      pageUrl: info.url,
      quality: LinkParse.biliQualityName(parsed.quality),
      variants: parsed.variants,
      audio: parsed.audio,
      note
    }
  };
}

/* ============================== 抖音解析（页面内捕获接口数据） ============================== */

async function ensureDouyinHook() {
  if (!hookReady) {
    hookReady = (async () => {
      const scriptDef = {
        id: DOUYIN_HOOK_ID,
        matches: ['https://www.douyin.com/*', 'https://www.iesdouyin.com/*'],
        js: ['douyin-hook.js'],
        runAt: 'document_start',
        world: 'MAIN',
        allFrames: false,
        persistAcrossSessions: true
      };
      try {
        const list = await chrome.scripting.getRegisteredContentScripts({ ids: [DOUYIN_HOOK_ID] });
        if (list && list.length) {
          await chrome.scripting.updateContentScripts([scriptDef]);
          return;
        }
      } catch (_) {}
      try {
        await chrome.scripting.registerContentScripts([scriptDef]);
      } catch (e) {
        console.warn('[douyin hook]', e);
      }
    })();
  }
  return hookReady;
}

async function readDouyinCapture(tabId) {
  try {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      func: () => ({
        cap: window.__DFY_CAP__ || null,
        isCaptcha: /验证码|安全验证/.test(document.title || '')
      })
    });
    return res && res.result ? res.result : null;
  } catch (_) {
    return null;
  }
}

/**
 * 抖音的播放地址只出现在页面自己发出的 /aweme/v1|v2/web/aweme/detail/ 响应里（带签名，后台直接请求会 403）。
 * 所以这里短暂开一个不抢焦点的后台标签页，用 document_start 注入的 hook 把响应抓下来，拿到数据就关掉。
 */
async function captureDouyin(info) {
  await ensureDouyinHook();
  const segment = info.subKind === 'note' ? 'note/' : 'video/';
  const targetUrl =
    'https://www.douyin.com/' +
    segment +
    encodeURIComponent(info.id) +
    '?dfy_capture=1&dfy_id=' +
    encodeURIComponent(info.id);
  const tab = await chrome.tabs.create({
    url: targetUrl,
    active: false
  });
  try {
    let captchaHits = 0;
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      await sleep(700);
      const res = await readDouyinCapture(tab.id);
      if (res && res.cap && res.cap.data) return res.cap;
      if (res && res.isCaptcha) {
        captchaHits += 1;
        if (captchaHits >= 4) {
          throw new Error('抖音触发了安全验证，请先在浏览器打开任意抖音视频完成验证后再试');
        }
      } else {
        captchaHits = 0;
      }
    }
    throw new Error('解析超时：没能从抖音页面读到视频信息（可能这条视频需要登录或已删除）');
  } finally {
    try {
      await chrome.tabs.remove(tab.id);
    } catch (_) {}
  }
}

async function resolveDouyin(info) {
  const cap = await captureDouyin(info);
  const data = LinkParse.douyinParseDetail(cap.data);
  if (data.isImagePost && !data.variants.length) {
    throw new Error('这是一条抖音图文笔记，暂不支持作为视频下载');
  }
  data.variants = data.variants.filter((v) => isHttpUrl(v.url));
  if (data.audio && !isHttpUrl(data.audio.url)) data.audio = null;
  if (!data.variants.length) throw new Error('这条抖音视频没有找到可下载的画面');
  const pagePrefix = info.subKind === 'note' ? 'https://www.douyin.com/note/' : 'https://www.douyin.com/video/';
  return {
    ok: true,
    result: Object.assign({}, data, {
      kind: 'douyin',
      source: 'douyin',
      pageUrl: pagePrefix + info.id,
      note: data.audio ? '' : '这条视频的 MP4 自带声音，直接下载即可。'
    })
  };
}

/* ============================== 解析入口 ============================== */

async function expandShortUrl(url) {
  try {
    // 必须使用 credentials: 'omit'，避免后台裸请求把 __ac_nonce 写入浏览器 Cookie
    // 导致后续打开抖音标签页因缺少 __ac_signature 触发验证码中间页。
    const res = await fetch(url, { redirect: 'follow', credentials: 'omit', cache: 'no-store' });
    const finalUrl = res.url || url;
    if (res.body) {
      try {
        await res.body.cancel();
      } catch (_) {}
    }
    return finalUrl;
  } catch (_) {
    return url;
  }
}

async function resolveLink(msg) {
  let info = LinkParse.detectLink(msg.url);
  if (info.kind === 'douyin-short' || info.kind === 'bilibili-short') {
    const finalUrl = await expandShortUrl(info.url);
    info = LinkParse.detectLink(finalUrl);
  }

  switch (info.kind) {
    case 'douyin':
      return await resolveDouyin(info);
    case 'bilibili':
      return await resolveBilibili(info);
    case 'direct': {
      // 直链不需要解析播放列表，直接给一个单档位；大小在下载前用 Range 探测
      const probe = await callOffscreen({ type: 'probe-size', url: info.url }, 15000).catch(() => null);
      const size = probe && probe.ok ? probe.size || 0 : 0;
      return {
        ok: true,
        result: {
          kind: 'direct',
          source: 'direct',
          title: titleFromUrl(info.url),
          pageUrl: info.url,
          url: info.url,
          variants: [{ height: 0, url: info.url, size, merge: false }],
          audio: null,
          note: ''
        }
      };
    }
    case 'hls':
    case 'dash': {
      const res = await resolveMedia({ url: info.url, pageUrl: info.url, kind: info.kind });
      return {
        ok: true,
        result: Object.assign(
          { kind: info.kind, source: 'direct', title: titleFromUrl(info.url), pageUrl: info.url, url: info.url },
          res
        )
      };
    }
    default:
      throw new Error('这个链接还识别不了：支持抖音、B站，以及 m3u8 / mpd / mp4 等直链');
  }
}

async function resolveMedia({ url, pageUrl, kind }) {
  if (!/^https?:/i.test(url)) throw new Error('只支持 http/https 链接');
  await addRefererForUrls(pageUrl, [url]);
  const res = await callOffscreen({ type: 'resolve', url, pageUrl, kind });
  if (res.error) throw new Error(res.error);
  return res;
}

/* ============================== 下载任务 ============================== */

async function startHls({ url, pageUrl, title, height }) {
  await addRefererForUrls(pageUrl, [url]);
  const jobId = newJobId();
  const baseName = sanitizeName(title);
  const h = Number(height) || 0;
  const hasHeightSuffix = h && new RegExp('(?:^|[\\s_.-])' + h + 'p$', 'i').test(baseName);
  const job = {
    id: jobId,
    type: 'hls',
    title: title || '视频',
    filename: baseName + (h && !hasHeightSuffix ? '_' + h + 'p' : '') + '.ts',
    status: 'running',
    phase: '准备中',
    done: 0,
    total: 0,
    bytes: 0,
    createdAt: Date.now()
  };
  setJob(job);
  callOffscreen({ type: 'start-hls', jobId, url, pageUrl, title, height }, 20000).catch((e) =>
    failJob(jobId, String((e && e.message) || e))
  );
  return { ok: true, jobId };
}

async function startDash({ url, pageUrl, title, kind, repIndex }) {
  await addRefererForUrls(pageUrl, [url]);
  const jobId = newJobId();
  const job = {
    id: jobId,
    type: 'dash',
    title: (title || '视频') + (kind === 'audio' ? ' · 音频' : ''),
    filename: sanitizeName(title) + (kind === 'audio' ? '.m4a' : '.mp4'),
    status: 'running',
    phase: '准备中',
    done: 0,
    total: 0,
    bytes: 0,
    createdAt: Date.now()
  };
  setJob(job);
  callOffscreen({ type: 'start-dash', jobId, url, pageUrl, title, kind: kind || 'video', repIndex: repIndex || 0 }, 20000).catch(
    (e) => failJob(jobId, String((e && e.message) || e))
  );
  return { ok: true, jobId };
}

/**
 * 画面和声音是两条独立轨道时（抖音 / B 站的 DASH），分别下载后在扩展里合并成一个 mp4。
 * 合并由离屏文档完成：mux.js 在分片级别拼 moov / 交错 moof+mdat。
 */
async function startMerge({ videoUrl, audioUrl, videoBackupUrls, audioBackupUrls, pageUrl, title }) {
  if (!isHttpUrl(videoUrl) || !isHttpUrl(audioUrl)) throw new Error('链接不合法');
  const vBackups = Array.isArray(videoBackupUrls) ? videoBackupUrls.filter(isHttpUrl) : [];
  const aBackups = Array.isArray(audioBackupUrls) ? audioBackupUrls.filter(isHttpUrl) : [];
  await addRefererForUrls(pageUrl, [videoUrl, audioUrl, ...vBackups, ...aBackups]);
  const jobId = newJobId();
  const job = {
    id: jobId,
    type: 'merge',
    title: (title || '视频') + ' · 含声音',
    filename: sanitizeName(title) + '.mp4',
    status: 'running',
    phase: '准备中',
    done: 0,
    total: 0,
    bytes: 0,
    createdAt: Date.now()
  };
  setJob(job);
  callOffscreen(
    {
      type: 'start-merge',
      jobId,
      videoUrl,
      audioUrl,
      videoBackupUrls: vBackups,
      audioBackupUrls: aBackups,
      pageUrl,
      title
    },
    20000
  ).catch((e) => failJob(jobId, String((e && e.message) || e)));
  return { ok: true, jobId };
}

async function startDirect({ url, pageUrl, title, size }) {
  if (!/^https?:/i.test(url)) throw new Error('只支持 http/https 链接');
  await addRefererForUrls(pageUrl, [url]);

  // 直链的大小通常要靠一次 Range 探测才会准确（分片服务器只回第一片的大小）
  let realSize = size || 0;
  try {
    const probe = await callOffscreen({ type: 'probe-size', url, pageUrl }, 12000);
    if (probe && probe.ok && probe.size) realSize = probe.size;
  } catch (_) {}

  const jobId = newJobId();
  const filename = sanitizeName(title) + guessExt(url, 'video');
  const job = {
    id: jobId,
    type: 'direct',
    url,
    title: title || '视频',
    filename,
    status: 'running',
    phase: '下载中',
    done: 0,
    total: realSize,
    bytes: 0,
    createdAt: Date.now()
  };
  setJob(job);
  try {
    const downloadId = await chrome.downloads.download({ url, filename, saveAs: false });
    job.downloadId = downloadId;
    downloadJobs.set(downloadId, jobId);
    setJob(job);
    return { ok: true, jobId, size: realSize };
  } catch (e) {
    const message = String((e && e.message) || e);
    failJob(jobId, message);
    return { ok: false, error: message };
  }
}

async function cancelJob(jobId) {
  const job = jobs.get(jobId);
  if (!job) return { ok: false, error: '任务不存在' };
  if (job.type === 'direct' && job.downloadId) {
    try {
      await chrome.downloads.cancel(job.downloadId);
    } catch (_) {}
    try {
      await chrome.downloads.erase({ id: job.downloadId });
    } catch (_) {}
  } else {
    try {
      await callOffscreen({ type: 'cancel', jobId }, 8000);
    } catch (_) {}
  }
  job.status = 'canceled';
  job.phase = '已取消';
  setJob(job);
  return { ok: true };
}

chrome.downloads.onChanged.addListener((delta) => {
  (async () => {
    await ready;

    if (delta.state && (delta.state.current === 'complete' || delta.state.current === 'interrupted')) {
      const blobUrl = blobDownloads.get(delta.id);
      if (blobUrl) {
        blobDownloads.delete(delta.id);
        schedulePersist();
        sendToRuntime({ target: 'offscreen', type: 'revoke-blob', blobUrl });
      }
    }

    const jobId = downloadJobs.get(delta.id);
    if (!jobId) return;
    const job = jobs.get(jobId);
    if (!job) return;

    if (delta.bytesReceived && delta.bytesReceived.current != null) job.bytes = delta.bytesReceived.current;
    if (delta.totalBytes && delta.totalBytes.current) job.total = delta.totalBytes.current;

    if (delta.state && delta.state.current === 'complete') {
      job.status = 'done';
      job.phase = '已完成';
      job.done = job.total || job.bytes;
      job.bytes = job.total || job.bytes;
      downloadJobs.delete(delta.id);
    } else if (delta.state && delta.state.current === 'interrupted') {
      job.status = 'error';
      job.phase = '失败';
      job.error = '下载中断：' + ((delta.error && delta.error.current) || '未知原因');
      downloadJobs.delete(delta.id);
    } else if (delta.paused) {
      job.status = delta.paused.current ? 'paused' : 'running';
      job.phase = delta.paused.current ? '已暂停' : '下载中';
    }
    setJob(job);
  })().catch((e) => console.warn('[downloads.onChanged]', e));
});

/* ============================== 消息 ============================== */

async function handleMessage(msg) {
  await ready;
  try {
    return await dispatchMessage(msg);
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

async function dispatchMessage(msg) {
  switch (msg.type) {
    case 'resolve-link':
      return await resolveLink(msg);
    case 'start-hls':
      return await startHls(msg);
    case 'start-dash':
      return await startDash(msg);
    case 'start-direct':
      return await startDirect(msg);
    case 'start-merge':
      return await startMerge(msg);
    case 'get-jobs': {
      const list = [...jobs.values()].sort((a, b) => b.createdAt - a.createdAt).slice(0, 20);
      return { ok: true, jobs: list };
    }
    case 'clear-jobs': {
      for (const [id, job] of [...jobs]) {
        if (job.status !== 'running' && job.status !== 'pending') jobs.delete(id);
      }
      schedulePersist();
      return { ok: true };
    }
    case 'cancel-job':
      return await cancelJob(msg.jobId);
    case 'save-blob': {
      try {
        const downloadId = await chrome.downloads.download({
          url: msg.blobUrl,
          filename: msg.filename || 'video.mp4',
          saveAs: false
        });
        if (downloadId && msg.blobUrl) {
          blobDownloads.set(downloadId, msg.blobUrl);
          schedulePersist();
        }
        return { ok: true, downloadId };
      } catch (e) {
        return { ok: false, error: String((e && e.message) || e) };
      }
    }
    case 'add-referer-hosts':
      await addRefererHosts(msg.hosts, msg.pageUrl);
      return { ok: true };
    case 'job-progress': {
      const job = getJob(msg.jobId);
      if (!job) return { ok: false };
      if (msg.done != null) job.done = msg.done;
      if (msg.total) job.total = msg.total;
      if (msg.bytes != null) job.bytes = msg.bytes;
      if (msg.phase) job.phase = msg.phase;
      job.status = 'running';
      setJob(job);
      return { ok: true };
    }
    case 'job-done': {
      const job = getJob(msg.jobId);
      if (!job) return { ok: false };
      job.status = 'done';
      job.phase = '已完成';
      if (msg.bytes != null) job.bytes = msg.bytes;
      job.done = job.total || job.done;
      if (msg.filename) job.filename = msg.filename;
      setJob(job);
      return { ok: true };
    }
    case 'job-error': {
      const job = getJob(msg.jobId);
      if (!job) return { ok: false };
      if (msg.canceled) {
        job.status = 'canceled';
        job.phase = '已取消';
      } else {
        job.status = 'error';
        job.phase = '失败';
        job.error = msg.error || '未知错误';
      }
      setJob(job);
      return { ok: true };
    }
    default:
      return { ok: false, error: '未知消息类型：' + msg.type };
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (sender && sender.id && sender.id !== chrome.runtime.id) return;
  if (!msg || typeof msg !== 'object') return;
  if (msg.target === 'offscreen') return; // 交给离屏文档
  handleMessage(msg, sender)
    .then((res) => sendResponse(res))
    .catch((e) => sendResponse({ ok: false, error: String((e && e.message) || e) }));
  return true;
});

chrome.runtime.onInstalled.addListener(() => {
  try {
    chrome.action.setBadgeText({ text: '' });
  } catch (_) {}
});
