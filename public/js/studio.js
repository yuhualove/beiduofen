// 背多分 · AI 笔记工作站
// Notes, the electronic-pen canvas, the editor and the photo → note panel.

import {
  loadState,
  saveState,
  createNote,
  updateNote,
  updateNoteInk,
  deleteNote,
  getNote,
} from './core/store.js';
import {
  buildAtomCatalog,
  createSession,
  getNoteStats,
  isErrorAtom,
  SESSION_SIZE,
} from './core/engine.js';
import { compileNoteDetailed } from './core/compiler.js';
import { hasActiveScope, scopeLabel, scopedNotes } from './core/majors.js';
import {
  consumeScopeNotice,
  escapeHtml,
  toast,
  openConfirm,
  providerLabel,
  formatDateTime,
  noteColorHex,
  storageWarning,
} from './ui.js';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
const esc = escapeHtml;

const MAX_IMAGES = 6;
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const HIGHLIGHTER_COLOR = '#ffd85a';
const PEN_COLORS = [
  { value: '#17364b', name: '墨蓝' },
  { value: '#d9513f', name: '朱红' },
  { value: '#0b847b', name: '青绿' },
];

const NEW_NOTE_TEMPLATE = [
  '# 新笔记',
  '',
  '## 核心定义',
  '**术语**：用自己的话写清楚它是什么，再补一句它为什么重要。把最该记的关键词用 ==双等号== 圈出来。',
  '',
  '## 易混点',
  '- 要点一：写清楚说明，题目会从「要点一」挖空。',
  '- 要点二：同样一行写一个。',
  '',
  '> 小提示：一行一个「**术语**：解释」，或一组「- 要点：说明」，保存后就会变成填空题和简答题。',
].join('\n');

// ---------------------------------------------------------------------------
// State and small helpers

let state = loadState();
let catalog = buildAtomCatalog(scopedNotes(state));
let selectedNoteId = readHashNoteId();
let editState = null;
let lastCompileInfo = null;
let inkState = { enabled: false, tool: 'highlighter', penColor: PEN_COLORS[0].value };
let saveEditInFlight = false;

function readHashNoteId() {
  const match = /(?:^|[#&])note=([^&]+)/.exec(location.hash);
  if (!match) return null;
  try {
    const id = decodeURIComponent(match[1]);
    return scopedNotes(state).some((note) => note.id === id) ? id : null;
  } catch {
    return null;
  }
}

function syncHash(noteId) {
  const next = noteId
    ? `#note=${encodeURIComponent(noteId)}`
    : `${location.pathname}${location.search}`;
  try {
    history.replaceState(null, '', next);
  } catch {
    // Hash sync is a convenience; storage-backed selection is the source of truth.
  }
}

function refreshCatalog() {
  catalog = buildAtomCatalog(scopedNotes(state));
}

function scopeBarHTML() {
  const active = hasActiveScope(state);
  return `
    <div class="s-scope-bar${active ? ' is-scoped' : ''}" aria-label="复习范围">
      <span class="s-scope-kicker">${active ? '当前复习范围' : '默认范围'}</span>
      <strong class="s-scope-name">${esc(scopeLabel(state))}</strong>
      <a class="s-scope-link" href="/majors/?from=studio">${active ? '换专业 / 科目' : '选专业，只背要考的'} <span aria-hidden="true">→</span></a>
    </div>`;
}

function renderScopeBar() {
  const mount = $('#s-scope-mount');
  if (mount) mount.innerHTML = scopeBarHTML();
}

function currentNote() {
  const note = selectedNoteId ? getNote(state, selectedNoteId) : null;
  if (!note) return null;
  return scopedNotes(state).some((item) => item.id === note.id) ? note : null;
}

function persist() {
  if (!saveState(state)) storageWarning();
}

function currentAiText() {
  return String(editState?.content || '');
}

// ---------------------------------------------------------------------------
// Markdown-lite display (all text is escaped before inline markup is applied)

function formatInline(value) {
  return esc(String(value ?? ''))
    .replace(/==([^=\n]+?)==/g, '<mark>$1</mark>')
    .replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`\n]+?)`/g, '<code>$1</code>');
}

function renderNoteMarkdown(content) {
  const lines = String(content || '').replace(/\r\n?/g, '\n').split('\n');
  let out = '';
  let paragraph = [];
  let quote = [];
  let list = [];
  let listType = null;
  let skippedH1 = false;

  const flushParagraph = () => {
    if (!paragraph.length) return;
    out += `<p>${paragraph.map(formatInline).join('<br>')}</p>`;
    paragraph = [];
  };
  const flushQuote = () => {
    if (!quote.length) return;
    out += `<blockquote class="s-md-quote"><p>${quote.map(formatInline).join('<br>')}</p></blockquote>`;
    quote = [];
  };
  const flushList = () => {
    if (!list.length) return;
    const tag = listType === 'ol' ? 'ol' : 'ul';
    out += `<${tag} class="s-md-list">${list.map((item) => `<li>${formatInline(item)}</li>`).join('')}</${tag}>`;
    list = [];
    listType = null;
  };
  const flushAll = () => {
    flushParagraph();
    flushQuote();
    flushList();
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushAll();
      continue;
    }

    if (!skippedH1 && /^#\s+/.test(line)) {
      flushAll();
      skippedH1 = true;
      continue;
    }

    const heading = /^(#{2,4})\s+(.+)$/.exec(line);
    if (heading) {
      flushAll();
      const level = heading[1].length;
      out += `<h${level} class="s-md-h s-md-h${level}">${formatInline(heading[2].trim())}</h${level}>`;
      continue;
    }

    if (/^(?:-{3,}|\*{3,})$/.test(line)) {
      flushAll();
      out += '<hr class="s-md-hr">';
      continue;
    }

    const quoted = /^>\s?(.*)$/.exec(line);
    if (quoted) {
      flushParagraph();
      flushList();
      quote.push(quoted[1]);
      continue;
    }
    flushQuote();

    const bullet = /^[-*•]\s+(.+)$/.exec(line);
    if (bullet) {
      flushParagraph();
      if (list.length && listType !== 'ul') flushList();
      listType = 'ul';
      list.push(bullet[1]);
      continue;
    }

    const ordered = /^\d+[.、)]\s+(.+)$/.exec(line);
    if (ordered) {
      flushParagraph();
      if (list.length && listType !== 'ol') flushList();
      listType = 'ol';
      list.push(ordered[1]);
      continue;
    }

    flushList();
    paragraph.push(line);
  }
  flushAll();

  return out || '<p class="s-md-empty">正文还没有内容。点「编辑」开始写，或从右边的照片识别一篇。</p>';
}

// ---------------------------------------------------------------------------
// Notes column

