/* 大肥鱼 · 视频解析下载器 —— 弹窗逻辑 */
'use strict';

const state = {
  result: null,
  jobs: [],
  pref: 'auto',
  busy: false
};

const $ = (sel) => document.querySelector(sel);

/* ============================== 基础工具 ============================== */

function esc(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtSize(n) {
  n = Number(n) || 0;
  if (!n) return '';
  if (n >= 1024 * 1024 * 1024) return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
  if (n >= 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
  if (n >= 1024) return (n / 1024).toFixed(0) + ' KB';
  return n + ' B';
}

function fmtMbps(bw) {
  const n = Number(bw) || 0;
  return n ? (n / 1000000).toFixed(1) + ' Mbps' : '';
}

function fmtDuration(sec) {
  sec = Math.round(Number(sec) || 0);
  if (!sec) return '';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const pad = (x) => String(x).padStart(2, '0');
  return h ? h + ':' + pad(m) + ':' + pad(s) : m + ':' + pad(s);
}

function codecName(codecs) {
  const c = String(codecs || '').toLowerCase();
  if (!c) return '';
  if (c === 'h264' || c === 'avc') return 'H.264';
  if (c === 'h265' || c === 'hevc' || c === 'bytevc1') return 'HEVC';
  if (c === 'aac' || c === 'mp4a') return 'AAC';
  if (c.indexOf('av01') >= 0) return 'AV1';
  if (c.indexOf('hev1') >= 0 || c.indexOf('hvc1') >= 0) return 'HEVC';
  if (c.indexOf('avc1') >= 0) return 'H.264';
  if (c.indexOf('vp9') >= 0 || c.indexOf('vp09') >= 0) return 'VP9';
  if (c.indexOf('mp4a') >= 0) return 'AAC';
  return c.split('.')[0].toUpperCase();
}

let toastTimer = null;
function toast(msg, bad) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.toggle('bad', !!bad);
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

function setStatus(text, spin) {
  const el = $('#status');
  el.className = 'status';
  el.innerHTML = (spin ? '<span class="spinner"></span>' : '') + '<span>' + esc(text) + '</span>';
}

function statusError(text) {
  const el = $('#status');
  el.className = 'status bad';
  el.textContent = text;
}

function hideStatus() {
  $('#status').className = 'status hidden';
}

function bg(msg) {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(msg, (res) => {
        const err = chrome.runtime.lastError;
        if (err) resolve({ ok: false, error: err.message });
        else resolve(res || { ok: false, error: '后台没有响应' });
      });
    } catch (e) {
      resolve({ ok: false, error: String((e && e.message) || e) });
    }
  });
}

/* ============================== 默认清晰度 ============================== */

function loadPref() {
  const sel = $('#resPref');
  sel.innerHTML = VSPref.PRESETS.map(
    (p) => '<option value="' + esc(p.value) + '">' + esc(p.label) + '</option>'
  ).join('');

  chrome.storage.local.get({ resPref: 'auto' }, (v) => {
    state.pref = VSPref.parsePref(v.resPref);
    sel.value = String(state.pref);
    renderResult();
  });
}

function savePref(raw) {
  state.pref = VSPref.parsePref(raw);
  chrome.storage.local.set({ resPref: state.pref });
  renderResult();
}

function bestIndex() {
  const res = state.result;
  if (!res) return -1;
  const heights = (res.variants || []).map((v) => v.height || 0);
  return VSPref.pickIndex(heights, state.pref);
}

/* ============================== 解析 ============================== */

async function parseLink(raw) {
  const url = String(raw || '').trim();
  if (!url) {
    toast('先粘贴一个链接', true);
    return;
  }
  if (state.busy) return;

  state.busy = true;
  const btn = $('#btnParse');
  btn.disabled = true;
  setStatus('正在解析链接…', true);

  const res = await bg({ type: 'resolve-link', url });

  state.busy = false;
  btn.disabled = false;
  hideStatus();

  if (!res || !res.ok) {
    statusError((res && res.error) || '解析失败，请检查链接');
    state.result = null;
    renderResult();
    return;
  }

  state.result = res.result;
  renderResult();
}

/* ============================== 结果渲染 ============================== */

const SOURCE_LABEL = { douyin: '抖音', bilibili: 'B站', direct: '直链' };
const SOURCE_CLASS = { douyin: '', bilibili: 'bili', direct: 'direct' };

function heightLabel(v) {
  return v.height ? v.height + 'p' : '原文件';
}

