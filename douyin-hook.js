/* 大肥鱼 · 抖音页面数据捕获（MAIN world，document_start）
 * 抖音的播放地址通常在页面发出的 /aweme/v1|v2/web/aweme/detail/ 响应里（带签名），
 * 部分首屏直出场景也可能在 _ROUTER_DATA / RENDER_DATA 中。
 * 这里只在带 dfy_capture=1 的解析标签页里工作，拿到数据后供后台读取并立即关闭标签页。
 */
(function () {
  'use strict';
  if (!/[?&]dfy_capture=1/.test(location.search)) return;
  if (window.__DFY_HOOKED__) return;

  try {
    Object.defineProperty(window, '__DFY_HOOKED__', {
      value: true,
      configurable: false,
      enumerable: false,
      writable: false
    });
  } catch (_) {
    window.__DFY_HOOKED__ = true;
  }

  const PATTERN = /\/aweme\/v[12]\/web\/aweme\/detail\//;

  function setCapture(json) {
    if (!json || !json.aweme_detail) return;
    const payload = { ok: true, at: Date.now(), data: json };
    try {
      Object.defineProperty(window, '__DFY_CAP__', {
        value: payload,
        configurable: true,
        enumerable: false,
        writable: true
      });
    } catch (_) {
      window.__DFY_CAP__ = payload;
    }
  }

  function capture(text) {
    if (!text || text.length < 200) return;
    if (text.indexOf('aweme_detail') < 0) return;
    let json;
    try {
      json = JSON.parse(text);
    } catch (_) {
      return;
    }
    setCapture(json);
  }

  function findAwemeDetail(node, depth) {
    if (!node || typeof node !== 'object' || depth > 6) return null;
    if (
      typeof node.aweme_id === 'string' &&
      node.aweme_id &&
      (node.video || (Array.isArray(node.images) && node.images.length))
    ) {
      return node;
    }
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        const hit = findAwemeDetail(node[i], depth + 1);
        if (hit) return hit;
      }
      return null;
    }
    const keys = Object.keys(node);
    for (let j = 0; j < keys.length; j++) {
      const hit = findAwemeDetail(node[keys[j]], depth + 1);
      if (hit) return hit;
    }
    return null;
  }

  function tryExtractSsr() {
    if (window.__DFY_CAP__) return;
    const candidates = [];
    if (window._ROUTER_DATA && typeof window._ROUTER_DATA === 'object') {
      candidates.push(window._ROUTER_DATA);
    }
    try {
      const el = document.getElementById('RENDER_DATA');
      if (el && el.textContent) {
        candidates.push(JSON.parse(decodeURIComponent(el.textContent)));
      }
    } catch (_) {}

    for (let i = 0; i < candidates.length; i++) {
      const found = findAwemeDetail(candidates[i], 0);
      if (found) {
        setCapture({ aweme_detail: found });
        return;
      }
    }
  }

  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    const wrappedFetch = function () {
      const args = arguments;
      const p = origFetch.apply(this, args);
      try {
        const input = args[0];
        const url = typeof input === 'string' ? input : (input && input.url) || '';
        if (PATTERN.test(url)) {
          p.then((res) => res.clone().text()).then(capture).catch(() => {});
        }
      } catch (_) {}
      return p;
    };
    try {
      Object.defineProperty(wrappedFetch, 'toString', {
        value: function () { return origFetch.toString(); },
        configurable: true,
        enumerable: false
      });
    } catch (_) {}
    window.fetch = wrappedFetch;
  }

  const XHR = window.XMLHttpRequest;
  if (XHR) {
    const origOpen = XHR.prototype.open;
    const origSend = XHR.prototype.send;
    XHR.prototype.open = function (method, url) {
      try { this.__dfyUrl = String(url || ''); } catch (_) {}
      return origOpen.apply(this, arguments);
    };
    XHR.prototype.send = function () {
      const xhr = this;
      try {
        if (xhr.__dfyUrl && PATTERN.test(xhr.__dfyUrl)) {
          xhr.addEventListener('load', function () {
            try { capture(xhr.responseText); } catch (_) {}
          });
        }
      } catch (_) {}
      return origSend.apply(this, arguments);
    };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', tryExtractSsr, { once: true });
  } else {
    tryExtractSsr();
  }
})();
