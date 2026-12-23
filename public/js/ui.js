// Tiny shared UI helpers. No framework, no external dependencies.

import { escapeHtml } from './core/utils.js';

export { escapeHtml };

export function qs(selector, root = document) {
  return root.querySelector(selector);
}

export function qsa(selector, root = document) {
  return Array.from(root.querySelectorAll(selector));
}

let toastTimer = 0;
let toastSequence = 0;

export function toast(message, kind = 'info', ms = 3600) {
  let stack = document.getElementById('toast-stack');
  if (!stack) {
    stack = document.createElement('div');
    stack.id = 'toast-stack';
    stack.className = 'toast-stack';
    stack.setAttribute('aria-live', 'polite');
    stack.setAttribute('aria-atomic', 'false');
    document.body.appendChild(stack);
  }
  const item = document.createElement('div');
  item.className = `toast ${kind}`;
  item.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  item.textContent = message;
  toastSequence += 1;
  item.dataset.toastId = String(toastSequence);
  stack.appendChild(item);
  // Keep the visible stack small.
  while (stack.children.length > 3) stack.firstElementChild.remove();
  const remove = () => {
    if (!item.isConnected) return;
    item.classList.add('leaving');
    setTimeout(() => item.remove(), 220);
  };
  const timer = setTimeout(remove, ms);
  item.addEventListener('click', () => {
    clearTimeout(timer);
    remove();
  });
  toastTimer = timer;
  return item;
}

/** Shared promise-based confirm modal; resolves true only when confirmed. */
export function openConfirm({
  title,
  message = '',
  confirmText = '确定',
  cancelText = '取消',
  danger = false,
} = {}) {
  return new Promise((resolve) => {
    const previousFocus = document.activeElement;
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-labelledby', 'confirm-title');
    backdrop.innerHTML = [
      '<div class="modal-card" role="document">',
      `  <h2 id="confirm-title">${escapeHtml(title || '确认操作')}</h2>`,
      message ? `  <p>${escapeHtml(message).replace(/\n/g, '<br>')}</p>` : '',
      '  <div class="modal-actions">',
      `    <button type="button" class="btn btn-ghost" data-confirm="no">${escapeHtml(cancelText)}</button>`,
      `    <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-confirm="yes">${escapeHtml(confirmText)}</button>`,
      '  </div>',
      '</div>',
    ].join('\n');
    document.body.appendChild(backdrop);
    const confirmButton = backdrop.querySelector('[data-confirm="yes"]');
    const cancelButton = backdrop.querySelector('[data-confirm="no"]');
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      document.removeEventListener('keydown', onKeydown);
      backdrop.remove();
      if (previousFocus && typeof previousFocus.focus === 'function') previousFocus.focus();
      resolve(value);
    };
    const onKeydown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        finish(false);
      }
    };
    backdrop.addEventListener('click', (event) => {
      if (event.target === backdrop) finish(false);
    });
    cancelButton.addEventListener('click', () => finish(false));
    confirmButton.addEventListener('click', () => finish(true));
    document.addEventListener('keydown', onKeydown);
    (danger ? cancelButton : confirmButton).focus();
  });
}

export function providerLabel(provider) {
  const labels = {
    'ai-vision': 'AI 视觉整理',
    'windows-ocr': 'Windows 本机 OCR · 识别 + 排版',
    'ai-text': 'AI 文字整理',
    'local-format': '本地格式整理 · 未使用 AI',
  };
  return labels[provider] || provider || '未知来源';
}

/** Render a question prompt as escaped HTML with highlighted blanks and soft wraps. */
export function promptToHtml(prompt) {
  return escapeHtml(String(prompt ?? ''))
    .replace(/_{4,}/g, (match) => `<span class="cloze-blank" aria-label="空格">${match}</span>`)
    .replace(/\n/g, '<br>');
}

export function clampPercent(value) {
  return Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
}

