// Zero-dependency HTTP server for 背多分.
// Serves the static app and exposes only three local API areas: health,
// optional AI helpers, and the (server-side) AI/OCR fallback chain.

import http from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AIError,
  ALLOWED_IMAGE_MIMES,
  MAX_BODY_BYTES,
  MAX_IMAGES,
  MAX_IMAGE_BYTES,
  PROJECT_ROOT,
  aiTextToNotes,
  aiVisionToNotes,
  errorToPublic,
  loadDotEnv,
  localFormatDraft,
  normalizeOCRText,
  ocrStatus,
  publicAIStatus,
  readAIConfig,
  runWindowsOCR,
  validateImageDataUrl,
} from './ai.mjs';

export const APP_VERSION = '1.0.0';
export const APP_NAME = '背多分';
export const DEFAULT_PORT = 4173;
export const DEFAULT_HOST = '127.0.0.1';
const MAX_SUMMARY_CHARS = 50000;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': [
    "default-src 'self'",
    "img-src 'self' data: blob:",
    "style-src 'self' 'unsafe-inline'",
    "script-src 'self'",
    "connect-src 'self'",
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ].join('; '),
};

class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
  }
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(body);
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const data = JSON.stringify(payload);
  send(res, status, Buffer.from(data, 'utf8'), {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(data),
    ...extraHeaders,
  });
}

function sendHtml(res, status, html) {
  send(res, status, Buffer.from(html, 'utf8'), {
    'Content-Type': 'text/html; charset=utf-8',
  });
}

function sendError(res, status, code, message, extraHeaders = {}) {
  sendJson(res, status, { ok: false, code, message }, extraHeaders);
}

function redirect(res, location) {
  send(res, 308, '', { Location: location });
}

function readJsonBody(req, limit = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > limit) {
      req.resume();
      reject(new HttpError(413, 'BODY_TOO_LARGE', `请求体不能超过 ${Math.round(limit / 1024 / 1024)} MB。`));
      return;
    }
    const chunks = [];
    let total = 0;
    let settled = false;
    req.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > limit) {
        settled = true;
        req.resume();
        reject(new HttpError(413, 'BODY_TOO_LARGE', `请求体不能超过 ${Math.round(limit / 1024 / 1024)} MB。`));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw.trim()) {
        reject(new HttpError(400, 'BAD_JSON', '请求体为空，应为 JSON。'));
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          reject(new HttpError(400, 'BAD_JSON', '请求体应为 JSON 对象。'));
          return;
        }
        resolve(parsed);
      } catch {
        reject(new HttpError(400, 'BAD_JSON', '请求体不是有效的 JSON。'));
      }
    });
    req.on('error', (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
  });
}

/**
 * @param {object} [options]
 * @param {string} [options.root] project root (defaults to the folder above /server)
 * @param {Record<string,string|undefined>} [options.env] config environment
 * @param {typeof fetch} [options.fetchImpl] injection seam for tests
 * @param {Function} [options.ocrRunner] injection seam for tests
 * @param {string} [options.platform] defaults to process.platform
 * @param {number} [options.maxBodyBytes] defaults to 28 MB
 * @param {{error?: Function}} [options.logger]
 */
