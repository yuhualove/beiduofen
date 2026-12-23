// One-click launcher: start the same local server as `npm start`, then open
// the home page in the system browser. Set BEIDUOFEN_NO_OPEN=1 to skip opening
// the browser (useful for automated checks).
import { spawn } from 'node:child_process';
import { startServer } from '../server/server.mjs';
import { ocrStatus, publicAIStatus } from '../server/ai.mjs';

function openInBrowser(url) {
  let command;
  let args;
  if (process.platform === 'win32') {
    command = 'cmd';
    args = ['/c', 'start', '', url];
  } else if (process.platform === 'darwin') {
    command = 'open';
    args = [url];
  } else {
    command = 'xdg-open';
    args = [url];
  }
  try {
    const child = spawn(command, args, { stdio: 'ignore', detached: true, windowsHide: true });
    child.on('error', () => {});
    child.unref();
  } catch {
    // Opening the browser is a convenience only. The printed URL still works.
  }
}

try {
  const { server, baseUrl, config } = await startServer();
  const ai = publicAIStatus(config);
  const ocr = ocrStatus(process.platform);
  console.log('背多分 · 期末周背书本');
  console.log(`首页      ${baseUrl}/`);
  console.log(`专业范围  ${baseUrl}/majors/`);
  console.log(`海马冲刺营 ${baseUrl}/game/`);
  console.log(`极速刷题  ${baseUrl}/lite/`);
  console.log(`笔记工作站 ${baseUrl}/studio/`);
  console.log(`开发文档  ${baseUrl}/docs/`);
  console.log(`AI: ${ai.configured ? '已配置' : '未配置（可选）'} · 本机 OCR: ${ocr === 'windows-ocr' ? 'Windows 可用' : '不可用'}`);
  if (process.env.BEIDUOFEN_NO_OPEN === '1') {
    console.log(`服务已就绪：${baseUrl}/`);
  } else {
    openInBrowser(`${baseUrl}/`);
    console.log('已请求系统浏览器打开首页；若没有自动弹出，请手动复制上面的首页地址。');
  }
  console.log('按 Ctrl+C 停止服务；也可以直接关闭这个窗口。');

  const shutdown = () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500).unref();
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
} catch (error) {
  if (error?.code === 'EADDRINUSE') {
    console.error('端口已被占用。请关闭占用该端口的程序，或设置环境变量 PORT 换一个端口后重新运行：');
    console.error('  $env:PORT=4174; node scripts/start.mjs');
  } else {
    console.error('启动失败：', error?.message || error);
  }
  process.exitCode = 1;
}