function variantButtons(res, v, index, isBest) {
  const parts = [];
  const height = v.height || 0;

  if (res.source === 'douyin' || res.source === 'bilibili') {
    if (v.merge) {
      parts.push(
        '<button class="v-btn primary" data-action="download" data-index="' + index + '">下载（含声音）</button>'
      );
    } else {
      parts.push('<button class="v-btn primary" data-action="download" data-index="' + index + '">下载</button>');
    }
    parts.push('<button class="v-btn" data-action="copy" data-index="' + index + '">复制</button>');
    return parts.join('');
  }

  if (res.kind === 'hls') {
    parts.push(
      '<button class="v-btn ' + (isBest ? 'primary' : '') + '" data-action="download" data-index="' + index + '">下载</button>'
    );
    parts.push('<button class="v-btn" data-action="copy" data-index="' + index + '">复制</button>');
    return parts.join('');
  }

  if (res.kind === 'dash') {
    parts.push('<button class="v-btn primary" data-action="download-dash" data-kind="video" data-index="' + index + '">下载画面</button>');
    return parts.join('');
  }

  parts.push(
    '<button class="v-btn ' + (isBest ? 'primary' : '') + '" data-action="download" data-index="' + index + '">下载</button>'
  );
  parts.push('<button class="v-btn" data-action="copy" data-index="' + index + '">复制</button>');
  return parts.join('');
}

function variantRow(res, v, index, isBest) {
  const meta = [];
  const codec = codecName(v.codecs || v.codec);
  if (codec) meta.push(codec);
  if (v.size) meta.push(fmtSize(v.size));
  // 有明确大小就不再显示码率，省出空间免得撑成两行
  if (v.bandwidth && !v.size) meta.push(fmtMbps(v.bandwidth));
  if (v.frameRate) meta.push(Math.round(v.frameRate) + 'fps');
  if (v.note) meta.push(v.note);

  return (
    '<div class="variant' + (isBest ? ' best' : '') + '">' +
    '<span class="v-height">' + esc(heightLabel(v)) + '</span>' +
    (isBest ? '<span class="v-badge">默认</span>' : '') +
    '<span class="v-meta">' + esc(meta.join(' · ') || '—') + '</span>' +
    variantButtons(res, v, index, isBest) +
    '</div>'
  );
}

function renderResult() {
  const box = $('#result');
  const res = state.result;
  if (!res) {
    box.innerHTML =
      '<div class="result-card">' +
      '<div class="result-title">粘贴链接即可开始</div>' +
      '<div class="result-meta"><span>抖音视频、B站视频、m3u8 / mpd / mp4 直链都能解析</span></div>' +
      '<div class="result-meta"><span>抖音和 B 站会自动把画面与声音合并成一个有声音的 mp4</span></div>' +
      '</div>';
    return;
  }

  const badgeClass = SOURCE_CLASS[res.source] || 'direct';
  const label = SOURCE_LABEL[res.source] || (res.kind || '').toUpperCase();

  const meta = [];
  if (res.owner) meta.push(res.owner);
  if (res.duration) meta.push(fmtDuration(res.duration));
  if (res.quality) meta.push(res.quality);

  if (!res.variants) res.variants = [];
  if (res.kind === 'hls' && !res.variants.length) {
    res.variants = [{ height: 0, url: res.url, bandwidth: 0, codecs: '' }];
  }
  if (res.kind === 'dash' && !res.variants.length) {
    res.variants = (res.video || []).map((r) => ({
      height: r.height,
      width: r.width,
      bandwidth: r.bandwidth,
      codecs: r.codecs,
      segments: r.segments,
      url: res.url,
      dash: true
    }));
  }

  const best = bestIndex();
  const heights = res.variants.map((v) => v.height || 0);
  const bestLabel = state.pref === 'auto'
    ? (heights.filter(Boolean).length ? '最高可用' : '默认档')
    : (state.pref + 'p');

  let html = '<div class="result-card">';
  html += '<div class="result-head">';
  html += '<span class="badge ' + badgeClass + '">' + esc(label) + '</span>';
  html += '<div class="result-title">' + esc(res.title || '视频') + '</div>';
  html += '</div>';

  if (meta.length) html += '<div class="result-meta">' + esc(meta.join(' · ')) + '</div>';
  if (res.note) html += '<div class="result-note">' + esc(res.note) + '</div>';

  if (res.kind !== 'dash' && res.variants.length) {
    const how = res.source === 'douyin' || res.source === 'bilibili' ? '（自动合并声音）' : '';
    html += '<button class="btn primary wide" data-action="download-best">一键下载默认 ' + esc(bestLabel) + how + '</button>';
  }

  html += '<div class="variants">';
  res.variants.forEach((v, i) => {
    html += variantRow(res, v, i, i === best);
  });
  html += '</div>';

  if (res.kind === 'dash' && (res.audio || []).length) {
    html += '<div class="section-title"><span>声音（单独下载后可用 ffmpeg 合并）</span></div>';
    html += res.audio.map((a, i) =>
      '<div class="variant"><span class="v-height">音频</span>' +
      '<span class="v-meta">' + esc([codecName(a.codecs), fmtMbps(a.bandwidth)].filter(Boolean).join(' · ') || '—') + '</span>' +
      '<button class="v-btn" data-action="download-dash" data-kind="audio" data-index="' + i + '">下载</button></div>'
    ).join('');
  }

  if (res.kind === 'dash') {
    html += '<div class="result-note">DASH 的音视频是分开的：分别下载后用 ffmpeg 合并，例如 ' +
      '<code>ffmpeg -i video.mp4 -i audio.m4a -c copy out.mp4</code></div>';
  }

  html += '</div>';
  box.innerHTML = html;
}