export function createServer(options = {}) {
  const root = options.root || PROJECT_ROOT;
  const publicDir = path.join(root, 'public');
  const env = options.env || process.env;
  const platform = options.platform || process.platform;
  const config = readAIConfig(env);
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const logger = options.logger || console;
  const maxBodyBytes = Number.isFinite(options.maxBodyBytes) ? options.maxBodyBytes : MAX_BODY_BYTES;
  const ocrRunner = options.ocrRunner || ((images) => runWindowsOCR(images, { root, platform, timeoutMs: config.timeoutMs }));

  const aiInfo = () => publicAIStatus(config);

  async function localScan(images, title) {
    let ocr;
    try {
      ocr = await ocrRunner(images);
    } catch (error) {
      throw error instanceof AIError ? error : new AIError('OCR_FAILED', '本地 OCR 调用失败。', 502);
    }
    const raw = normalizeOCRText(ocr?.rawText || '');
    const text = localFormatDraft(raw, { title });
    if (!text) {
      throw new AIError('OCR_EMPTY', '没有从照片里识别出可用文字。请换一张更清晰、光线更好的照片，或直接手动输入笔记。', 422);
    }
    return { text, rawText: raw };
  }

  async function handleScan(body) {
    if (!Array.isArray(body.images) || body.images.length === 0) {
      throw new HttpError(400, 'EMPTY_IMAGES', '请至少选择一张照片。');
    }
    if (body.images.length > MAX_IMAGES) {
      throw new HttpError(400, 'TOO_MANY_IMAGES', `一次最多识别 ${MAX_IMAGES} 张照片，请分批上传。`);
    }
    const images = body.images.map(validateImageDataUrl);
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 80) : '';
    const preferLocal = body.prefer === 'local';
    const localAvailable = ocrStatus(platform) === 'windows-ocr';
    const warnings = [];

    if (!preferLocal && config.vision) {
      try {
        const dataUrls = images.map((img) => `data:${img.mime};base64,${img.buffer.toString('base64')}`);
        const text = await aiVisionToNotes({ config, images: dataUrls, fetchImpl });
        return {
          text,
          provider: 'ai-vision',
          warnings: ['AI 已根据照片整理，仍可能出现漏字或误读，请保存前校对。'],
        };
      } catch (error) {
        const pub = errorToPublic(error);
        if (!localAvailable) {
          throw new AIError('SCAN_FAILED', `AI 视觉整理失败：${pub.message} 本机 OCR 也不可用。`, pub.status || 502);
        }
        warnings.push(`AI 视觉整理失败：${pub.message} 已回退到本机 OCR。`);
      }
    }

    if (!localAvailable) {
      throw new AIError('OCR_UNAVAILABLE', '未配置 AI 视觉模型，且本机没有可用的 Windows OCR。请手动输入笔记，或在 .env 配置 AI。', 503);
    }
    if (preferLocal || !config.vision) {
      warnings.push('本地 OCR 只负责识别文字并整理格式，不是生成式总结；请校对后再保存。');
    } else {
      warnings.push('当前结果来自本地 OCR + 格式整理，不是生成式总结；请校对后再保存。');
    }
    const { text } = await localScan(images, title);
    return { text, provider: 'windows-ocr', warnings };
  }

  async function handleSummarize(body) {
    if (typeof body.text !== 'string' || !body.text.trim()) {
      throw new HttpError(400, 'EMPTY_TEXT', '请先粘贴或识别一些文字，再整理笔记。');
    }
    const source = body.text.replace(/\r\n?/g, '\n').trim();
    if (source.length > MAX_SUMMARY_CHARS) {
      throw new HttpError(413, 'TEXT_TOO_LONG', `内容过长（${source.length} 字），请分篇整理，每篇不超过 ${MAX_SUMMARY_CHARS} 字。`);
    }
    const title = typeof body.title === 'string' ? body.title.trim().slice(0, 80) : '';
    const preferLocal = body.prefer === 'local';
    const warnings = [];
    if (!preferLocal && config.text) {
      try {
        const text = await aiTextToNotes({ config, text: source, title, fetchImpl });
        return {
          text,
          provider: 'ai-text',
          warnings: ['AI 已整理为结构化笔记，仍请校对事实、公式与数字。'],
        };
      } catch (error) {
        const pub = errorToPublic(error);
        warnings.push(`AI 整理失败：${pub.message} 已回退到本地格式整理。`);
      }
    }
    if (!config.text || preferLocal) {
      warnings.push('未使用 AI：本地只做 OCR 清理与格式整理，不做语义总结。');
    } else {
      warnings.push('AI 不可用，本次只做了本地格式整理。');
    }
    const text = localFormatDraft(source, { title });
    if (!text) throw new HttpError(400, 'EMPTY_TEXT', '这些内容只有页码或空白，无法整理出笔记。');
    return { text, provider: 'local-format', warnings };
  }

  async function handleApi(req, res, url) {
    const { pathname } = url;
    if (pathname === '/api/health') {
      if (req.method !== 'GET') throw new HttpError(405, 'METHOD_NOT_ALLOWED', '此接口仅支持 GET。');
      sendJson(res, 200, { ok: true, app: APP_NAME, version: APP_VERSION, ai: aiInfo(), ocr: ocrStatus(platform) });
      return;
    }
    if (pathname === '/api/ai/status') {
      if (req.method !== 'GET') throw new HttpError(405, 'METHOD_NOT_ALLOWED', '此接口仅支持 GET。');
      sendJson(res, 200, { ai: aiInfo(), ocr: ocrStatus(platform) });
      return;
    }
    if (pathname === '/api/ai/scan' || pathname === '/api/ai/summarize') {
      if (req.method !== 'POST') throw new HttpError(405, 'METHOD_NOT_ALLOWED', '此接口仅支持 POST。');
      const body = await readJsonBody(req, maxBodyBytes);
      const data = pathname === '/api/ai/scan' ? await handleScan(body) : await handleSummarize(body);
      sendJson(res, 200, { ok: true, ...data });
      return;
    }
    throw new HttpError(404, 'API_NOT_FOUND', '没有这个 API 路径。');
  }

  function serveStatic(req, res, url) {
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'METHOD_NOT_ALLOWED', '静态资源仅支持 GET/HEAD。');
    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      throw new HttpError(400, 'BAD_PATH', '请求路径编码无效。');
    }
    if (pathname.includes('\0') || pathname.includes('\\')) throw new HttpError(400, 'BAD_PATH', '请求路径无效。');
    if (pathname === '/' || pathname === '') pathname = '/index.html';
    if (['/lite', '/game', '/studio', '/docs', '/majors'].includes(pathname)) {
      redirect(res, `${pathname}/${url.search}`);
      return;
    }
    if (pathname.endsWith('/')) pathname += 'index.html';
    const filePath = path.resolve(publicDir, `.${pathname}`);
    const relative = path.relative(publicDir, filePath);
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new HttpError(403, 'FORBIDDEN', '不能访问站点目录之外的文件。');
    }
    let info;
    try {
      info = statSync(filePath);
    } catch {
      throw new HttpError(404, 'NOT_FOUND', '页面不存在。');
    }
    if (info.isDirectory()) {
      redirect(res, `${url.pathname.replace(/\/?$/, '/')}${url.search}`);
      return;
    }
    if (!info.isFile()) throw new HttpError(404, 'NOT_FOUND', '页面不存在。');
    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': contentType,
      'Content-Length': info.size,
      'Cache-Control': 'no-cache',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const stream = createReadStream(filePath);
    stream.on('error', () => {
      if (!res.headersSent) sendError(res, 500, 'READ_FAILED', '读取页面失败。');
      else res.destroy();
    });
    stream.pipe(res);
  }

  return http.createServer(async (req, res) => {
    let url;
    try {
      url = new URL(req.url || '/', 'http://127.0.0.1');
    } catch {
      sendError(res, 400, 'BAD_REQUEST', '请求地址无效。');
      return;
    }
    try {
      if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
        await handleApi(req, res, url);
      } else {
        serveStatic(req, res, url);
      }
    } catch (error) {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      if (error instanceof HttpError) {
        sendError(res, error.status, error.code, error.message, error.status === 413 ? { Connection: 'close' } : {});
      } else if (error instanceof AIError) {
        const pub = errorToPublic(error);
        sendError(res, pub.status, pub.code, pub.message);
      } else {
        logger.error?.('[背多分] 未处理的服务端错误：', error);
        sendError(res, 500, 'INTERNAL_ERROR', '服务内部错误，请稍后重试。');
      }
    }
  });
}

