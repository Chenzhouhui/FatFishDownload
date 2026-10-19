/* 大肥鱼 · 抖音页面数据捕获（MAIN world，document_start）
 * 抖音的播放地址只在页面自己发出的 /aweme/v1/web/aweme/detail/ 响应里（带签名）。
 * 这里在页面上下文里挂钩 fetch / XHR，只在带 dfy_capture=1 的解析标签页里工作，
 * 把响应 JSON 存到 window.__DFY_CAP__，后台读走后就关掉标签页。
 */
(function () {
  'use strict';
  if (!/[?&]dfy_capture=1/.test(location.search)) return;
  if (window.__DFY_HOOKED__) return;
  window.__DFY_HOOKED__ = true;

  var PATTERN = /\/aweme\/v1\/web\/aweme\/detail\//;

  function capture(text) {
    if (!text || text.length < 200) return;
    if (text.indexOf('aweme_detail') < 0) return;
    var json;
    try { json = JSON.parse(text); } catch (e) { return; }
    if (!json || !json.aweme_detail) return;
    window.__DFY_CAP__ = { ok: true, at: Date.now(), data: json };
  }

  var origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = function () {
      var args = arguments;
      var p = origFetch.apply(this, args);
      try {
        var input = args[0];
        var url = typeof input === 'string' ? input : (input && input.url) || '';
        if (PATTERN.test(url)) {
          p.then(function (res) { return res.clone().text(); }).then(capture).catch(function () {});
        }
      } catch (e) {}
      return p;
    };
  }

  var XHR = window.XMLHttpRequest;
  if (XHR) {
    var origOpen = XHR.prototype.open;
    var origSend = XHR.prototype.send;
    XHR.prototype.open = function (method, url) {
      try { this.__dfyUrl = String(url || ''); } catch (e) {}
      return origOpen.apply(this, arguments);
    };
    XHR.prototype.send = function () {
      var xhr = this;
      try {
        if (xhr.__dfyUrl && PATTERN.test(xhr.__dfyUrl)) {
          xhr.addEventListener('load', function () {
            try { capture(xhr.responseText); } catch (e) {}
          });
        }
      } catch (e) {}
      return origSend.apply(this, arguments);
    };
  }
})();
