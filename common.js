/* 大肥鱼 · 视频解析下载器 —— 通用工具
 * 职责：判定一次响应的「真实文件大小」（尤其是 206 分片响应），以及跨模块安全文件名清洗。
 * 说明：纯函数、无依赖，浏览器与 Node 均可直接加载。
 */
'use strict';

(function (root) {
  const WIN_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

  /**
   * 解析 Content-Range 头，例如 "bytes 0-204799/5242880"。
   * @returns {{start:number,end:number,total:number,complete:boolean}|null}
   */
  function parseContentRange(header) {
    // 206: "bytes 0-204799/5242880"；416: "bytes */5242880"
    const m = /bytes\s+(?:(\d+)-(\d+)|\*)\/(\d+|\*)/i.exec(String(header || ''));
    if (!m) return null;
    const total = m[3] === '*' ? 0 : Number(m[3]);
    return {
      start: m[1] === undefined ? -1 : Number(m[1]),
      end: m[2] === undefined ? -1 : Number(m[2]),
      total,
      complete: m[3] !== '*' && total > 0
    };
  }

  /**
   * 由响应状态码和响应头推断文件大小。
   * @param {number} status HTTP 状态码
   * @param {(name:string)=>string} getHeader 取响应头（大小写不敏感）
   * @returns {{size:number, complete:boolean, partial:boolean}}
   *   size: 已知的完整文件字节数（0 表示未知）
   *   complete: size 是否为完整文件大小
   *   partial: 是否来自分片响应（Range / 206）
   */
  function sizeFromResponse(status, getHeader) {
    const get = typeof getHeader === 'function' ? getHeader : () => '';
    const statusCode = Number(status) || 0;
    const range = parseContentRange(get('content-range'));
    if (range && range.complete) {
      return { size: range.total, complete: true, partial: statusCode === 206 };
    }
    if (statusCode === 206 || range) {
      // 分片响应但没有总大小（bytes 0-1/*）：绝不能用 content-length 冒充文件大小
      return { size: 0, complete: false, partial: true };
    }
    const len = Number(get('content-length') || 0) || 0;
    if (len > 0 && statusCode >= 200 && statusCode < 300) {
      return { size: len, complete: true, partial: false };
    }
    return { size: 0, complete: false, partial: false };
  }

  /**
   * 清洗下载文件名，过滤非法字符、尾部点号以及 Windows 保留设备名。
   * @param {string} s
   * @param {string} [fallback]
   * @returns {string}
   */
  function sanitizeName(s, fallback) {
    const fb = fallback || 'video';
    let n = String(s || '')
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/[. ]+$/, '');
    if (!n) return fb;
    if (WIN_RESERVED.test(n)) n = '_' + n;
    if (n.length > 80) n = n.slice(0, 80);
    n = n.replace(/[. ]+$/, '');
    if (!n) return fb;
    if (WIN_RESERVED.test(n)) n = '_' + n;
    return n;
  }

  const api = {
    parseContentRange,
    sizeFromResponse,
    sanitizeName
  };

  root.SniffUtil = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