export function formatDateTime(ts) {
  try {
    return new Date(ts).toLocaleString('zh-CN', {
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

// ---------------------------------------------------------------------------
// Tiny synthesized feedback sounds (no audio files to ship or fetch).

let audioContext = null;

function tone(ctx, frequency, startOffset, duration, type = 'sine', volume = 0.045) {
  const oscillator = ctx.createOscillator();
  const gain = ctx.createGain();
  const now = ctx.currentTime + startOffset;
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(frequency, now);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(volume, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  oscillator.connect(gain);
  gain.connect(ctx.destination);
  oscillator.start(now);
  oscillator.stop(now + duration + 0.03);
}

/** kind: 'correct' | 'wrong' | 'complete' | 'click'. Safe to call without permission. */
export function playChime(kind, enabled = true) {
  if (!enabled) return;
  try {
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return;
    if (!audioContext) audioContext = new AudioCtor();
    if (audioContext.state === 'suspended') audioContext.resume().catch(() => {});
    const ctx = audioContext;
    if (kind === 'correct') {
      tone(ctx, 660, 0, 0.13, 'sine', 0.04);
      tone(ctx, 880, 0.09, 0.18, 'sine', 0.04);
    } else if (kind === 'wrong') {
      tone(ctx, 240, 0, 0.15, 'triangle', 0.035);
      tone(ctx, 185, 0.11, 0.2, 'triangle', 0.03);
    } else if (kind === 'complete') {
      [523, 659, 784, 1046].forEach((freq, i) => tone(ctx, freq, i * 0.11, 0.25, 'sine', 0.04));
    } else {
      tone(ctx, 520, 0, 0.06, 'sine', 0.025);
    }
  } catch {
    // Audio is decoration only. Ignore browser/device failures.
  }
}

/** Apply the user's motion preference class on <body>. */
export function applyMotionPreference(state) {
  const reduce = Boolean(state?.settings?.reduceMotion);
  document.body.classList.toggle('reduce-motion', reduce);
}

export function storageWarning() {
  toast('本地存储写入失败（可能空间不足或处于无痕模式）。本次操作仍保留在当前页面。', 'error', 5200);
}

export function relTime(ts, now = Date.now()) {
  if (!ts) return '';
  const diff = ts - now;
  const abs = Math.abs(diff);
  const minutes = Math.round(abs / 60000);
  if (minutes < 1) return diff >= 0 ? '马上' : '刚刚';
  if (minutes < 60) return diff >= 0 ? `${minutes} 分钟后` : `${minutes} 分钟前`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return diff >= 0 ? `${hours} 小时后` : `${hours} 小时前`;
  const days = Math.round(hours / 24);
  return diff >= 0 ? `${days} 天后` : `${days} 天前`;
}

export function noteColorHex(color) {
  return {
    coral: '#ff735e',
    teal: '#1aa69a',
    violet: '#7967e8',
    amber: '#f0a52e',
  }[color] || '#ff735e';
}

const SCOPE_NOTICE_KEY = 'beiduofen:scope-notice';

/** Carry a one-shot "range applied" message across a full page navigation. */
export function flashScopeNotice(message, kind = 'success') {
  try {
    sessionStorage.setItem(SCOPE_NOTICE_KEY, JSON.stringify({ message, kind }));
  } catch {
    // Session storage can be blocked in private modes; navigation should still work.
  }
}

/** Show the scope notice left by the major picker, if there is one. */
export function consumeScopeNotice() {
  try {
    const raw = sessionStorage.getItem(SCOPE_NOTICE_KEY);
    if (!raw) return;
    sessionStorage.removeItem(SCOPE_NOTICE_KEY);
    const notice = JSON.parse(raw);
    if (notice && typeof notice.message === 'string') {
      toast(notice.message, notice.kind === 'error' ? 'error' : 'success', 4600);
    }
  } catch {
    // Ignore malformed or unavailable session storage.
  }
}