function renderNotesColumn() {
  const root = $('#s-notes-col');
  if (!root) return;
  const notes = scopedNotes(state);
  const activeId = editState?.mode === 'new' ? null : selectedNoteId;

  const items = notes.map((note) => {
    const atoms = catalog.byNote.get(note.id) || [];
    const stats = getNoteStats(state, note.id, catalog);
    const inkCount = Array.isArray(note.ink) ? note.ink.length : 0;
    const active = note.id === activeId;
    const meta = [`${atoms.length} 个考点`];
    if (stats.due) meta.push(`${stats.due} 需复习`);
    if (inkCount) meta.push(`${inkCount} 笔批注`);
    return `
      <button type="button" class="s-note-item${active ? ' is-active' : ''}" data-action="select-note" data-note-id="${esc(note.id)}" style="--note-color:${noteColorHex(note.color)}"${active ? ' aria-current="true"' : ''}>
        <span class="s-note-spine" aria-hidden="true"></span>
        <span class="s-note-item-body">
          <span class="s-note-subject">${esc(note.subject || '通识')}</span>
          <strong class="s-note-item-title">${esc(note.title)}</strong>
          <span class="s-note-item-meta">${meta.map((part) => `<span>${esc(part)}</span>`).join('<i aria-hidden="true">·</i>')}</span>
        </span>
        <span class="s-note-arrow" aria-hidden="true">→</span>
      </button>`;
  }).join('');

  root.innerHTML = `
    <div class="s-notes-head">
      <div>
        <p class="s-mini">MY NOTEBOOK</p>
        <h2 class="s-notes-title">笔记本<span class="s-notes-count">${notes.length}</span></h2>
      </div>
      <button type="button" class="s-new-btn" data-action="new-note"><span aria-hidden="true">＋</span> 新建</button>
    </div>
    <div class="s-note-list">
      ${items || `<p class="s-notes-empty">${hasActiveScope(state) ? `「${esc(scopeLabel(state))}」里还没有笔记。可以换一个复习范围，或在右边识别一篇、点「新建」写一篇。` : '还没有笔记。新建一篇，或把照片交给右边，先识别一篇草稿。'}</p>`}
    </div>
    <p class="s-notes-foot">正文和笔迹只存在这台设备上。<a href="/game/#me">导出 / 导入备份</a></p>`;
}

// ---------------------------------------------------------------------------
// Note view

function inkToolbarHTML(note) {
  const enabled = inkState.enabled;
  const off = enabled ? '' : 'disabled';
  const hasInk = Array.isArray(note.ink) && note.ink.length > 0;
  const toolButton = (tool, icon, label) => {
    const selected = inkState.tool === tool;
    return `<button type="button" class="s-tool-btn${selected ? ' is-selected' : ''}" data-action="ink-tool" data-tool="${tool}" aria-pressed="${selected}" ${off}><span aria-hidden="true">${icon}</span>${label}</button>`;
  };
  const colorButtons = PEN_COLORS.map((color) => {
    const selected = inkState.tool === 'pen' && inkState.penColor === color.value;
    return `<button type="button" class="s-color-btn${selected ? ' is-selected' : ''}" data-action="ink-color" data-color="${color.value}" aria-label="细笔颜色：${color.name}" aria-pressed="${selected}" title="细笔 · ${color.name}" ${off}><span class="s-color-dot" style="background:${color.value}"></span></button>`;
  }).join('');
  return `
    <button type="button" class="s-tool-btn s-ink-toggle${enabled ? ' is-on' : ''}" data-action="ink-toggle" aria-pressed="${enabled}"><span aria-hidden="true">✎</span>${enabled ? '完成批注' : '开启批注'}</button>
    <span class="s-tool-sep" aria-hidden="true"></span>
    ${toolButton('highlighter', '▬', '荧光笔')}
    ${toolButton('pen', '✎', '细笔')}
    <span class="s-color-group" role="group" aria-label="细笔颜色">${colorButtons}</span>
    ${toolButton('eraser', '⌫', '橡皮')}
    <span class="s-tool-spacer" aria-hidden="true"></span>
    <button type="button" class="s-tool-btn s-tool-muted" data-action="ink-undo" ${enabled && hasInk ? '' : 'disabled'}>↶ 撤销</button>
    <button type="button" class="s-tool-btn s-tool-muted" data-action="ink-clear" ${enabled && hasInk ? '' : 'disabled'}>清空</button>`;
}

function noteViewHTML(note) {
  const atoms = catalog.byNote.get(note.id) || [];
  const stats = getNoteStats(state, note.id, catalog);
  const ink = Array.isArray(note.ink) ? note.ink : [];
  const errors = atoms.filter((atom) => isErrorAtom(state.progress?.[atom.id])).length;
  const color = noteColorHex(note.color);
  const scheduled = Math.min(SESSION_SIZE, atoms.length);
  const info = lastCompileInfo && lastCompileInfo.noteId === note.id ? lastCompileInfo : null;
  const activeForNote = Boolean(state.activeSession?.noteIds?.includes(note.id));

  let infoHTML = '';
  if (info) {
    const warnings = Array.isArray(info.warnings) ? info.warnings : [];
    infoHTML = `
      <div class="s-inline-banner ${warnings.length ? 'is-warn' : 'is-ok'}" role="status">
        <div class="s-inline-banner-head"><span aria-hidden="true">${warnings.length ? '!' : '✓'}</span><strong>已保存：生成 ${info.count} 个考点</strong></div>
        ${warnings.length
          ? `<p>有 ${warnings.length} 行没有变成题目；想让它们也出题，可以这样改：</p><ul class="s-banner-list">${warnings.slice(0, 4).map((warning) => `<li>${esc(warning)}</li>`).join('')}</ul>${warnings.length > 4 ? `<p>还有 ${warnings.length - 4} 条提示。</p>` : ''}`
          : '<p>保存即完成编译，马上可以开始复习。</p>'}
      </div>`;
  }

  const noAtomsHTML = atoms.length
    ? ''
    : `<div class="s-inline-banner is-warn">
        <div class="s-inline-banner-head"><span aria-hidden="true">!</span><strong>这篇还没有可出的考点</strong></div>
        <p>用「<code>**术语**：解释</code>」或「<code>- 要点：说明</code>」写正文，保存后就能生成题目。</p>
      </div>`;

  return `
    <article class="s-desk-card" data-note-view="${esc(note.id)}">
      <header class="s-note-head">
        <div class="s-note-heading">
          <p class="s-note-crumb"><span class="s-note-dot" style="background:${color}"></span>${esc(note.subject || '通识')}<span class="s-crumb-arrow" aria-hidden="true">/</span>笔记</p>
          <h2 class="s-note-title">${esc(note.title)}</h2>
          <p class="s-note-meta">上次修改 ${esc(formatDateTime(note.updatedAt))} <span class="s-dot-sep" aria-hidden="true">·</span> ${atoms.length} 个考点 <span class="s-dot-sep" aria-hidden="true">·</span> <span data-ink-count>${ink.length} 笔批注</span>${activeForNote ? ' <span class="s-live-pill">有一组待继续</span>' : ''}</p>
        </div>
        <div class="s-note-head-actions">
          <button type="button" class="s-btn s-btn-soft s-btn-small" data-action="edit-note"><span aria-hidden="true">✎</span> 编辑笔记</button>
        </div>
      </header>

      ${infoHTML}
      ${noAtomsHTML}

      <div class="s-start-bar${atoms.length ? '' : ' is-empty'}">
        <div class="s-start-copy">
          <p class="s-mini">READY TO RECALL?</p>
          <strong>${atoms.length ? `这篇已经能出 ${atoms.length} 道题` : '先去编辑正文，才能出题'}</strong>
          <span>一轮最多 10 个题位 · 错题换问法回炉，直到全清。</span>
          <a class="s-text-link s-start-link" href="/game/#wrong">看看全部错题 <span aria-hidden="true">→</span></a>
        </div>
        <div class="s-start-actions">
          <button type="button" class="s-btn s-btn-soft s-btn-small" data-action="start-note-errors" ${errors ? '' : 'disabled'}><span aria-hidden="true">↻</span> ${errors ? `只刷错题 · ${errors}` : '暂无错题'}</button>
          <button type="button" class="s-btn s-btn-coral" data-action="start-note-practice" ${atoms.length ? '' : 'disabled'}>开始这篇的题组${atoms.length ? ` · ${scheduled} 题` : ''} <span aria-hidden="true">→</span></button>
        </div>
      </div>

      <div class="s-paper-tools">
        <div class="s-ink-toolbar" role="toolbar" aria-label="电子笔批注工具">${inkToolbarHTML(note)}</div>
        <p class="s-ink-hint">${inkState.enabled ? '批注已开启：直接在纸面拖动书写。触屏时会接管滚动，写完点“完成批注”。' : '阅读状态下不影响划词和滚动。点“开启批注”，就能用电子笔或鼠标圈出重点。'}</p>
      </div>

      <div class="s-paper-stage${inkState.enabled ? ' is-drawing' : ''}" id="s-paper-stage">
        <article class="s-paper" aria-label="${esc(note.title)} 正文">
          <div class="s-paper-body s-md">${renderNoteMarkdown(note.content)}</div>
        </article>
        <canvas id="s-ink-canvas" class="s-ink-canvas" aria-hidden="true"></canvas>
      </div>

      <footer class="s-note-foot">
        <span>笔迹按纸面比例保存，刷新后仍在；正文重排后不会自动跟着文字移动。</span>
        <button type="button" class="s-text-btn is-danger" data-action="delete-note">删除这篇笔记</button>
      </footer>
    </article>`;
}