export async function startServer(options = {}) {
  const root = options.root || PROJECT_ROOT;
  if (options.loadEnv !== false) loadDotEnv(root);
  const env = options.env || process.env;
  const port = Number(options.port ?? env.PORT ?? DEFAULT_PORT);
  const host = String(options.host ?? env.HOST ?? DEFAULT_HOST);
  const server = createServer({ ...options, root, env });
  await new Promise((resolve, reject) => {
    const onError = (error) => reject(error);
    server.once('error', onError);
    server.listen(port, host, () => {
      server.off('error', onError);
      resolve();
    });
  });
  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;
  const displayHost = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
  const base = `http://${displayHost}:${actualPort}`;
  const config = readAIConfig(env);
  return { server, port: actualPort, host, baseUrl: base, config };
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return path.resolve(process.argv[1]).toLowerCase() === path.resolve(fileURLToPath(import.meta.url)).toLowerCase();
  } catch {
    return false;
  }
}

if (isMainModule()) {
  startServer()
    .then(({ server, baseUrl, config }) => {
      const ai = publicAIStatus(config);
      const ocr = ocrStatus(process.platform);
      console.log('背多分 · 期末周背书本');
      console.log(`首页   ${baseUrl}/`);
      console.log(`极速   ${baseUrl}/lite/`);
      console.log(`游戏化 ${baseUrl}/game/`);
      console.log(`工作台 ${baseUrl}/studio/`);
      console.log(`开发文档 ${baseUrl}/docs/`);
      console.log(`AI: ${ai.configured ? '已配置' : '未配置（可选）'} · 本机 OCR: ${ocr === 'windows-ocr' ? 'Windows 可用' : '不可用'}`);
      console.log('按 Ctrl+C 停止服务。');
      const shutdown = () => server.close(() => process.exit(0));
      process.once('SIGINT', shutdown);
      process.once('SIGTERM', shutdown);
    })
    .catch((error) => {
      if (error?.code === 'EADDRINUSE') {
        console.error(`端口已被占用。请关闭占用该端口的程序，或设置环境变量 PORT 换一个端口后重新运行：`);
        console.error('  $env:PORT=4174; node server/server.mjs');
      } else {
        console.error('启动失败：', error?.message || error);
      }
      process.exitCode = 1;
    });
}
