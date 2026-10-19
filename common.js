/* 大肥鱼 · 视频解析下载器 —— 通用工具
 * 职责：判定一次响应的「真实文件大小」，尤其是 206 分片响应。
 * 说明：纯函数、无依赖，background.js 用 importScripts 加载，测试页用 <script> 加载。
 */
'use strict';

(function (root) {
  /**
   * 解析 Content-Range 头，例如 "bytes 0-204799/5242880"。
   * @returns {{start:number,end:number,total:number,complete:boolean}|null}
   */
  function parseContentRange(header) {
    // 206: "bytes 0-204799/5242880"；416: "bytes */5242880"
    var m = /bytes\s+(?:(\d+)-(\d+)|\*)\/(\d+|\*)/i.exec(String(header || ''));
    if (!m) return null;
    var total = m[3] === '*' ? 0 : Number(m[3]);
    return {
      start: m[1] === undefined ? -1 : Number(m[1]),
      end: m[2] === undefined ? -1 : Number(m[2]),
      total: total,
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
    var get = typeof getHeader === 'function' ? getHeader : function () { return ''; };
    var statusCode = Number(status) || 0;
    var range = parseContentRange(get('content-range'));
    if (range && range.complete) {
      return { size: range.total, complete: true, partial: statusCode === 206 };
    }
    if (statusCode === 206 || range) {
      // 分片响应但没有总大小（bytes 0-1/*）：绝不能用 content-length 冒充文件大小
      return { size: 0, complete: false, partial: true };
    }
    var len = Number(get('content-length') || 0) || 0;
    if (len > 0 && statusCode >= 200 && statusCode < 300) {
      return { size: len, complete: true, partial: false };
    }
    return { size: 0, complete: false, partial: false };
  }

  root.SniffUtil = {
    parseContentRange: parseContentRange,
    sizeFromResponse: sizeFromResponse
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