// ---------------------------------------------------------------------------
// Editor and empty desk

function editorHTML() {
  const isNew = editState.mode === 'new';
  const subjects = [...new Set(scopedNotes(state).map((note) => String(note.subject || '').trim()).filter(Boolean))];
  const notice = editState.notice;
  const noticeHTML = notice
    ? `<div class="s-source-notice">
        <div class="s-source-notice-head"><span class="s-source-tag">识别草稿</span><strong>${esc(providerLabel(notice.provider))}</strong><span>· 请先校对，再保存</span></div>
        ${(notice.warnings || []).length ? `<ul>${notice.warnings.map((warning) => `<li>${esc(warning)}</li>`).join('')}</ul>` : ''}
      </div>`
    : '';
  return `
    <article class="s-desk-card s-editor" data-edit-mode="${isNew ? 'new' : 'edit'}">
      <header class="s-editor-head">
        <div>
          <p class="s-mini">${isNew ? 'NEW NOTE' : 'EDIT NOTE'}</p>
          <h2 class="s-editor-title">${isNew ? '新建笔记' : '编辑笔记'}</h2>
        </div>
        <span class="s-editor-badge">保存即重新编译考点</span>
      </header>

      ${noticeHTML}

      <label class="s-field">
        <span class="s-field-label">标题</span>
        <input id="s-edit-title" type="text" maxlength="80" autocomplete="off" placeholder="给这篇笔记起个名字" value="${esc(editState.title)}">
      </label>

      <div class="s-edit-row">
        <label class="s-field">
          <span class="s-field-label">学科</span>
          <input id="s-edit-subject" type="text" maxlength="24" autocomplete="off" list="s-subject-list" placeholder="例如：传播学" value="${esc(editState.subject)}">
          <datalist id="s-subject-list">${subjects.map((subject) => `<option value="${esc(subject)}"></option>`).join('')}</datalist>
        </label>
        <div class="s-format-cheat" aria-label="格式小抄">
          <span class="s-format-cheat-title">格式小抄</span>
          <span><code>**术语**：解释</code></span>
          <span><code>- 要点：说明</code></span>
          <span><code>==关键词==</code> 划重点</span>
        </div>
      </div>

      <label class="s-field s-edit-body-field">
        <span class="s-field-label">正文 <span class="s-field-count" id="s-edit-count">${editState.content.length} 字</span></span>
        <textarea id="s-edit-content" rows="18" spellcheck="false" placeholder="把课堂笔记写在这里…">${esc(editState.content)}</textarea>
      </label>
      <p class="s-edit-atom-hint" id="s-edit-atom-hint" role="status"></p>

      <div class="s-edit-actions">
        <button type="button" class="s-btn s-btn-ink" data-action="save-edit">保存并生成考点</button>
        <button type="button" class="s-btn s-btn-ghost" data-action="cancel-edit">取消</button>
        <span class="s-edit-remember">只保存在这台设备 · <kbd>Ctrl</kbd> + <kbd>Enter</kbd> 保存</span>
      </div>
    </article>`;
}

function emptyDeskHTML() {
  return `
    <section class="s-desk-card s-empty-desk">
      <div class="s-empty-art" aria-hidden="true"><span>✎</span><i></i><i></i><i></i></div>
      <p class="s-mini">EMPTY DESK</p>
      <h2 class="s-empty-title">桌面还空着，先放一篇笔记上来。</h2>
      <p class="s-empty-lead">你可以自己起个头，也可以把照片或一段散笔记交给右边，识别成草稿后再慢慢改。</p>
      <button type="button" class="s-btn s-btn-ink" data-action="new-note"><span aria-hidden="true">＋</span> 新建第一篇笔记</button>
    </section>`;
}

function updateEditMeta() {
  if (!editState) return;
  const countEl = $('#s-edit-count');
  if (countEl) countEl.textContent = `${currentAiText().length} 字`;
  const hint = $('#s-edit-atom-hint');
  if (!hint) return;
  const compiled = compileNoteDetailed({ id: editState.noteId || '__draft__', content: currentAiText() });
  const warnings = compiled.warnings.length;
  if (compiled.atoms.length) {
    hint.innerHTML = `<strong>预计可生成 ${compiled.atoms.length} 个考点</strong>${warnings ? `<span> · 另有 ${warnings} 行可能不会被出题，可对照上方小抄调整。</span>` : '<span> · 保存后即可开始题组。</span>'}`;
    hint.classList.add('is-ok');
    hint.classList.remove('is-warn');
  } else {
    hint.innerHTML = '<strong>还没识别到可出题的考点。</strong><span>用「<code>**术语**：解释</code>」或「<code>- 要点：说明</code>」来写，保存后才会生成题目。</span>';
    hint.classList.remove('is-ok');
    hint.classList.add('is-warn');
  }
}

function renderDesk() {
  const root = $('#s-desk');
  if (!root) return;
  teardownInk();
  if (editState) {
    root.innerHTML = editorHTML();
    updateEditMeta();
    return;
  }
  const notes = scopedNotes(state);
  if (!selectedNoteId || !notes.some((note) => note.id === selectedNoteId)) {
    selectedNoteId = notes[0]?.id || null;
  }
  const note = currentNote();
  if (!note) {
    root.innerHTML = emptyDeskHTML();
    return;
  }
  root.innerHTML = noteViewHTML(note);
  setupInkCanvas();
}

function renderAll() {
  if (!editState) {
    const notes = scopedNotes(state);
    if (!selectedNoteId || !notes.some((note) => note.id === selectedNoteId)) {
      selectedNoteId = notes[0]?.id || null;
    }
  }
  renderScopeBar();
  renderNotesColumn();
  renderDesk();
}