/* ============================== 下载 ============================== */

function jobTitle(base, height) {
  const t = String(base || '视频').slice(0, 60);
  return height ? t + ' ' + height + 'p' : t;
}

async function downloadVariant(index) {
  const res = state.result;
  if (!res) return;
  const v = res.variants[index];
  if (!v) return;
  const title = jobTitle(res.title, v.height);

  let out;
  if (res.source === 'douyin' || res.source === 'bilibili') {
    if (v.merge) {
      const audioUrl = v.audioUrl || (res.audio && res.audio.url) || '';
      if (!audioUrl) {
        toast('没有找到这条视频的声音轨，请点「仅画面」', true);
        return;
      }
      out = await bg({
        type: 'start-merge',
        videoUrl: v.url,
        audioUrl,
        videoBackupUrls: v.backupUrls || [],
        audioBackupUrls: v.audioBackupUrls || (res.audio && res.audio.backupUrls) || [],
        pageUrl: res.pageUrl,
        title
      });
      if (out.ok) toast('开始下载：画面 + 声音，完成后自动合并');
    } else {
      out = await bg({ type: 'start-direct', url: v.url, pageUrl: res.pageUrl, title, size: v.size || 0 });
      if (out.ok) toast(out.size ? '开始下载 · 实际大小 ' + fmtSize(out.size) : '开始下载');
    }
  } else if (res.kind === 'hls') {
    out = await bg({ type: 'start-hls', url: v.url || res.url, pageUrl: res.pageUrl, title, height: v.height || 0 });
    if (out.ok) toast('开始下载');
  } else {
    out = await bg({ type: 'start-direct', url: v.url || res.url, pageUrl: res.pageUrl, title, size: v.size || 0 });
    if (out.ok) toast(out.size ? '开始下载 · 实际大小 ' + fmtSize(out.size) : '开始下载');
  }

  if (out && !out.ok) toast(out.error || '下载失败', true);
  refreshJobs();
}

async function downloadBest() {
  const i = bestIndex();
  if (i < 0) return;
  await downloadVariant(i);
}

async function downloadDash(kind, index) {
  const res = state.result;
  if (!res) return;
  const out = await bg({
    type: 'start-dash',
    url: res.url,
    pageUrl: res.pageUrl,
    title: jobTitle(res.title, 0),
    kind,
    repIndex: index || 0
  });
  if (out.ok) toast('开始下载' + (kind === 'audio' ? '声音轨' : '画面轨'));
  else toast(out.error || '下载失败', true);
  refreshJobs();
}

async function copyVariant(index) {
  const res = state.result;
  if (!res) return;
  const v = res.variants[index];
  if (!v) return;
  const url = v.url || res.url;
  try {
    await navigator.clipboard.writeText(url);
    toast('链接已复制');
  } catch (e) {
    toast('复制失败，请手动选中链接', true);
  }
}

/* ============================== 任务列表 ============================== */

async function refreshJobs() {
  const res = await bg({ type: 'get-jobs' });
  if (!res || !res.ok) return;
  state.jobs = res.jobs || [];
  renderJobs();
}

function isSegmentJob(job) {
  return job.type === 'hls' || job.type === 'dash';
}

function jobPercent(job) {
  if (job.status === 'done') return 100;
  if (isSegmentJob(job)) {
    return job.total > 0 ? Math.min(100, Math.round(((job.done || 0) / job.total) * 100)) : 0;
  }
  return job.total > 0 ? Math.min(100, Math.round(((job.bytes || 0) / job.total) * 100)) : 0;
}

