/* 大肥鱼 · 视频嗅探下载器 —— 清晰度偏好（纯函数，便于单测） */
(function (root) {
  'use strict';

  // 可选的默认清晰度档位（value 用字符串，方便直接塞进 <select>）
  const PRESETS = [
    { value: 'auto', label: '最高可用' },
    { value: '2160', label: '2160p (4K)' },
    { value: '1440', label: '1440p' },
    { value: '1080', label: '1080p' },
    { value: '720', label: '720p' },
    { value: '480', label: '480p' },
    { value: '360', label: '360p' }
  ];

  const KNOWN = { auto: 0, '2160': 2160, '1440': 1440, '1080': 1080, '720': 720, '480': 480, '360': 360 };

  /** 把存储里的值规整成 'auto' 或正整数高度 */
  function parsePref(raw) {
    if (raw == null || raw === '' || raw === 'auto') return 'auto';
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return 'auto';
    return Math.round(n);
  }

  function prefLabel(pref) {
    if (pref === 'auto') return '最高可用';
    for (let i = 0; i < PRESETS.length; i++) {
      if (Number(PRESETS[i].value) === pref) return PRESETS[i].label;
    }
    return pref + 'p';
  }

  /**
   * 在候选档位里挑出「默认」档，返回下标：
   *  - 'auto'：最高档（列表本身按高度降序）
   *  - 数字：不高于该高度的最高档；都没有则取最低档，避免超出偏好
   * heights 中 0 表示高度未知（如自适应档），未知档不参与比较
   */
  function pickIndex(heights, pref) {
    if (!heights || !heights.length) return -1;
    const known = [];
    for (let i = 0; i < heights.length; i++) {
      if (Number(heights[i]) > 0) known.push(i);
    }
    if (!known.length) return 0;
    if (pref === 'auto') return known[0];

    const target = Number(pref) || 0;
    let bestBelow = -1;
    for (let j = 0; j < known.length; j++) {
      const idx = known[j];
      const h = Number(heights[idx]);
      if (h <= target && (bestBelow < 0 || h > Number(heights[bestBelow]))) bestBelow = idx;
    }
    if (bestBelow >= 0) return bestBelow;

    let lowest = known[0];
    for (let k = 1; k < known.length; k++) {
      if (Number(heights[known[k]]) < Number(heights[lowest])) lowest = known[k];
    }
    return lowest;
  }

  const api = { PRESETS, KNOWN, parsePref, prefLabel, pickIndex };
  root.VSPref = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