// ---------------------------------------------------------------------------
// Electronic-pen canvas
// Vector strokes are stored in normalised [0..1] paper coordinates, with width
// as a fraction of paper width so the drawing follows resizes and zoom.

let inkCanvas = null;
let inkStage = null;
let inkCtx = null;
let inkCssW = 1;
let inkCssH = 1;
let inkResizeObserver = null;
let inkResizeHandler = null;
let activeStroke = null;
let activePointerId = null;

function teardownInk() {
  if (inkResizeObserver) {
    inkResizeObserver.disconnect();
    inkResizeObserver = null;
  }
  if (inkResizeHandler) {
    window.removeEventListener('resize', inkResizeHandler);
    inkResizeHandler = null;
  }
  activeStroke = null;
  activePointerId = null;
  inkCanvas = null;
  inkStage = null;
  inkCtx = null;
}

function setupInkCanvas() {
  inkCanvas = $('#s-ink-canvas');
  inkStage = $('#s-paper-stage');
  if (!inkCanvas || !inkStage) return;
  inkCtx = inkCanvas.getContext('2d');
  if (!inkCtx) return;

  inkResizeHandler = () => resizeInkCanvas();
  window.addEventListener('resize', inkResizeHandler);
  if (typeof ResizeObserver !== 'undefined') {
    inkResizeObserver = new ResizeObserver(() => resizeInkCanvas());
    inkResizeObserver.observe(inkStage);
  }
  inkCanvas.addEventListener('pointerdown', handleInkPointerDown);
  inkCanvas.addEventListener('pointermove', handleInkPointerMove);
  inkCanvas.addEventListener('pointerup', handleInkPointerEnd);
  inkCanvas.addEventListener('pointercancel', handleInkPointerEnd);
  resizeInkCanvas();
}

function resizeInkCanvas() {
  if (!inkCanvas || !inkStage || !inkCtx) return;
  const rect = inkStage.getBoundingClientRect();
  const cssW = Math.max(1, Math.round(rect.width));
  const cssH = Math.max(1, Math.round(rect.height));
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const pixelW = Math.max(1, Math.round(cssW * dpr));
  const pixelH = Math.max(1, Math.round(cssH * dpr));
  if (inkCanvas.width !== pixelW || inkCanvas.height !== pixelH) {
    inkCanvas.width = pixelW;
    inkCanvas.height = pixelH;
  }
  inkCssW = cssW;
  inkCssH = cssH;
  drawInk();
}

function pressureOf(point) {
  const value = Number(point?.[2]);
  if (!Number.isFinite(value) || value <= 0) return 0.5;
  return Math.min(1, Math.max(0.12, value));
}

function drawInkStroke(ctx, stroke) {
  const points = Array.isArray(stroke?.points) ? stroke.points : [];
  if (!points.length) return;
  const tool = stroke.tool || 'pen';
  const base = Math.max(
    tool === 'pen' ? 2.1 : tool === 'highlighter' ? 14 : 18,
    (Number(stroke.width) || 0.006) * inkCssW,
  );
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (tool === 'eraser') {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.globalAlpha = 1;
    ctx.strokeStyle = '#000';
    ctx.fillStyle = '#000';
  } else if (tool === 'highlighter') {
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 0.46;
    ctx.strokeStyle = stroke.color || HIGHLIGHTER_COLOR;
    ctx.fillStyle = stroke.color || HIGHLIGHTER_COLOR;
  } else {
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.strokeStyle = stroke.color || PEN_COLORS[0].value;
    ctx.fillStyle = stroke.color || PEN_COLORS[0].value;
  }

  const widthFor = (point) => {
    if (tool === 'pen') return base * (0.55 + 0.75 * pressureOf(point));
    return base;
  };

  if (points.length === 1) {
    const point = points[0];
    ctx.beginPath();
    ctx.arc(point[0] * inkCssW, point[1] * inkCssH, widthFor(point) / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  if (tool === 'pen') {
    for (let i = 1; i < points.length; i += 1) {
      const previous = points[i - 1];
      const point = points[i];
      ctx.lineWidth = widthFor(point);
      ctx.beginPath();
      ctx.moveTo(previous[0] * inkCssW, previous[1] * inkCssH);
      ctx.lineTo(point[0] * inkCssW, point[1] * inkCssH);
      ctx.stroke();
    }
  } else {
    // One path for highlighter / eraser avoids darker joins at overlapping caps.
    const average = points.reduce((sum, point) => sum + pressureOf(point), 0) / points.length;
    ctx.lineWidth = base * (tool === 'highlighter' ? 0.92 + 0.16 * average : 1);
    ctx.beginPath();
    ctx.moveTo(points[0][0] * inkCssW, points[0][1] * inkCssH);
    for (let i = 1; i < points.length; i += 1) {
      ctx.lineTo(points[i][0] * inkCssW, points[i][1] * inkCssH);
    }
    ctx.stroke();
  }
  ctx.restore();
}

function drawInk() {
  if (!inkCtx || !inkCanvas || !inkStage) return;
  const ctx = inkCtx;
  const scaleX = inkCanvas.width / inkCssW;
  const scaleY = inkCanvas.height / inkCssH;
  ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.clearRect(0, 0, inkCssW, inkCssH);
  const note = currentNote();
  const strokes = Array.isArray(note?.ink) ? note.ink : [];
  for (const stroke of strokes) drawInkStroke(ctx, stroke);
  if (activeStroke) drawInkStroke(ctx, activeStroke);
}

function makeInkPoint(event) {
  const rect = inkStage.getBoundingClientRect();
  const x = rect.width ? Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)) : 0;
  const y = rect.height ? Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)) : 0;
  let pressure = Number(event.pressure);
  if (!Number.isFinite(pressure) || pressure <= 0) pressure = 0.5;
  if (event.pointerType === 'mouse') pressure = 0.5;
  return [
    Math.round(x * 10000) / 10000,
    Math.round(y * 10000) / 10000,
    Math.round(Math.min(1, Math.max(0.12, pressure)) * 100) / 100,
  ];
}

function appendInkEvent(event) {
  if (!activeStroke) return;
  const point = makeInkPoint(event);
  const last = activeStroke.points[activeStroke.points.length - 1];
  if (!last) {
    activeStroke.points.push(point);
    return;
  }
  const dx = (point[0] - last[0]) * inkCssW;
  const dy = (point[1] - last[1]) * inkCssH;
  if (Math.hypot(dx, dy) < 0.85) {
    last[2] = Math.max(last[2], point[2]);
    return;
  }
  if (activeStroke.points.length < 1800) activeStroke.points.push(point);
}

function handleInkPointerDown(event) {
  if (!inkState.enabled || !inkCanvas || !inkCtx) return;
  if (event.pointerType === 'mouse' && event.button !== 0) return;
  if (activePointerId !== null) return;
  event.preventDefault();
  activePointerId = event.pointerId;
  try {
    inkCanvas.setPointerCapture(event.pointerId);
  } catch {
    // Pointer capture is best-effort; regular pointer events still work.
  }
  const tool = inkState.tool;
  activeStroke = {
    tool,
    color: tool === 'highlighter' ? HIGHLIGHTER_COLOR : tool === 'pen' ? inkState.penColor : '#000000',
    width: tool === 'pen' ? 0.0058 : 0.026,
    points: [makeInkPoint(event)],
  };
  drawInk();
}

