/* 大肥鱼 · 视频解析下载器 —— 链接识别与平台数据解析（纯函数，可在页面/Node/测试里直接用）
 * 支持：抖音（视频/图文/短链）、B 站（BV/av/短链）、HLS(m3u8)、DASH(mpd)、直链(mp4 等)
 */
(function (root, factory) {
  const api = factory();
  root.LinkParse = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------------- B 站清晰度 ---------------- */

  const BILI_QN = {
    6: '240P',
    16: '360P',
    32: '480P',
    64: '720P',
    74: '720P60',
    80: '1080P',
    112: '1080P+',
    116: '1080P60',
    120: '4K',
    125: 'HDR',
    126: '杜比视界',
    127: '8K'
  };

  function biliQualityName(qn) {
    return BILI_QN[Number(qn)] || (qn ? String(qn) + 'P' : '');
  }

  /* ---------------- 链接识别 ---------------- */

  const DIRECT_EXT = /\.(mp4|m4v|mov|webm|flv|mkv|ts|m4a|mp3|aac|ogv)(\?|#|$)/i;

  function trimSlashes(s) {
    return String(s || '').replace(/^\/+|\/+$/g, '');
  }

  function normalizeBv(s) {
    const v = String(s || '');
    if (/^bv/i.test(v)) return 'BV' + v.slice(2);
    return v;
  }

  function pageOf(u) {
    const p = Number(u.searchParams.get('p'));
    return Number.isFinite(p) && p > 0 ? p : 1;
  }

  function extractCandidate(raw) {
    const text = String(raw || '').trim();
    if (!text) return '';

    const urlMatch = text.match(/https?:\/\/[^\s"'<>【】《》，。；：！？、“”‘’（）]+/i);
    if (urlMatch) {
      return urlMatch[0].replace(/[,.;:!?]+$/, '');
    }

    const hostMatch = text.match(
      /(?:v\.douyin\.com|www\.douyin\.com|www\.iesdouyin\.com|b23\.tv|www\.bilibili\.com)\/[^\s"'<>【】《》，。；：！？、“”‘’（）]+/i
    );
    if (hostMatch) {
      return 'https://' + hostMatch[0].replace(/[,.;:!?]+$/, '');
    }

    const bvMatch = text.match(/(?:^|[^0-9A-Za-z])(BV[0-9A-Za-z]{10})(?=$|[^0-9A-Za-z])/i);
    if (bvMatch) {
      return 'https://www.bilibili.com/video/' + normalizeBv(bvMatch[1]);
    }

    const avMatch = text.match(/(?:^|[^0-9A-Za-z])(av\d+)(?=$|[^0-9A-Za-z])/i);
    if (avMatch) {
      return 'https://www.bilibili.com/video/' + avMatch[1].toLowerCase();
    }

    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
      return 'https://' + text;
    }
    return text;
  }

  function detectLink(raw) {
    const input = extractCandidate(raw);
    if (!input) return { kind: 'unknown' };

    let u;
    try {
      u = new URL(input);
    } catch (_) {
      return { kind: 'unknown', input: String(raw || '') };
    }
    const host = u.hostname.toLowerCase();
    const path = u.pathname;

    if (host === 'v.douyin.com') {
      return { kind: 'douyin-short', code: trimSlashes(path), url: u.href };
    }
    if (/(^|\.)douyin\.com$/.test(host) || /(^|\.)iesdouyin\.com$/.test(host)) {
      const m = path.match(/\/(?:share\/)?(video|note|slides)\/(\d{6,})/);
      if (m) {
        return {
          kind: 'douyin',
          id: m[2],
          subKind: m[1] === 'video' ? 'video' : 'note',
          url: u.href
        };
      }
      const modalId = u.searchParams.get('modal_id') || u.searchParams.get('vid') || '';
      if (/^\d{6,}$/.test(modalId)) {
        return { kind: 'douyin', id: modalId, subKind: 'video', url: u.href };
      }
      return { kind: 'unknown', url: u.href };
    }

    if (host === 'b23.tv') {
      return { kind: 'bilibili-short', code: trimSlashes(path), url: u.href };
    }
    if (/(^|\.)bilibili\.com$/.test(host)) {
      const bv = path.match(/\/(?:s\/)?video\/(BV[0-9A-Za-z]{10})/i);
      if (bv) return { kind: 'bilibili', bvid: normalizeBv(bv[1]), page: pageOf(u), url: u.href };
      const av = path.match(/\/(?:s\/)?video\/av(\d+)/i);
      if (av) return { kind: 'bilibili', aid: Number(av[1]), page: pageOf(u), url: u.href };
      return { kind: 'unknown', url: u.href };
    }

    const tail = path + u.search;
    if (/\.m3u8(\?|#|$)/i.test(tail)) return { kind: 'hls', url: u.href };
    if (/\.mpd(\?|#|$)/i.test(tail)) return { kind: 'dash', url: u.href };
    const dm = tail.match(DIRECT_EXT);
    if (dm) return { kind: 'direct', url: u.href, ext: '.' + dm[1].toLowerCase() };

    return { kind: 'unknown', url: u.href };
  }

  /* ---------------- 时长换算 ---------------- */

  function msToSec(ms) {
    return Math.round((Number(ms) || 0) / 1000);
  }

  /** 竖屏视频的「分辨率」按短边算：1920x1080 的竖屏视频算 1080p */
  function qualityHeight(w, h) {
    const W = Number(w) || 0;
    const H = Number(h) || 0;
    if (W > 0 && H > 0) return Math.min(W, H);
    return Math.max(W, H);
  }

  /* ---------------- B 站：view / playurl ---------------- */

  function biliParseView(json, page) {
    if (!json || json.code !== 0 || !json.data) {
      const msg = (json && (json.message || json.msg)) || 'B站接口返回异常';
      throw new Error('B站：' + msg);
    }
    const d = json.data;
    const p = Number(page) || 1;
    let cid = d.cid;
    let partTitle = '';
    if (Array.isArray(d.pages) && d.pages.length) {
      const idx = Math.min(Math.max(p, 1), d.pages.length) - 1;
      cid = d.pages[idx].cid;
      partTitle = p > 1 ? d.pages[idx].part || '' : '';
    }
    return {
      bvid: d.bvid,
      aid: d.aid,
      cid,
      title: (d.title || 'B站视频') + (partTitle ? ' P' + p + ' ' + partTitle : ''),
      cover: d.pic || '',
      duration: Math.round(Number(d.duration) || 0),
      owner: (d.owner && d.owner.name) || '',
      pages: Array.isArray(d.pages) ? d.pages.length : 1
    };
  }

  function isPcdnUrl(u) {
    return /mcdn\.bilivideo|szbdyd\.com/i.test(String(u || ''));
  }

  function urlsOf(rep) {
    if (!rep) return { url: '', backupUrls: [] };
    const raw = [];
    const primary = rep.baseUrl || rep.base_url || rep.baseURL;
    if (primary) raw.push(primary);
    const backups = rep.backupUrl || rep.backup_url;
    if (Array.isArray(backups)) {
      for (const b of backups) {
        if (b) raw.push(b);
      }
    }
    const seen = new Set();
    const normal = [];
    const pcdn = [];
    for (const u of raw) {
      if (!/^https?:\/\//i.test(u) || seen.has(u)) continue;
      seen.add(u);
      if (isPcdnUrl(u)) pcdn.push(u);
      else normal.push(u);
    }
    const ordered = normal.concat(pcdn);
    return { url: ordered[0] || '', backupUrls: ordered.slice(1) };
  }

  function codecRank(codecs) {
    const c = String(codecs || '').toLowerCase();
    if (c.indexOf('avc') === 0 || c.indexOf('avc1') === 0) return 0;
    if (c.indexOf('hev') === 0 || c.indexOf('hvc') === 0) return 1;
    if (c.indexOf('av01') === 0) return 2;
    return 3;
  }

  function audioCodecRank(a) {
    const c = String((a && a.codecs) || '').toLowerCase();
    const id = Number((a && a.id) || 0);
    if (c.indexOf('mp4a') >= 0 || id === 30280 || id === 30232 || id === 30216) return 0;
    if (
      c.indexOf('ec-3') >= 0 ||
      c.indexOf('ac-3') >= 0 ||
      c.indexOf('flac') >= 0 ||
      id === 30250 ||
      id === 30251
    ) {
      return 2;
    }
    return 1;
  }

  function biliParsePlayurl(json) {
    if (!json || json.code !== 0 || !json.data) {
      const msg = (json && (json.message || json.msg)) || 'B站播放地址接口返回异常';
      throw new Error('B站：' + msg);
    }
    const d = json.data;
    const quality = d.quality || 0;
    const accept = Array.isArray(d.accept_quality) ? d.accept_quality : [];

    const audioList = ((d.dash && d.dash.audio) || [])
      .filter((a) => !!urlsOf(a).url)
      .slice()
      .sort((a, b) => audioCodecRank(a) - audioCodecRank(b) || (b.bandwidth || 0) - (a.bandwidth || 0));
    const first = audioList[0];
    const firstUrls = urlsOf(first);
    const audio = first && firstUrls.url
      ? {
          url: firstUrls.url,
          backupUrls: firstUrls.backupUrls,
          codecs: first.codecs || '',
          bandwidth: first.bandwidth || 0,
          id: first.id || 0,
          label: first.codecs && String(first.codecs).indexOf('ec-3') >= 0 ? '杜比全景声' : 'AAC'
        }
      : null;

    const variants = [];
    const dashVideo = (d.dash && d.dash.video) || [];
    if (dashVideo.length) {
      const groups = new Map();
      for (const v of dashVideo) {
        const uInfo = urlsOf(v);
        if (!uInfo.url) continue;
        const height = v.height || 0;
        const rank = codecRank(v.codecs);
        const cur = groups.get(height);
        if (!cur || rank < cur.rank || (rank === cur.rank && (v.bandwidth || 0) > cur.bandwidth)) {
          groups.set(height, {
            height,
            width: v.width || 0,
            codecs: v.codecs || '',
            bandwidth: v.bandwidth || 0,
            url: uInfo.url,
            backupUrls: uInfo.backupUrls,
            rank,
            id: v.id || 0
          });
        }
      }
      for (const v of groups.values()) {
        variants.push({
          height: v.height,
          width: v.width,
          codecs: v.codecs,
          bandwidth: v.bandwidth,
          url: v.url,
          backupUrls: v.backupUrls,
          quality: biliQualityName(v.id || quality),
          audioUrl: audio ? audio.url : '',
          audioBackupUrls: audio ? audio.backupUrls : [],
          merge: !!audio
        });
      }
    } else if (Array.isArray(d.durl) && d.durl.length) {
      // 老接口/flv：整段文件，自带声音
      for (const part of d.durl) {
        if (!part || !part.url) continue;
        const backups = Array.isArray(part.backup_url) ? part.backup_url.filter((u) => /^https?:\/\//i.test(u)) : [];
        variants.push({
          height: 0,
          width: 0,
          codecs: 'flv',
          bandwidth: 0,
          url: part.url,
          backupUrls: backups,
          quality: biliQualityName(quality),
          audioUrl: '',
          audioBackupUrls: [],
          merge: false
        });
        break;
      }
    }

    variants.sort((a, b) => b.height - a.height || b.bandwidth - a.bandwidth);
    return { quality, accept, variants, audio };
  }

  /* ---------------- 抖音：aweme_detail ---------------- */

  function normalizeMediaUrl(u) {
    let s = '';
    if (typeof u === 'string') s = u.trim();
    else if (u && typeof u === 'object') s = String(u.src || u.url || '').trim();
    if (!s) return '';
    if (s.startsWith('//')) s = 'https:' + s;
    return /^https?:\/\//i.test(s) ? s : '';
  }

  function dedupeHttpUrls(raw, excludeMp3) {
    const seen = new Set();
    const out = [];
    for (const item of raw) {
      const u = normalizeMediaUrl(item);
      if (!u) continue;
      if (excludeMp3 && /\.mp3(\?|#|$)/i.test(u)) continue;
      if (seen.has(u)) continue;
      seen.add(u);
      out.push(u);
    }
    return out;
  }

  function pickAudioUrls(meta) {
    const list = (meta && (meta.url_list || meta.urlList || meta.playAddr)) || null;
    let raw = [];
    if (Array.isArray(list)) {
      raw = list;
    } else if (list && typeof list === 'object') {
      if (list.main_url) raw.push(list.main_url);
      if (list.backup_url) raw.push(list.backup_url);
      if (Array.isArray(list.url_list)) raw = raw.concat(list.url_list);
    }
    if (!raw.length && meta && meta.playApi) raw.push(meta.playApi);
    const urls = dedupeHttpUrls(raw, false);
    return { url: urls[0] || '', backupUrls: urls.slice(1) };
  }

  function douyinParseDetail(json) {
    const a =
      (json &&
        (json.aweme_detail ||
          json.awemeDetail ||
          json.videoDetail ||
          json.aweme ||
          (Array.isArray(json.item_list) && json.item_list[0]) ||
          (Array.isArray(json.aweme_details) && json.aweme_details[0]))) ||
      json ||
      {};
    const video = a.video || {};
    const title = String(a.desc || '').trim() || '抖音视频';
    const coverRaw =
      (video.cover && video.cover.url_list && video.cover.url_list[0]) ||
      (video.origin_cover && video.origin_cover.url_list && video.origin_cover.url_list[0]) ||
      (Array.isArray(video.coverUrlList) && video.coverUrlList[0]) ||
      (typeof video.cover === 'string' ? video.cover : '');
    const cover = normalizeMediaUrl(coverRaw);

    const audioList = video.bit_rate_audio || video.bitRateAudio || [];
    const firstAudio = audioList[0] || {};
    const audioMeta = firstAudio.audio_meta || firstAudio.audioMeta || firstAudio;
    const audioUrls = pickAudioUrls(audioMeta);
    const audio = audioUrls.url
      ? {
          url: audioUrls.url,
          backupUrls: audioUrls.backupUrls,
          size: Number(audioMeta.size) || 0,
          bitrate: Number(audioMeta.bitrate) || 0
        }
      : null;

    // 有独立声音轨（长视频 DASH）：优先选分片 MP4（能合并）；
    // 没有独立声音轨（短视频）：整段 MP4 本身自带声音，优先选整段文件。
    const byHeight = new Map();
    function better(cand, cur) {
      if (!cur) return true;
      if (audio) {
        if (cand.fragmented !== cur.fragmented) return cand.fragmented;
      } else if (cand.fragmented !== cur.fragmented) {
        return !cand.fragmented;
      }
      return cand.bandwidth > cur.bandwidth;
    }

    const rawRates = Array.isArray(video.bit_rate)
      ? video.bit_rate
      : Array.isArray(video.bitRateList)
        ? video.bitRateList
        : [];

    for (const br of rawRates) {
      const pa = br.play_addr || br.playAddr || {};
      const rawUrlList = Array.isArray(pa)
        ? pa
        : Array.isArray(pa.url_list)
          ? pa.url_list
          : [];
      const urls = dedupeHttpUrls(br.playApi ? [...rawUrlList, br.playApi] : rawUrlList, true);
      if (!urls.length) continue;
      const w = Number(pa.width) || Number(br.width) || Number(video.width) || 0;
      const h = Number(pa.height) || Number(br.height) || Number(video.height) || 0;
      const fileCs = br.file_cs || br.fileCs || pa.file_cs || pa.fileCs || '';
      const fmt = String(br.format || '').toLowerCase();
      const fragmented = fmt === 'dash' || /\/media-video-/i.test(urls[0])
        ? true
        : fmt === 'mp4'
          ? false
          : !fileCs;
      const cand = {
        height: qualityHeight(w, h),
        width: w,
        rawHeight: h,
        size: Number(pa.data_size || pa.dataSize || br.dataSize || br.data_size) || 0,
        bandwidth: Number(br.bit_rate || br.bitRate) || 0,
        codec: Number(br.is_bytevc1 || br.isBytevc1 || br.isH265) ? 'hevc' : 'h264',
        gear: br.gear_name || br.gearName || '',
        fragmented,
        url: urls[0],
        backupUrls: urls.slice(1)
      };
      const cur = byHeight.get(cand.height);
      if (better(cand, cur)) byHeight.set(cand.height, cand);
    }

    const fallbackPa = video.play_addr || video.playAddr;
    if (!byHeight.size && fallbackPa) {
      const rawList = Array.isArray(fallbackPa)
        ? fallbackPa
        : Array.isArray(fallbackPa.url_list)
          ? fallbackPa.url_list
          : [];
      const urls = dedupeHttpUrls(rawList, true);
      if (urls.length) {
        const w = Number(fallbackPa.width) || Number(video.width) || 0;
        const h = Number(fallbackPa.height) || Number(video.height) || 0;
        byHeight.set(qualityHeight(w, h), {
          height: qualityHeight(w, h),
          width: w,
          rawHeight: h,
          size: Number(fallbackPa.data_size || fallbackPa.dataSize) || 0,
          bandwidth: 0,
          codec: 'h264',
          gear: '',
          fragmented: false,
          url: urls[0],
          backupUrls: urls.slice(1)
        });
      }
    }

    const variants = [...byHeight.values()]
      .sort((x, y) => y.height - x.height || y.bandwidth - x.bandwidth)
      .map((v) => Object.assign({}, v, {
        audioUrl: audio ? audio.url : '',
        audioBackupUrls: audio ? audio.backupUrls : [],
        merge: !!(audio && v.fragmented && v.url),
        note: audio && !v.fragmented ? '整段 MP4，不含声音' : ''
      }));

    const isImagePost = !variants.length && ((Array.isArray(a.images) && a.images.length > 0) || a.aweme_type === 68 || a.awemeType === 68);
    const author = a.author || a.authorInfo || {};

    return {
      id: String(a.aweme_id || a.awemeId || ''),
      title,
      cover,
      owner: author.nickname || author.unique_id || author.uniqueId || '',
      duration: msToSec(video.duration),
      variants,
      audio,
      isImagePost
    };
  }

  /* ---------------- 结果汇总 ---------------- */

  /** 把解析结果整理成「默认档位」用的 heights 列表 */
  function heightsOf(result) {
    if (!result) return [];
    const list = Array.isArray(result.variants) ? result.variants : [];
    return list.map((v) => Number(v.height) || 0);
  }

  return {
    BILI_QN,
    biliQualityName,
    extractCandidate,
    detectLink,
    biliParseView,
    biliParsePlayurl,
    douyinParseDetail,
    heightsOf,
    codecRank,
    audioCodecRank
  };
});
