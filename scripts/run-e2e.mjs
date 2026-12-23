#!/usr/bin/env node
// Run the four real-browser acceptance scripts. Reuses a 背多分 server on
// 127.0.0.1:4173 when one is already listening; otherwise starts one itself and
// stops it before exiting. Requires Python + Playwright + Chrome (dev only).
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = 'http://127.0.0.1:4173';
const HEALTH = `${BASE}/api/health`;
const PYTHON = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const SCRIPTS = [
  'qa/test_lite_e2e.py',
  'qa/test_game_e2e.py',
  'qa/test_studio_e2e.py',
  'qa/test_scope_e2e.py',
];

async function health() {
  try {
    const response = await fetch(HEALTH, { signal: AbortSignal.timeout(1200) });
    if (!response.ok) return null;
    const data = await response.json();
    return data && data.ok === true && data.version === '1.0.0' ? data : null;
  } catch {
    return null;
  }
}

async function waitForServer(child) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (await health()) return true;
    if (child && child.exitCode !== null) return false;
    await sleep(180);
  }
  return false;
}

function stopServer(child) {
  if (!child || child.exitCode !== null) return;
  child.kill();
}

let child = null;
let startedByUs = false;

try {
  if (!(await health())) {
    console.log('未发现运行中的背多分服务，正在 127.0.0.1:4173 启动…');
    child = spawn(process.execPath, ['server/server.mjs'], {
      cwd: ROOT,
      env: { ...process.env, PORT: '4173', HOST: '127.0.0.1' },
      stdio: 'inherit',
    });
    startedByUs = true;
    let spawnError = null;
    child.once('error', (error) => { spawnError = error; });
    if (!(await waitForServer(child))) {
      throw new Error(spawnError ? `无法启动服务：${spawnError.message}` : '服务在 15 秒内没有通过健康检查。');
    }
    console.log('服务已就绪。\n');
  } else {
    console.log('复用已在 127.0.0.1:4173 运行的背多分服务。\n');
  }

  for (const script of SCRIPTS) {
    console.log(`\n================ ${script} ================`);
    const result = spawnSync(PYTHON, [script], {
      cwd: ROOT,
      stdio: 'inherit',
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
    });
    if (result.error) {
      if (result.error.code === 'ENOENT') {
        throw new Error(`找不到 ${PYTHON}。端到端测试需要 Python 3 + Playwright + 本机 Chrome；可用环境变量 PYTHON 指定解释器。`);
      }
      throw result.error;
    }
    if (result.status !== 0) {
      throw new Error(`${script} 失败（exit ${result.status ?? 'signal'}）`);
    }
  }
  console.log('\n四条浏览器端到端全部通过。');
} catch (error) {
  console.error(`\nE2E 未通过：${error?.message || error}`);
  process.exitCode = 1;
} finally {
  if (startedByUs) stopServer(child);
}