function handleInkPointerMove(event) {
  if (event.pointerId !== activePointerId || !activeStroke) return;
  event.preventDefault();
  let events = [event];
  if (typeof event.getCoalescedEvents === 'function') {
    const coalesced = event.getCoalescedEvents();
    if (coalesced && coalesced.length) events = coalesced;
  }
  for (const item of events) appendInkEvent(item);
  drawInk();
}

function handleInkPointerEnd(event) {
  if (event.pointerId !== activePointerId) return;
  if (activeStroke) appendInkEvent(event);
  try {
    if (inkCanvas && inkCanvas.hasPointerCapture(event.pointerId)) inkCanvas.releasePointerCapture(event.pointerId);
  } catch {
    // Ignore capture teardown errors.
  }
  const stroke = activeStroke;
  activePointerId = null;
  activeStroke = null;
  if (!stroke || !stroke.points.length) {
    drawInk();
    return;
  }
  const note = currentNote();
  if (!note) {
    drawInk();
    return;
  }
  updateNoteInk(state, note.id, [...(note.ink || []), stroke], Date.now());
  persist();
  drawInk();
  syncInkControls();
  syncInkMeta(note);
  renderNotesColumn();
}

function syncInkControls() {
  const note = currentNote();
  const disabled = !inkState.enabled || !(note?.ink?.length > 0);
  $$('[data-action="ink-undo"], [data-action="ink-clear"]').forEach((button) => {
    button.disabled = disabled;
  });
}

function syncInkMeta(note) {
  const el = $('[data-ink-count]');
  if (el) el.textContent = `${Array.isArray(note?.ink) ? note.ink.length : 0} 笔批注`;
}

function handleInkUndo() {
  const note = currentNote();
  if (!inkState.enabled || !note || !Array.isArray(note.ink) || !note.ink.length) return;
  updateNoteInk(state, note.id, note.ink.slice(0, -1), Date.now());
  persist();
  drawInk();
  syncInkControls();
  syncInkMeta(note);
  renderNotesColumn();
}

async function handleInkClear() {
  const note = currentNote();
  if (!inkState.enabled || !note || !Array.isArray(note.ink) || !note.ink.length) return;
  const confirmed = await openConfirm({
    title: '清空这篇的全部批注？',
    message: '正文不会受影响。清空后不能撤销这一步。',
    confirmText: '清空笔迹',
    cancelText: '留着',
    danger: true,
  });
  if (!confirmed) return;
  updateNoteInk(state, note.id, [], Date.now());
  persist();
  drawInk();
  syncInkControls();
  syncInkMeta(note);
  renderNotesColumn();
  toast('已清空这篇笔记的电子笔批注。', 'info');
}

// ---------------------------------------------------------------------------
// Editing notes

function captureEditOriginal() {
  return { title: editState.title, subject: editState.subject, content: editState.content };
}

function hasEditChanges() {
  if (!editState) return false;
  const original = editState.original || {};
  return editState.title !== original.title
    || editState.subject !== original.subject
    || editState.content !== original.content;
}

async function confirmLeavingEdit() {
  if (!editState || !hasEditChanges()) return true;
  const isNew = editState.mode === 'new';
  return openConfirm({
    title: isNew ? '放弃这篇新笔记？' : '放弃还没保存的修改？',
    message: isNew
      ? '你写下的内容还没有保存，离开后不会保留。'
      : '这篇笔记会保留上一次保存的版本；本次修改不会保留。',
    confirmText: '放弃修改',
    cancelText: '继续编辑',
    danger: true,
  });
}

async function selectNote(noteId) {
  if (!getNote(state, noteId)) return;
  if (editState) {
    const ok = await confirmLeavingEdit();
    if (!ok) return;
    editState = null;
  }
  if (noteId === selectedNoteId || noteId === currentNote()?.id) {
    // Still re-render after a cancelled edit so the view is clean.
    inkState.enabled = false;
    lastCompileInfo = null;
    syncHash(noteId);
    renderAll();
    return;
  }
  selectedNoteId = noteId;
  inkState.enabled = false;
  lastCompileInfo = null;
  syncHash(noteId);
  renderAll();
}

async function beginNewNote() {
  if (editState) {
    const ok = await confirmLeavingEdit();
    if (!ok) return;
    editState = null;
  }
  inkState.enabled = false;
  lastCompileInfo = null;
  const initial = { title: '新笔记', subject: '通识', content: NEW_NOTE_TEMPLATE };
  editState = {
    mode: 'new',
    noteId: null,
    ...initial,
    original: { ...initial },
    notice: null,
  };
  renderAll();
  requestAnimationFrame(() => {
    const input = $('#s-edit-title');
    if (input) {
      input.focus();
      input.select();
    }
  });
}

function beginEdit() {
  if (editState) return;
  const note = currentNote();
  if (!note) return;
  inkState.enabled = false;
  lastCompileInfo = null;
  editState = {
    mode: 'edit',
    noteId: note.id,
    title: note.title,
    subject: note.subject,
    content: note.content,
    original: { title: note.title, subject: note.subject, content: note.content },
    notice: null,
  };
  renderAll();
  requestAnimationFrame(() => {
    const textarea = $('#s-edit-content');
    if (textarea) {
      textarea.focus({ preventScroll: true });
      textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    }
  });
}

async function cancelEdit() {
  if (!editState) return;
  const ok = await confirmLeavingEdit();
  if (!ok) return;
  editState = null;
  renderAll();
}

async function saveEdit() {
  if (!editState || saveEditInFlight) return;
  const title = String(editState.title || '').trim().slice(0, 80) || '未命名笔记';
  const subject = String(editState.subject || '').trim().slice(0, 24) || '通识';
  const content = String(editState.content || '').replace(/\r\n?/g, '\n');
  if (!content.trim()) {
    toast('正文还空着，先写一点能出题的内容吧。', 'error');
    $('#s-edit-content')?.focus();
    return;
  }

  const draftId = editState.noteId || '__draft__';
  const preview = compileNoteDetailed({ id: draftId, content });
  if (!preview.atoms.length) {
    saveEditInFlight = true;
    let proceed = false;
    try {
      proceed = await openConfirm({
        title: '这篇还没有可出的考点',
        message: '当前正文没有识别到明确考点。仍要保存吗？\n\n写成「**术语**：解释」或「- 要点：说明」最容易被出题。',
        confirmText: '仍然保存',
        cancelText: '回去再改',
      });
    } finally {
      saveEditInFlight = false;
    }
    if (!proceed) return;
  }

  saveEditInFlight = true;
  try {
    const mode = editState.mode;
    const editingNoteId = editState.noteId;
    const oldIds = new Set();
    if (mode === 'edit') {
      for (const atom of catalog.byNote.get(editingNoteId) || []) oldIds.add(atom.id);
    }
    const now = Date.now();
    let note;
    if (mode === 'new') {
      note = createNote(state, { title, subject, content }, now);
      selectedNoteId = note.id;
      syncHash(note.id);
    } else {
      note = updateNote(state, editingNoteId, { title, subject, content }, now);
      if (!note) {
        toast('这篇笔记已经不在了，可能已被删除。', 'error');
        editState = null;
        renderAll();
        return;
      }
    }

    refreshCatalog();
    const outOfScope = !scopedNotes(state).some((item) => item.id === note.id);
    for (const id of oldIds) {
      if (!catalog.byId.has(id)) delete state.progress[id];
    }

    let sessionCleared = false;
    if (state.activeSession) {
      const allAlive = (state.activeSession.slots || []).every((slot) => catalog.byId.has(slot.atomId));
      if (!allAlive) {
        state.activeSession = null;
        sessionCleared = true;
      }
    }

    const detailed = compileNoteDetailed(note);
    lastCompileInfo = { noteId: note.id, count: detailed.atoms.length, warnings: detailed.warnings, at: now };
    editState = null;
    inkState.enabled = false;
    persist();
    renderAll();

    const warningNote = detailed.warnings.length ? `，另有 ${detailed.warnings.length} 行没有变成题目` : '';
    toast(`已保存：生成了 ${detailed.atoms.length} 个考点${warningNote}。`, detailed.warnings.length ? 'info' : 'success', 4200);
    if (outOfScope) {
      toast('已保存，但所选学科不在当前复习范围里，所以这篇暂时不显示；去「换专业 / 科目」把它加回来。', 'info', 5600);
    }
    if (sessionCleared) {
      toast('正文改动让进行中的题组失效，已放下这一组；已经获得的 XP 会保留。', 'info', 5200);
    }
  } finally {
    saveEditInFlight = false;
  }
}

