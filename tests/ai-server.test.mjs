import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import {
  AIError,
  MAX_IMAGE_BYTES,
  callAIChat,
  cleanAIReply,
  localFormatDraft,
  normalizeOCRText,
  publicAIStatus,
  readAIConfig,
  runWindowsOCR,
  validateImageDataUrl,
} from '../server/ai.mjs';
import { APP_VERSION, createServer } from '../server/server.mjs';
import { compileNote } from '../public/js/core/compiler.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PNG_BYTES = await readFile(path.join(ROOT, 'tests', 'ocr-probe.png'));
const PNG_DATA_URL = `data:image/png;base64,${PNG_BYTES.toString('base64')}`;

const AI_ENV = {
  AI_BASE_URL: 'https://ai.example.test/v1/',
  AI_API_KEY: 'sk-test-secret-do-not-echo',
  AI_TEXT_MODEL: 'text-model-test',
  AI_VISION_MODEL: 'vision-model-test',
  AI_TIMEOUT_MS: '5000',
};

async function withServer(options, run) {
  const server = createServer({ root: ROOT, platform: 'win32', env: {}, ...options });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await run(base);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function postJson(base, route, body) {
  const response = await fetch(`${base}${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  const json = await response.json();
  return { response, json };
}

function rawGet(base, rawPath) {
  const target = new URL(base);
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: target.hostname, port: target.port, path: rawPath, method: 'GET' },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8'), headers: res.headers }));
      },
    );
    req.on('error', reject);
    req.end();
  });
}

function aiFetch(content, calls = []) {
  return async (url, init) => {
    const parsed = JSON.parse(init.body);
    calls.push({ url: String(url), headers: init.headers, body: parsed });
    return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
}

// ---------------------------------------------------------------------------
// ai.mjs unit tests

test('readAIConfig: only marks configured models when URL + key are present', () => {
  assert.deepEqual(publicAIStatus(readAIConfig({})), { configured: false, vision: false, text: false });
  assert.deepEqual(publicAIStatus(readAIConfig({ AI_BASE_URL: 'https://a', AI_API_KEY: 'k', AI_TEXT_MODEL: 't' })), {
    configured: true,
    vision: false,
    text: true,
  });
  const cfg = readAIConfig(AI_ENV);
  assert.equal(cfg.baseUrl, 'https://ai.example.test/v1');
  assert.equal(cfg.visionModel, 'vision-model-test');
  assert.ok(cfg.configured && cfg.text && cfg.vision);
});

test('normalizeOCRText: collapses CJK spacing but preserves Latin/symbol spacing', () => {
  const input = '传 播 学 ． 议 程 设 置 理 论\r\nNa⁺ 通道　ATP 水解。\n\n\n\n第 2 页';
  const out = normalizeOCRText(input);
  assert.equal(out, '传播学．议程设置理论\nNa⁺ 通道　ATP 水解。\n\n第 2 页');
  assert.equal(normalizeOCRText(['A  B', '中 文']), 'A B\n中文');
});

test('localFormatDraft: conservative structure, page removal and title handling', () => {
  const raw = [
    '传 播 学 ． 议 程 设 置 理 论',
    '议 程 设 置 理 论 ： 大 众 传 媒 通 过 反 复 报 道 和 突 出 某 些 议 题 ，',
    '影 响 公 众 对 这 些 议 题 的 重 要 性 判 断 。',
    '注 意 ： 页 脚 的 提 示 不 要 单 独 出 题',
    '1. 第 一 点 说 明 ，',
    '续 接 的 内 容 。',
    '第 3 页',
  ].join('\n');
  const withoutTitle = localFormatDraft(raw);
  assert.match(withoutTitle, /^# 传播学．议程设置理论\n/);
  assert.match(withoutTitle, /\*\*议程设置理论\*\*：大众传媒/);
  assert.match(withoutTitle, /> 注意：页脚的提示不要单独出题/);
  assert.match(withoutTitle, /- 第一点说明，续接的内容。/);
  assert.doesNotMatch(withoutTitle, /第 3 页|第3页/);
  const withTitle = localFormatDraft(raw, { title: '我的传播学笔记' });
  assert.match(withTitle, /^# 我的传播学笔记\n/);
  assert.doesNotMatch(withTitle, /传 播 学|传播学．议程设置理论/);
  assert.equal(localFormatDraft('   \n 第 1 页 '), '');

  const atoms = compileNote({ id: 'ocr-note', content: withTitle });
  assert.ok(atoms.length >= 2, 'formatted OCR draft should compile to quiz atoms');
  assert.ok(atoms.every((a) => !a.title.includes('注意')), 'warning lines must not become atoms');
});

test('validateImageDataUrl: accepts real PNG and rejects malformed/spoofed data', () => {
  const img = validateImageDataUrl(PNG_DATA_URL);
  assert.equal(img.mime, 'image/png');
  assert.equal(img.bytes, PNG_BYTES.length);
  assert.ok(img.buffer.equals(PNG_BYTES));
  assert.throws(() => validateImageDataUrl('not-a-data-url'), (e) => e instanceof AIError && e.code === 'BAD_IMAGE' && e.status === 400);
  assert.throws(() => validateImageDataUrl('data:text/html;base64,PGh0bWw+'), (e) => e.code === 'BAD_IMAGE');
  assert.throws(
    () => validateImageDataUrl(`data:image/png;base64,${Buffer.from('not really a png').toString('base64')}`),
    (e) => e.code === 'BAD_IMAGE',
  );
  const oversized = `data:image/png;base64,${'A'.repeat(Math.ceil(((MAX_IMAGE_BYTES + 10) * 4) / 3) + 4)}`;
  assert.throws(() => validateImageDataUrl(oversized), (e) => e.code === 'IMAGE_TOO_LARGE' && e.status === 413);
});

test('cleanAIReply strips a markdown fence; callAIChat maps upstream failures', async () => {
  assert.equal(cleanAIReply('```markdown\n# 标题\n正文\n```'), '# 标题\n正文');
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return new Response(JSON.stringify({ error: 'bad' }), { status: 429, headers: { 'Content-Type': 'application/json' } });
  };
  await assert.rejects(
    () => callAIChat({ config: readAIConfig(AI_ENV), model: 'm', messages: [{ role: 'user', content: 'x' }], fetchImpl }),
    (e) => e instanceof AIError && e.code === 'AI_UPSTREAM' && e.status === 502 && /HTTP 429/.test(e.message),
  );
  assert.equal(calls, 1);
});