function renderJobs() {
  const list = state.jobs;
  $('#jobCount').textContent = list.length ? list.length + ' 个' : '';
  $('#jobEmpty').classList.toggle('hidden', list.length > 0);
  const clearBtn = document.querySelector('[data-action="jobs-clear"]');
  if (clearBtn) clearBtn.classList.toggle('hidden', !list.length);

  $('#jobList').innerHTML = list.map((job) => {
    const pct = jobPercent(job);
    const done = job.status === 'done';
    const bad = job.status === 'error';
    const canceled = job.status === 'canceled';
    const cls = done ? ' ok' : bad ? ' bad' : '';

    let right = pct + '%';
    if (done) right = '完成';
    else if (bad) right = '失败';
    else if (canceled) right = '已取消';

    const bits = [];
    if (job.phase) bits.push(job.phase);
    if (isSegmentJob(job)) {
      if (job.total > 0) bits.push((job.done || 0) + '/' + job.total + ' 片');
      if (job.bytes) bits.push(fmtSize(job.bytes));
    } else {
      if (job.bytes) bits.push(fmtSize(job.bytes));
      if (job.total > 0) bits.push('共 ' + fmtSize(job.total));
    }

    const metaText = bad ? (job.error || '失败') : bits.join(' · ');

    return (
      '<div class="job">' +
      '<div class="job-top"><span class="job-title">' + esc(job.title || '视频') + '</span>' +
      '<span class="job-pct' + cls + '">' + right + '</span></div>' +
      '<div class="bar"><i class="' + (done ? 'ok' : bad ? 'bad' : '') + '" style="width:' + pct + '%"></i></div>' +
      '<div class="job-meta"><span class="' + (bad ? 'err' : '') + '">' + esc(metaText) + '</span>' +
      (done || bad || canceled
        ? ''
        : '<button class="link-btn" data-action="job-cancel" data-job="' + esc(job.id) + '">取消</button>') +
      '</div></div>'
    );
  }).join('');
}

/* ============================== 事件 ============================== */

async function onClick(e) {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  const action = el.getAttribute('data-action');

  if (action === 'parse') {
    parseLink($('#linkInput').value);
  } else if (action === 'use-current') {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const url = (tabs && tabs[0] && tabs[0].url) || '';
    if (!url) return toast('没有读到当前页面地址', true);
    $('#linkInput').value = url;
    parseLink(url);
  } else if (action === 'use-clipboard') {
    try {
      const text = await navigator.clipboard.readText();
      if (!text) return toast('剪贴板是空的', true);
      $('#linkInput').value = text.trim();
      parseLink(text.trim());
    } catch (err) {
      toast('读不到剪贴板，请手动粘贴', true);
    }
  } else if (action === 'download-best') {
    downloadBest();
  } else if (action === 'download') {
    downloadVariant(Number(el.getAttribute('data-index')));
  } else if (action === 'download-dash') {
    downloadDash(el.getAttribute('data-kind'), Number(el.getAttribute('data-index')));
  } else if (action === 'copy') {
    copyVariant(Number(el.getAttribute('data-index')));
  } else if (action === 'job-cancel') {
    const jobId = el.getAttribute('data-job');
    const out = await bg({ type: 'cancel-job', jobId });
    if (!out.ok) toast(out.error || '取消失败', true);
    refreshJobs();
  } else if (action === 'jobs-clear') {
    await bg({ type: 'clear-jobs' });
    refreshJobs();
  }
}

function shorten(url, max) {
  return url.length > max ? url.slice(0, max - 1) + '…' : url;
}

async function autoFromCurrentTab() {
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if ($('#linkInput').value.trim() || state.busy) return;
    const url = (tabs && tabs[0] && tabs[0].url) || '';
    if (!url) return;
    const info = LinkParse.detectLink(url);
    if (!info.kind || info.kind === 'unknown') return;

    $('#pageInfo').textContent = shorten(url, 48);
    $('#linkInput').value = url;

    const autoKinds = ['douyin', 'bilibili', 'douyin-short', 'bilibili-short'];
    if (autoKinds.indexOf(info.kind) >= 0) parseLink(url);
  } catch (e) {}
}

function init() {
  document.addEventListener('click', onClick);
  $('#resPref').addEventListener('change', (e) => savePref(e.target.value));
  $('#linkInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') parseLink(e.target.value);
  });
  if (chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((msg) => {
      if (msg && msg.type === 'jobs-updated') refreshJobs();
    });
  }

  loadPref();
  renderResult();
  refreshJobs();
  setInterval(refreshJobs, 3000);
  autoFromCurrentTab();
}

init();