async function deleteCurrentNote() {
  const note = currentNote();
  if (!note || editState) return;
  const confirmed = await openConfirm({
    title: `删除「${note.title}」？`,
    message: '正文、电子笔笔迹和这一篇的复习进度会一起移除；已经获得的 XP 不会扣回。',
    confirmText: '删除笔记',
    cancelText: '留着',
    danger: true,
  });
  if (!confirmed) return;
  const wasInSession = Boolean(state.activeSession?.noteIds?.includes(note.id));
  const beforeDelete = scopedNotes(state);
  const index = beforeDelete.findIndex((item) => item.id === note.id);
  deleteNote(state, note.id);
  refreshCatalog();
  if (selectedNoteId === note.id) {
    const remaining = scopedNotes(state);
    selectedNoteId = remaining[Math.min(Math.max(index, 0), remaining.length - 1)]?.id || null;
    syncHash(selectedNoteId);
  }
  inkState.enabled = false;
  lastCompileInfo = null;
  persist();
  renderAll();
  toast(wasInSession ? '笔记已删除；引用它的一组已放下（已获得的 XP 保留）。' : '笔记已删除。', 'info', 4200);
}

// ---------------------------------------------------------------------------
// Starting a game group from this note

async function startNotePractice(mode) {
  if (editState) {
    toast('先保存或取消编辑，再开始复习。', 'info');
    return;
  }
  refreshCatalog();
  const note = currentNote();
  if (!note) return;
  const atoms = catalog.byNote.get(note.id) || [];
  if (!atoms.length) {
    toast('这篇笔记还没有可出的考点，先编辑正文并保存。', 'error');
    return;
  }
  if (mode === 'errors') {
    const errorCount = atoms.filter((atom) => isErrorAtom(state.progress?.[atom.id])).length;
    if (!errorCount) {
      toast('这一篇暂时没有错题，先去刷一组正常的吧。', 'success');
      return;
    }
  }

  if (state.activeSession) {
    const confirmed = await openConfirm({
      title: '你还有一组没做完',
      message: '开始这一篇的新题组，会放下当前还没收工的那一组；已经获得的 XP 会保留。',
      confirmText: '开始新题组',
      cancelText: '先不开始',
    });
    if (!confirmed) return;
  }

  let session;
  try {
    session = createSession({
      state,
      catalog,
      noteIds: [note.id],
      mode,
      limit: SESSION_SIZE,
      now: Date.now(),
      title: mode === 'errors'
        ? `${note.subject || note.title} · 错题回炉`
        : `${note.subject || note.title} · 专项冲刺`,
    });
  } catch (error) {
    console.error(error);
    toast('没能开始这一组，请再试一次。', 'error');
    return;
  }
  if (!session) {
    toast(mode === 'errors' ? '这一篇暂时没有错题。' : '这一篇还没有可出的考点。', 'error');
    return;
  }
  state.activeSession = session;
  persist();
  window.location.href = '/game/#session';
}

// ---------------------------------------------------------------------------
// Photo → note right panel

let scanStatus = null;
let pendingImages = [];
let scanBusy = null;
let scanError = '';

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('read failed'));
    reader.onload = () => resolve(String(reader.result || ''));
    reader.readAsDataURL(file);
  });
}