test('real Windows OCR: reads probe photo, normalizes CJK spacing and compiles', { skip: process.platform !== 'win32' }, async () => {
  const img = validateImageDataUrl(PNG_DATA_URL);
  const result = await runWindowsOCR([img], { root: ROOT });
  assert.equal(result.provider, 'windows-ocr');
  assert.match(result.language || '', /^zh-/);
  assert.match(result.rawText, /议\s+程\s+设\s+置/);
  const normalized = normalizeOCRText(result.rawText);
  assert.match(normalized, /议程设置理论/);
  const draft = localFormatDraft(result.rawText);
  assert.match(draft, /\*\*议程设置理论\*\*/);
  const atoms = compileNote({ id: 'win-ocr-real', content: draft });
  assert.ok(atoms.length >= 3, `expected >= 3 atoms from OCR probe, got ${atoms.length}`);
});

// ---------------------------------------------------------------------------
// HTTP server tests (no AI configured)

test('GET /api/health and /api/ai/status expose capability without config', async () => {
  await withServer({ env: {}, platform: 'win32' }, async (base) => {
    const healthRes = await fetch(`${base}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
    assert.match(healthRes.headers.get('content-security-policy') || '', /default-src 'self'/);
    const health = await healthRes.json();
    assert.deepEqual(health, {
      ok: true,
      app: '背多分',
      version: APP_VERSION,
      ai: { configured: false, vision: false, text: false },
      ocr: 'windows-ocr',
    });
    const status = await (await fetch(`${base}/api/ai/status`)).json();
    assert.deepEqual(status, { ai: { configured: false, vision: false, text: false }, ocr: 'windows-ocr' });
  });
  await withServer({ env: AI_ENV, platform: 'linux' }, async (base) => {
    const health = await (await fetch(`${base}/api/health`)).json();
    assert.equal(health.ocr, 'none');
    assert.equal(health.ai.configured, true);
    assert.equal(health.ai.vision, true);
  });
});

test('scan: AI vision path sends server-side key and data URLs; key never appears in response', async () => {
  const calls = [];
  const fetchImpl = aiFetch('```markdown\n# 传播学\n\n**议程设置理论**：大众传媒影响公众议题。\n```', calls);
  await withServer({ env: AI_ENV, fetchImpl, ocrRunner: async () => assert.fail('OCR should not run') }, async (base) => {
    const { response, json } = await postJson(base, '/api/ai/scan', { images: [PNG_DATA_URL], title: '传播学笔记' });
    assert.equal(response.status, 200);
    assert.equal(json.ok, true);
    assert.equal(json.provider, 'ai-vision');
    assert.match(json.text, /^\*\*|^#|传播学/);
    assert.ok(Array.isArray(json.warnings) && json.warnings.length > 0);
    assert.equal(JSON.stringify(json).includes('sk-test-secret'), false);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://ai.example.test/v1/chat/completions');
    assert.equal(calls[0].headers.Authorization, 'Bearer sk-test-secret-do-not-echo');
    assert.equal(calls[0].body.model, 'vision-model-test');
    assert.equal(calls[0].body.messages[1].content[1].type, 'image_url');
    assert.match(calls[0].body.messages[1].content[1].image_url.url, /^data:image\/png;base64,/);
  });
});

test('scan: AI failure falls back to stubbed Windows OCR with an explicit warning', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    throw new TypeError('network unreachable');
  };
  const seenImages = [];
  const ocrRunner = async (images) => {
    seenImages.push(...images);
    return {
      rawText: '传 播 学 ． 议 程 设 置 理 论\n议 程 设 置 理 论 ： 大 众 传 媒 影 响 公 众 的 议 题 判 断 。',
      language: 'zh-Hans-CN',
    };
  };
  await withServer({ env: AI_ENV, fetchImpl, ocrRunner }, async (base) => {
    const { response, json } = await postJson(base, '/api/ai/scan', { images: [PNG_DATA_URL] });
    assert.equal(response.status, 200);
    assert.equal(json.ok, true);
    assert.equal(json.provider, 'windows-ocr');
    assert.match(json.text, /^\*\*议程设置理论\*\*：/m);
    assert.match(json.warnings.join(' '), /AI 视觉整理失败/);
    assert.match(json.warnings.join(' '), /本地 OCR/);
    assert.ok(calls.length === 1);
    assert.equal(seenImages.length, 1);
    assert.equal(seenImages[0].mime, 'image/png');
  });
});

test('scan: prefer=local bypasses AI; non-Windows without AI gives OCR_UNAVAILABLE', async () => {
  const ocrRunner = async () => ({ rawText: '微 生 物 学\n无 氧 呼 吸 ： 细 胞 在 无 氧 条 件 下 分 解 有 机 物 。', language: 'zh-Hans-CN' });
  let aiCalls = 0;
  const fetchImpl = async () => {
    aiCalls += 1;
    throw new Error('should not be called');
  };
  await withServer({ env: AI_ENV, fetchImpl, ocrRunner }, async (base) => {
    const { json } = await postJson(base, '/api/ai/scan', { images: [PNG_DATA_URL], prefer: 'local' });
    assert.equal(json.ok, true);
    assert.equal(json.provider, 'windows-ocr');
    assert.match(json.warnings.join(' '), /不是生成式总结/);
    assert.equal(aiCalls, 0);
  });
  await withServer({ env: {}, platform: 'linux', fetchImpl: async () => assert.fail('no AI configured') }, async (base) => {
    const { response, json } = await postJson(base, '/api/ai/scan', { images: [PNG_DATA_URL] });
    assert.equal(response.status, 503);
    assert.equal(json.ok, false);
    assert.equal(json.code, 'OCR_UNAVAILABLE');
  });
});

test('scan: validates request shape and rejects spoofed image data', async () => {
  await withServer({ env: {}, ocrRunner: async () => assert.fail('must validate first') }, async (base) => {
    let result = await postJson(base, '/api/ai/scan', { images: [] });
    assert.equal(result.response.status, 400);
    assert.equal(result.json.code, 'EMPTY_IMAGES');
    result = await postJson(base, '/api/ai/scan', { images: Array.from({ length: 7 }, () => PNG_DATA_URL) });
    assert.equal(result.response.status, 400);
    assert.equal(result.json.code, 'TOO_MANY_IMAGES');
    result = await postJson(base, '/api/ai/scan', { images: ['data:image/png;base64,bm90IGEgcG5n'] });
    assert.equal(result.response.status, 400);
    assert.equal(result.json.code, 'BAD_IMAGE');
  });
});

test('summarize: local formatting path is honest and returns compilable markdown', async () => {
  await withServer({ env: {}, platform: 'win32' }, async (base) => {
    const { response, json } = await postJson(base, '/api/ai/summarize', {
      text: '细 胞 呼 吸\n线 粒 体 ： 细 胞 进 行 有 氧 呼 吸 的 主 要 场 所 。\n1. 第 一 阶 段 ： 糖 酵 解\n2. 第 二 阶 段 ： 三 羧 酸 循 环',
      title: '细胞呼吸',
    });
    assert.equal(response.status, 200);
    assert.equal(json.provider, 'local-format');
    assert.match(json.text, /^# 细胞呼吸/);
    assert.match(json.text, /\*\*线粒体\*\*：细胞进行有氧呼吸的主要场所。/);
    assert.match(json.warnings.join(' '), /未使用 AI/);
    assert.ok(compileNote({ id: 'sum-local', content: json.text }).length >= 1);
  });
});

test('summarize: AI success, AI failure fallback, empty input', async () => {
  const calls = [];
  const fetchImpl = aiFetch('```markdown\n# AI 标题\n\n**术语**：解释。\n```', calls);
  await withServer({ env: AI_ENV, fetchImpl }, async (base) => {
    const { response, json } = await postJson(base, '/api/ai/summarize', { text: '术语：解释。', title: '原标题' });
    assert.equal(response.status, 200);
    assert.equal(json.provider, 'ai-text');
    assert.equal(json.text, '# AI 标题\n\n**术语**：解释。');
    assert.equal(calls.at(-1).body.model, 'text-model-test');
    assert.match(calls.at(-1).body.messages[1].content, /术语：解释。/);
    let result = await postJson(base, '/api/ai/summarize', { text: '   ' });
    assert.equal(result.response.status, 400);
    assert.equal(result.json.code, 'EMPTY_TEXT');
  });

  const failing = async () => new Response('{"error":"down"}', { status: 500 });
  await withServer({ env: AI_ENV, fetchImpl: failing }, async (base) => {
    const { response, json } = await postJson(base, '/api/ai/summarize', { text: '植物：进行光合作用。' });
    assert.equal(response.status, 200);
    assert.equal(json.provider, 'local-format');
    assert.match(json.text, /^\*\*植物\*\*：/m);
    assert.match(json.warnings.join(' '), /AI 整理失败/);
    assert.match(json.warnings.join(' '), /HTTP 500/);
  });
});

test('HTTP errors: bad JSON, wrong method, size limit, traversal and unknown API', async () => {
  await withServer({ env: {}, platform: 'win32', maxBodyBytes: 250 }, async (base) => {
    let result = await postJson(base, '/api/ai/summarize', '{broken');
    assert.equal(result.response.status, 400);
    assert.equal(result.json.code, 'BAD_JSON');
    let response = await fetch(`${base}/api/health`, { method: 'POST' });
    assert.equal(response.status, 405);
    assert.equal((await response.json()).code, 'METHOD_NOT_ALLOWED');
    result = await postJson(base, '/api/ai/summarize', { text: '植'.repeat(350) });
    assert.equal(result.response.status, 413);
    assert.equal(result.json.code, 'BODY_TOO_LARGE');
    result = await postJson(base, '/api/nope', {});
    assert.equal(result.response.status, 404);
    assert.equal(result.json.code, 'API_NOT_FOUND');
    response = await fetch(`${base}/api/health?x=1`);
    assert.equal(response.status, 200);
  });
  await withServer({ env: {} }, async (base) => {
    const traversal = await rawGet(base, '/..%2fserver%2fai.mjs');
    assert.equal(traversal.status, 403);
    assert.equal(traversal.body.includes('AI_API_KEY'), false);
    const direct = await fetch(`${base}/server/ai.mjs`);
    assert.equal(direct.status, 404);
  });
});

test('static routing: /lite and /docs redirect to trailing slash; no-cache + CSP on 404', async () => {
  await withServer({ env: {} }, async (base) => {
    let response = await fetch(`${base}/lite`, { redirect: 'manual' });
    assert.equal(response.status, 308);
    assert.equal(response.headers.get('location'), '/lite/');
    response = await fetch(`${base}/docs`, { redirect: 'manual' });
    assert.equal(response.status, 308);
    assert.equal(response.headers.get('location'), '/docs/');
    response = await fetch(`${base}/api/health`);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const missing = await rawGet(base, '/definitely-missing.html');
    assert.equal(missing.status, 404);
    assert.equal(missing.body.includes('"code":"NOT_FOUND"'), true);
    assert.match(missing.headers['content-security-policy'] || '', /default-src 'self'/);
  });
});