function safeFileMime(file) {
  if (ALLOWED_IMAGE_TYPES.has(file.type)) return file.type;
  const name = String(file.name || '').toLowerCase();
  if (name.endsWith('.png')) return 'image/png';
  if (name.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

function formatFileSize(bytes) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function clearScanError() {
  scanError = '';
  const errorEl = $('#s-scan-error');
  if (errorEl) {
    errorEl.hidden = true;
    errorEl.innerHTML = '';
  }
}

function showScanError(message, code = '') {
  scanError = String(message || '请求失败，请稍后再试。');
  const errorEl = $('#s-scan-error');
  if (errorEl) {
    errorEl.hidden = false;
    errorEl.innerHTML = `<strong>这次没有整理成功</strong><p>${esc(scanError)}</p>${code ? `<small>${esc(code)}</small>` : ''}`;
  }
  const live = $('#s-scan-live');
  if (live) live.textContent = '';
}

function setScanBusy(kind) {
  scanBusy = kind || null;
  const scanBtn = $('#s-scan-btn');
  const summarizeBtn = $('#s-summarize-btn');
  const fileInput = $('#s-file-input');
  if (scanBtn) {
    scanBtn.disabled = Boolean(kind);
    scanBtn.classList.toggle('is-busy', kind === 'scan');
    const label = $('.s-btn-text', scanBtn);
    if (label) label.textContent = kind === 'scan' ? '正在识别…' : '识别照片';
  }
  if (summarizeBtn) {
    summarizeBtn.disabled = Boolean(kind);
    summarizeBtn.classList.toggle('is-busy', kind === 'summarize');
    const label = $('.s-btn-text', summarizeBtn);
    if (label) label.textContent = kind === 'summarize' ? '正在整理…' : '整理文字成笔记';
  }
  if (fileInput) fileInput.disabled = Boolean(kind);
  if (kind) {
    const live = $('#s-scan-live');
    if (live) {
      live.textContent = kind === 'scan'
        ? '正在识别照片：本机 OCR 通常只要几秒，AI 视觉整理可能会更久…'
        : '正在整理文字成结构化笔记…';
    }
  }
}

function renderPendingImages() {
  const list = $('#s-file-list');
  if (!list) return;
  if (!pendingImages.length) {
    list.hidden = true;
    list.innerHTML = '';
    return;
  }
  list.hidden = false;
  list.innerHTML = `
    <div class="s-file-head"><span>已选 ${pendingImages.length} / ${MAX_IMAGES} 张</span><button type="button" class="s-text-btn" data-action="clear-images">清空照片</button></div>
    <div class="s-file-grid">
      ${pendingImages.map((image, index) => `
        <div class="s-file-item">
          <img src="${image.dataUrl}" alt="">
          <button type="button" class="s-file-remove" data-action="remove-image" data-index="${index}" aria-label="移除 ${esc(image.name)}" title="移除这张照片">×</button>
          <span class="s-file-name" title="${esc(image.name)}">${esc(image.name)}</span>
        </div>`).join('')}
    </div>`;
}

async function addFiles(fileList) {
  if (scanBusy) return;
  const files = Array.from(fileList || []);
  if (!files.length) return;
  let rejectedType = 0;
  let rejectedSize = 0;
  let rejectedLimit = 0;
  let readFailed = 0;
  let added = 0;

  for (const file of files) {
    const typeOk = ALLOWED_IMAGE_TYPES.has(file.type) || /\.(png|jpe?g|webp)$/i.test(file.name || '');
    if (!typeOk) {
      rejectedType += 1;
      continue;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      rejectedSize += 1;
      continue;
    }
    if (pendingImages.length >= MAX_IMAGES) {
      rejectedLimit += 1;
      continue;
    }
    try {
      const raw = await fileToDataUrl(file);
      const comma = raw.indexOf(',');
      const base64 = comma >= 0 ? raw.slice(comma + 1) : '';
      if (!base64) throw new Error('read failed');
      pendingImages.push({
        name: file.name || '照片',
        size: file.size,
        dataUrl: `data:${safeFileMime(file)};base64,${base64}`,
      });
      added += 1;
    } catch {
      readFailed += 1;
    }
  }

  renderPendingImages();
  if (rejectedType) toast('只支持 PNG / JPG / WebP 图片，其他的已跳过。', 'error');
  if (rejectedSize) toast('有照片超过 6 MB，被跳过了；可以先压缩或裁剪。', 'error');
  if (rejectedLimit) toast('每次最多 6 张照片，多出来的已跳过。', 'info');
  if (readFailed) toast('有照片读不出来，换一张再试试。', 'error');
  if (added) {
    clearScanError();
    const live = $('#s-scan-live');
    if (live) live.textContent = '';
  }
}

function removePendingImage(index) {
  if (!Number.isInteger(index) || index < 0 || index >= pendingImages.length) return;
  pendingImages.splice(index, 1);
  renderPendingImages();
  clearScanError();
}

function resetScanInputs() {
  pendingImages = [];
  renderPendingImages();
  const source = $('#s-source-text');
  if (source) source.value = '';
  const count = $('#s-source-count');
  if (count) count.textContent = '0 字';
  const title = $('#s-scan-title');
  if (title) title.value = '';
}

function handleAiSuccess(kind, data) {
  if (typeof data.text !== 'string' || !data.text.trim()) {
    showScanError('服务没有返回可用的笔记内容，请换一张更清晰的照片或换一段文字再试。');
    return;
  }
  const titleInput = ($('#s-scan-title')?.value || '').trim();
  const headingMatch = /^#\s+(.+)$/m.exec(data.text);
  const heading = headingMatch ? headingMatch[1].replace(/[*=`]/g, '').trim() : '';
  const fallbackTitle = kind === 'scan' ? '照片笔记' : '整理笔记';
  const title = (titleInput || heading || fallbackTitle).slice(0, 80);
  const wasEditing = Boolean(editState);

  const note = createNote(state, {
    title,
    subject: '待归类',
    content: data.text.trim(),
  }, Date.now());
  refreshCatalog();
  persist();
  resetScanInputs();

  if (wasEditing) {
    renderNotesColumn();
    toast('已新建一篇笔记。先保存或取消当前编辑，再从左侧打开它。', 'info', 5000);
    const liveEl = $('#s-scan-live');
    if (liveEl) liveEl.textContent = '识别完成，已新建笔记；你正在编辑另一篇，请先处理当前编辑。';
    return;
  }

  selectedNoteId = note.id;
  syncHash(note.id);
  inkState.enabled = false;
  lastCompileInfo = null;
  editState = {
    mode: 'edit',
    noteId: note.id,
    title: note.title,
    subject: note.subject,
    content: note.content,
    original: { title: note.title, subject: note.subject, content: note.content },
    notice: {
      provider: data.provider || '',
      warnings: Array.isArray(data.warnings) ? data.warnings : [],
    },
  };
  const liveEl = $('#s-scan-live');
  if (liveEl) liveEl.textContent = `整理完成：${providerLabel(data.provider)}。已新建笔记并打开编辑器，请校对后保存。`;
  renderAll();
  toast('已新建笔记并打开编辑器，请校对后保存。', 'success', 4200);
  requestAnimationFrame(() => {
    const desk = $('#s-desk');
    if (desk && typeof desk.scrollIntoView === 'function') {
      const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
      desk.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    }
  });
}

async function doAiRequest(kind, payload) {
  if (scanBusy) return;
  clearScanError();
  setScanBusy(kind);
  try {
    const response = await fetch(kind === 'scan' ? '/api/ai/scan' : '/api/ai/summarize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
    });
    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    if (!response.ok || !data?.ok) {
      const error = new Error(data?.message || `请求失败（HTTP ${response.status}）。`);
      error.code = data?.code || '';
      throw error;
    }
    handleAiSuccess(kind, data);
  } catch (error) {
    let message = error?.message || '请求失败，请稍后再试。';
    if (error instanceof TypeError) {
      message = '连不上本地服务。请确认已运行 npm start，刷新页面后重试；也可以直接在左侧新建笔记手写。';
    }
    showScanError(message, error?.code || '');
    toast(message, 'error', 4800);
  } finally {
    setScanBusy(null);
  }
}

async function submitScan() {
  if (scanBusy) return;
  if (!pendingImages.length) {
    showScanError('先选择至少一张照片（PNG / JPG / WebP），再点“识别照片”。也可以先把文字贴在下面。');
    $('#s-dropzone')?.focus();
    return;
  }
  const payload = { images: pendingImages.map((image) => image.dataUrl) };
  const title = ($('#s-scan-title')?.value || '').trim();
  if (title) payload.title = title.slice(0, 80);
  if ($('#s-prefer-local')?.checked) payload.prefer = 'local';
  await doAiRequest('scan', payload);
}

async function submitSummarize() {
  if (scanBusy) return;
  const text = ($('#s-source-text')?.value || '').trim();
  if (!text) {
    showScanError('先把散笔记贴进上面的文本框，再点“整理文字成笔记”。');
    $('#s-source-text')?.focus();
    return;
  }
  const payload = { text };
  const title = ($('#s-scan-title')?.value || '').trim();
  if (title) payload.title = title.slice(0, 80);
  if ($('#s-prefer-local')?.checked) payload.prefer = 'local';
  await doAiRequest('summarize', payload);
}

function updateScanNote() {
  const noteEl = $('#s-scan-note');
  const badge = $('#s-provider-badge');
  const preferInput = $('#s-prefer-local');
  const preferWrap = preferInput?.closest('.s-check');
  if (!noteEl || !badge) return;

  const ai = scanStatus?.ai || null;
  const hasOcr = scanStatus?.ocr === 'windows-ocr';
  const canPreferLocal = Boolean(ai?.vision || ai?.text);
  if (preferInput) {
    preferInput.disabled = !canPreferLocal;
    if (!canPreferLocal) preferInput.checked = false;
    if (preferWrap) preferWrap.classList.toggle('is-disabled', !canPreferLocal);
  }
  const preferLocal = Boolean(preferInput?.checked);

  let badgeText = '未检测到 AI 或本机 OCR';
  let badgeKind = 'is-none';
  let text = '未检测到可用的 AI 或 Windows OCR。照片识别不可用；你仍可以贴文字做本地格式整理，或直接手写笔记。';

  if (scanStatus) {
    if (ai?.vision) {
      badgeText = 'AI 视觉整理可用';
      badgeKind = 'is-ai';
      text = hasOcr
        ? 'AI 视觉整理已就绪；如果 AI 请求失败，会自动回退到 Windows 本机 OCR。未勾选“仅本机处理”时，照片会发送给你配置的 AI 服务。'
        : 'AI 视觉整理已就绪。未勾选“仅本机处理”时，照片会发送给你配置的 AI 服务；本机没有 Windows OCR，勾选后照片识别会不可用。';
    } else if (hasOcr) {
      badgeText = 'Windows 本机 OCR · 未配置 AI';
      badgeKind = 'is-local';
      text = '当前未配置 AI：照片会交给本机 Windows OCR 识别文字并整理格式，不是生成式总结。想让它做语义总结，可在项目根目录的 <code>.env</code> 里配置 AI（见 <code>.env.example</code>）。';
    } else if (ai?.text) {
      badgeText = '仅 AI 文字整理可用';
      badgeKind = 'is-ai';
      text = '本机没有可用的 Windows OCR；照片识别不可用。你可以把文字贴到下面的文本框，让 AI 文字模型整理成结构化笔记。';
    }
  } else {
    badgeText = '服务状态读取失败';
    badgeKind = 'is-none';
    text = '读取不到本地服务状态。你仍可以手写或用「新建笔记」。请确认服务正在运行，然后刷新页面重试。';
  }

  if (scanStatus && preferLocal) {
    text = hasOcr || ai?.text
      ? `已勾选“仅本机处理”：内容不会发送给 AI。${hasOcr ? '' : '本机没有 Windows OCR，照片识别会失败；请取消勾选或直接整理文字。'}`
      : '已勾选“仅本机处理”，但本机没有 OCR，也没有可用的 AI 文字整理；可以取消勾选重试。';
  }

  badge.textContent = badgeText;
  badge.className = `s-provider-badge ${badgeKind}`;
  noteEl.innerHTML = text;
}

async function loadAiStatus() {
  try {
    const response = await fetch('/api/ai/status', { headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    scanStatus = await response.json();
  } catch {
    scanStatus = null;
  }
  updateScanNote();
}

function initScanPanel() {
  const dropzone = $('#s-dropzone');
  const fileInput = $('#s-file-input');
  const scanBtn = $('#s-scan-btn');
  const summarizeBtn = $('#s-summarize-btn');
  const prefer = $('#s-prefer-local');
  const source = $('#s-source-text');
  if (!dropzone || !fileInput || !scanBtn || !summarizeBtn || !source) return;

  dropzone.addEventListener('click', (event) => {
    if (event.target === fileInput || event.target.closest?.('#s-file-input')) return;
    fileInput.click();
  });
  dropzone.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      fileInput.click();
    }
  });
  ['dragenter', 'dragover'].forEach((type) => {
    dropzone.addEventListener(type, (event) => {
      event.preventDefault();
      dropzone.classList.add('is-drag');
    });
  });
  dropzone.addEventListener('dragleave', (event) => {
    if (!dropzone.contains(event.relatedTarget)) dropzone.classList.remove('is-drag');
  });
  dropzone.addEventListener('drop', async (event) => {
    event.preventDefault();
    dropzone.classList.remove('is-drag');
    if (scanBusy) return;
    await addFiles(event.dataTransfer?.files || []);
  });
  fileInput.addEventListener('change', async () => {
    await addFiles(fileInput.files);
    fileInput.value = '';
  });
  scanBtn.addEventListener('click', submitScan);
  summarizeBtn.addEventListener('click', submitSummarize);
  prefer?.addEventListener('change', updateScanNote);
  source.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      submitSummarize();
    }
  });
  loadAiStatus();
}

// ---------------------------------------------------------------------------
// Global input / click / keyboard delegation

async function handleDeskAction(action, element) {
  switch (action) {
    case 'new-note':
      await beginNewNote();
      break;
    case 'select-note':
      await selectNote(element.dataset.noteId || '');
      break;
    case 'edit-note':
      beginEdit();
      break;
    case 'cancel-edit':
      await cancelEdit();
      break;
    case 'save-edit':
      await saveEdit();
      break;
    case 'start-note-practice':
      await startNotePractice('smart');
      break;
    case 'start-note-errors':
      await startNotePractice('errors');
      break;
    case 'delete-note':
      await deleteCurrentNote();
      break;
    case 'ink-toggle':
      inkState.enabled = !inkState.enabled;
      renderDesk();
      break;
    case 'ink-tool':
      inkState.enabled = true;
      inkState.tool = element.dataset.tool || 'highlighter';
      renderDesk();
      break;
    case 'ink-color':
      inkState.enabled = true;
      inkState.tool = 'pen';
      inkState.penColor = element.dataset.color || PEN_COLORS[0].value;
      renderDesk();
      break;
    case 'ink-undo':
      handleInkUndo();
      break;
    case 'ink-clear':
      await handleInkClear();
      break;
    case 'remove-image':
      removePendingImage(Number(element.dataset.index));
      break;
    case 'clear-images':
      if (pendingImages.length) {
        pendingImages = [];
        renderPendingImages();
        clearScanError();
      }
      break;
    default:
      break;
  }
}

async function onDocumentClick(event) {
  const element = event.target.closest?.('[data-action]');
  if (!element || element.disabled) return;
  try {
    await handleDeskAction(element.dataset.action, element);
  } catch (error) {
    console.error(error);
    toast('这一步没有成功，请再试一次。', 'error');
  }
}

function onDocumentInput(event) {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  if (target.id === 's-source-text') {
    const count = $('#s-source-count');
    if (count) count.textContent = `${target.value.length} 字`;
    if (scanError) clearScanError();
    return;
  }
  if (!editState) return;
  if (target.id === 's-edit-title') editState.title = target.value;
  else if (target.id === 's-edit-subject') editState.subject = target.value;
  else if (target.id === 's-edit-content') editState.content = target.value;
  else return;
  updateEditMeta();
}

function onDocumentKeydown(event) {
  if (!editState || !(event.ctrlKey || event.metaKey) || event.key !== 'Enter') return;
  if (!event.target.closest?.('.s-editor')) return;
  event.preventDefault();
  saveEdit();
}

function onHashChange() {
  if (editState) return;
  const noteId = readHashNoteId();
  if (noteId && noteId !== selectedNoteId) {
    selectedNoteId = noteId;
    inkState.enabled = false;
    lastCompileInfo = null;
    renderAll();
  }
}

function boot() {
  const notes = scopedNotes(state);
  if (!selectedNoteId || !notes.some((note) => note.id === selectedNoteId)) {
    selectedNoteId = notes[0]?.id || null;
  }
  if (selectedNoteId) syncHash(selectedNoteId);
  else if (location.hash) {
    try { history.replaceState(null, '', `${location.pathname}${location.search}`); } catch { /* ignore */ }
  }

  document.addEventListener('click', onDocumentClick);
  document.addEventListener('input', onDocumentInput);
  document.addEventListener('keydown', onDocumentKeydown);
  window.addEventListener('hashchange', onHashChange);
  initScanPanel();
  renderAll();
  consumeScopeNotice();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
