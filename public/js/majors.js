// /majors/ — choose a major, narrow the subject list, then jump into any of the
// three study surfaces with the same local profile.
//
// Core logic lives in core/majors.js. This file owns only DOM and interactions.

import { loadState, saveState } from './core/store.js';
import {
  MAJORS,
  MAJOR_NOTE_BLUEPRINTS,
  PRESET_SUBJECT_NAMES,
  getMajor,
  hasActiveScope,
  scopedNotes,
  scopeLabel,
  setScope,
  clearScope,
} from './core/majors.js';
import { compileNote } from './core/compiler.js';
import {
  escapeHtml,
  toast,
  openConfirm,
  applyMotionPreference,
  storageWarning,
  flashScopeNotice,
  consumeScopeNotice,
} from './ui.js';

const state = loadState();
applyMotionPreference(state);

const TARGETS = {
  game: { label: '海马冲刺营', short: '冲刺营', href: '/game/#today', icon: '🐴' },
  lite: { label: '极速刷题', short: '极速刷题', href: '/lite/', icon: '⚡' },
  studio: { label: '笔记工作站', short: '笔记工坊', href: '/studio/', icon: '🪄' },
};
const TARGET_KEYS = Object.keys(TARGETS);

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

const grid = $('#mj-grid');
const picker = $('#mj-picker');
const pickerInner = $('#mj-picker-inner');
const backdrop = $('#mj-backdrop');
const current = $('#mj-current');
const dock = $('#mj-dock');
const main = $('#mj-main');
const topbar = $('.mj-top');
const mobileQuery = window.matchMedia('(max-width: 1019px)');

const params = new URLSearchParams(window.location.search);
const fromParam = params.get('from');

let selectedTarget = TARGETS[fromParam] ? fromParam : 'game';
let selectedMajorId = null;
let selectedSubjects = new Set();
let sheetOpen = false;

const storedMajor = state.profile?.majorId ? getMajor(state.profile.majorId) : null;
if (storedMajor && Array.isArray(state.profile?.subjects) && state.profile.subjects.length) {
  selectedMajorId = storedMajor.id;
  selectedSubjects = new Set(storedMajor.subjects.map((s) => s.name).filter((name) => state.profile.subjects.includes(name)));
}

function selectedMajor() {
  return getMajor(selectedMajorId);
}

function selectedSubjectNames() {
  const major = selectedMajor();
  if (!major) return [];
  return major.subjects.map((s) => s.name).filter((name) => selectedSubjects.has(name));
}

function destinationFor(key) {
  return (TARGETS[key] || TARGETS.game).href;
}

function atomCountForNote(note) {
  try {
    return compileNote(note).length;
  } catch {
    return 0;
  }
}

/** Number of atoms a subject will have once selected (including not-yet-loaded packs). */
function subjectAtomCount(subjectName) {
  const existing = state.notes.filter((note) => note.subject === subjectName);
  if (existing.length) {
    return existing.reduce((sum, note) => sum + atomCountForNote(note), 0);
  }
  const blueprint = MAJOR_NOTE_BLUEPRINTS.find((note) => note.subject === subjectName);
  if (!blueprint) return 0;
  const loaded = MAJORS.some((major) => state.majorsLoaded.includes(major.id)
    && major.subjects.some((subject) => subject.name === subjectName));
  // If the pack was loaded before and the user deleted the note, do not promise it back.
  return loaded ? 0 : atomCountForNote(blueprint);
}

function majorAtomCount(major) {
  return major.subjects.reduce((sum, subject) => sum + subjectAtomCount(subject.name), 0);
}

function customNotesCount() {
  return state.notes.filter((note) => !PRESET_SUBJECT_NAMES.has(note.subject)).length;
}

function normalizedMajor(major) {
  return major.subjects.filter((subject) => selectedSubjects.has(subject.name));
}

/* -------------------------------------------------------------------------- */
/* Rendering                                                                  */
/* -------------------------------------------------------------------------- */

function renderGrid() {
  grid.innerHTML = MAJORS.map((major) => {
    const selected = major.id === selectedMajorId;
    const count = majorAtomCount(major);
    return [
      `<button type="button" class="mj-major mj-tone-${major.tone}${selected ? ' is-selected' : ''}" data-major-id="${major.id}" aria-pressed="${selected}">`,
      '  <span class="mj-major-top">',
      `    <span class="mj-major-icon" aria-hidden="true">${major.icon}</span>`,
      `    <span class="mj-major-name">${escapeHtml(major.name)}</span>`,
      '    <span class="mj-major-check" aria-hidden="true">✓</span>',
      '  </span>',
      `  <span class="mj-major-blurb">${escapeHtml(major.blurb)}</span>`,
      `  <span class="mj-major-chips">${major.subjects.map((s) => `<span>${escapeHtml(s.name)}</span>`).join('')}</span>`,
      `  <span class="mj-major-meta"><span>${major.subjects.length} 门科目 · ${count} 个考点</span><span class="mj-major-go">${selected ? '已选 · 调整科目' : '就选这个'}<span aria-hidden="true"> →</span></span></span>`,
      '</button>',
    ].join('\n');
  }).join('\n');
  // Keep this live node in sync for screen-reader summaries.
  const countNode = $('#mj-major-count');
  if (countNode) countNode.textContent = selectedMajorId ? '已选 1 个方向' : `${MAJORS.length} 个方向`;
}

function renderCurrent() {
  if (!hasActiveScope(state)) {
    current.innerHTML = '';
    return;
  }
  const label = scopeLabel(state);
  const count = scopedNotes(state).length;
  current.innerHTML = [
    '<div class="mj-current-card">',
    '  <span class="mj-current-dot" aria-hidden="true"></span>',
    '  <div class="mj-current-copy">',
    '    <span class="mj-current-kicker">当前复习范围</span>',
    `    <strong>${escapeHtml(label)}</strong>`,
    `    <small>现在可见 ${count} 篇笔记；三个学习台已同步，自建笔记始终保留。</small>`,
    '  </div>',
    '  <button class="mj-current-edit" type="button" data-action="edit-scope">调整范围</button>',
    '</div>',
  ].join('\n');
}

function pickerEmptyHTML() {
  return [
    '<div class="mj-picker-empty">',
    '  <span class="mj-empty-art" aria-hidden="true">🧭</span>',
    '  <p class="mj-sec-kicker">STEP TWO · 选科目</p>',
    '  <h2 id="mj-picker-title" tabindex="-1">选一个专业，<br>下一步再挑科目。</h2>',
    '  <p class="mj-empty-copy">不用怕选错：范围随时能换，换范围不会删掉笔记、XP 或错题。</p>',
    '  <div class="mj-empty-note"><span aria-hidden="true">🐴</span><p>没想好？也可以先不设范围，用那 3 篇示例笔记直接开始。</p></div>',
    '  <button class="mj-textbtn" type="button" data-action="skip">先不设范围，看全部示例 →</button>',
    '</div>',
  ].join('\n');
}

function renderPicker() {
  const major = selectedMajor();
  if (!major) {
    pickerInner.innerHTML = pickerEmptyHTML();
    return;
  }

  const picked = normalizedMajor(major);
  const pickedCount = picked.length;
  const atomTotal = picked.reduce((sum, subject) => sum + subjectAtomCount(subject.name), 0);
  const customCount = customNotesCount();
  const allSelected = pickedCount === major.subjects.length;

  const subjectsHTML = major.subjects.map((subject) => {
    const checked = selectedSubjects.has(subject.name);
    const exists = state.notes.some((note) => note.subject === subject.name);
    const count = subjectAtomCount(subject.name);
    const hint = exists ? `${count} 个考点` : count ? `${count} 个考点 · 选择后自动载入` : '暂无笔记';
    return [
      `<label class="mj-subject${checked ? ' is-checked' : ''}">`,
      `  <input type="checkbox" name="mj-subjects" value="${escapeHtml(subject.name)}"${checked ? ' checked' : ''}>`,
      '  <span class="mj-subject-box" aria-hidden="true"><span>✓</span></span>',
      '  <span class="mj-subject-copy">',
      `    <strong>${escapeHtml(subject.name)}</strong>`,
      `    <small>${escapeHtml(subject.tagline)} · ${hint}</small>`,
      '  </span>',
      '</label>',
    ].join('\n');
  }).join('\n');

  const targetHTML = TARGET_KEYS.map((key) => {
    const target = TARGETS[key];
    const on = key === selectedTarget;
    return `<button type="button" class="mj-dest-btn${on ? ' is-selected' : ''}" data-target="${key}" aria-pressed="${on}"><span aria-hidden="true">${target.icon}</span>${escapeHtml(target.label)}</button>`;
  }).join('\n');

  pickerInner.innerHTML = [
    '<div class="mj-picker-top">',
    '  <div>',
    '    <p class="mj-sec-kicker">STEP TWO · 选科目</p>',
    '    <h2 id="mj-picker-title" tabindex="-1">这次，背哪几门？</h2>',
    '  </div>',
    '  <button class="mj-close" type="button" data-action="close-picker" aria-label="收起科目选择">×</button>',
    '</div>',
    `<div class="mj-chosen mj-tone-${major.tone}">`,
    `  <span class="mj-chosen-icon" aria-hidden="true">${major.icon}</span>`,
    '  <div>',
    `    <strong>${escapeHtml(major.name)}</strong>`,
    `    <p>${escapeHtml(major.blurb)}</p>`,
    '  </div>',
    '</div>',
    '<div class="mj-pickbar">',
    '  <span>勾选要考的科目</span>',
    '  <div class="mj-pickbar-actions">',
    `    <button type="button" data-action="pick-all"${allSelected ? ' disabled' : ''}>全选</button>`,
    `    <button type="button" data-action="pick-none"${pickedCount === 0 ? ' disabled' : ''}>清空</button>`,
    '  </div>',
    '</div>',
    `<div class="mj-subject-list" role="group" aria-label="要背的科目">${subjectsHTML}</div>`,
    '<div class="mj-picksum">',
    `  <p>已选 <strong id="mj-picked-count">${pickedCount}</strong> 门 · 共 <strong id="mj-picked-atoms">${atomTotal}</strong> 个考点</p>`,
    customCount ? `  <small>另有 ${customCount} 篇自建 / 待归类笔记始终显示，不会被范围藏起来。</small>` : '',
    '</div>',
    '<div class="mj-dest">',
    '  <span class="mj-dest-label">选好之后，去哪里开始？</span>',
    `  <div class="mj-dest-options" role="group" aria-label="学习台选择">${targetHTML}</div>`,
    '</div>',
    '<button class="mj-go" id="mj-go" type="button" data-action="commit">',
    '  <span id="mj-go-label"></span>',
    '  <span aria-hidden="true">→</span>',
    '</button>',
    `<button class="mj-textbtn" type="button" data-action="skip">${hasActiveScope(state) ? '清除范围，查看全部笔记' : '先不选，直接看全部示例'}</button>`,
    '<p class="mj-picker-foot">范围只影响显示和出题；已拿到的 XP、错题和笔记不会丢。</p>',
  ].filter(Boolean).join('\n');

  updatePickerUI();
}

function updatePickerUI() {
  const major = selectedMajor();
  if (!major) return;

  $$('.mj-subject', picker).forEach((label) => {
    const box = $('input[name="mj-subjects"]', label);
    label.classList.toggle('is-checked', Boolean(box?.checked));
  });

  const count = selectedSubjectNames().length;
  const atoms = selectedSubjectNames().reduce((sum, name) => sum + subjectAtomCount(name), 0);
  const countNode = $('#mj-picked-count', picker);
  const atomsNode = $('#mj-picked-atoms', picker);
  if (countNode) countNode.textContent = String(count);
  if (atomsNode) atomsNode.textContent = String(atoms);

  const allBtn = $('[data-action="pick-all"]', picker);
  const noneBtn = $('[data-action="pick-none"]', picker);
  if (allBtn) allBtn.disabled = count === major.subjects.length;
  if (noneBtn) noneBtn.disabled = count === 0;

  $$('.mj-dest-btn', picker).forEach((btn) => {
    const on = btn.dataset.target === selectedTarget;
    btn.classList.toggle('is-selected', on);
    btn.setAttribute('aria-pressed', String(on));
  });

  const go = $('#mj-go', picker);
  const goLabel = $('#mj-go-label', picker);
  if (go) go.disabled = count === 0;
  if (goLabel) {
    goLabel.textContent = count
      ? `去${TARGETS[selectedTarget].label} · 带这 ${count} 门开背`
      : '先勾至少一门科目';
  }

  const back = $('#mj-back-link');
  if (back) back.href = destinationFor(selectedTarget);

  renderDock();
  updateHeroTicket();
}

function updateHeroTicket() {
  const major = selectedMajor();
  const majorNode = $('#mj-hero-major');
  const subjectsNode = $('#mj-hero-subjects');
  if (!majorNode || !subjectsNode) return;
  if (!major) {
    majorNode.textContent = '还没选专业';
    subjectsNode.textContent = '选好专业，只给你需要的科目出题。';
    return;
  }
  majorNode.textContent = major.name;
  const names = selectedSubjectNames();
  if (!names.length) {
    subjectsNode.textContent = '下一步：勾上你要考的科目。';
  } else {
    subjectsNode.textContent = `已勾 ${names.length} 门：${names.map((name) => (name === '中国古代文学' ? '古代文学' : name)).join(' / ')}`;
  }
}

function renderDock() {
  const major = selectedMajor();
  if (!major) {
    dock.innerHTML = '';
    return;
  }
  const count = selectedSubjectNames().length;
  const atoms = selectedSubjectNames().reduce((sum, name) => sum + subjectAtomCount(name), 0);
  dock.innerHTML = [
    '<button type="button" class="mj-dock-main" data-action="open-picker">',
    '  <span class="mj-dock-copy">',
    '    <small>你的复习范围</small>',
    `    <strong>${escapeHtml(major.short)} · ${count ? `${count} 门科目 · ${atoms} 个考点` : '还没选科目'}</strong>`,
    '  </span>',
    `  <span class="mj-dock-cta">${count ? '去选科' : '选科目'}<span aria-hidden="true"> →</span></span>`,
    '</button>',
  ].join('\n');
}

/* -------------------------------------------------------------------------- */
/* Sheet / focus management                                                    */
/* -------------------------------------------------------------------------- */

function syncSheet() {
  const modal = mobileQuery.matches;
  const open = modal && sheetOpen;

  picker.classList.toggle('is-open', open);
  backdrop.hidden = !open;
  document.body.classList.toggle('sheet-open', open);

  if (open) {
    picker.removeAttribute('inert');
    picker.setAttribute('role', 'dialog');
    picker.setAttribute('aria-modal', 'true');
  } else {
    picker.removeAttribute('role');
    picker.removeAttribute('aria-modal');
    if (modal) picker.setAttribute('inert', '');
    else picker.removeAttribute('inert');
  }

  // The picker lives inside <main>. Making all of <main> inert would also
  // disable the open sheet itself, so only the background siblings are muted.
  main.inert = false;
  setSheetBackgroundInert(open);
}

function setSheetBackgroundInert(isInert) {
  const layout = $('.mj-layout', main);
  for (const el of main.children) {
    if (el === layout) continue;
    el.inert = isInert;
  }
  if (layout) {
    for (const el of layout.children) {
      if (el !== picker) el.inert = isInert;
    }
  }
  topbar.inert = isInert;
}

function focusPickerTitle() {
  const heading = $('#mj-picker-title', picker);
  if (heading) heading.focus({ preventScroll: true });
}

function openSheet() {
  if (!selectedMajor()) return;
  if (!mobileQuery.matches) {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    picker.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
    focusPickerTitle();
    return;
  }
  sheetOpen = true;
  syncSheet();
  picker.scrollTop = 0;
  focusPickerTitle();
  requestAnimationFrame(focusPickerTitle);
  window.setTimeout(focusPickerTitle, 60);
}

function closeSheet() {
  if (!sheetOpen) return;
  sheetOpen = false;
  syncSheet();
  const majorBtn = $(`.mj-major[data-major-id="${selectedMajorId}"]`, grid);
  if (majorBtn) requestAnimationFrame(() => majorBtn.focus({ preventScroll: true }));
}

/* -------------------------------------------------------------------------- */
/* State actions                                                              */
/* -------------------------------------------------------------------------- */

function selectMajor(majorId, sourceButton = null) {
  const major = getMajor(majorId);
  if (!major) return;
  if (majorId !== selectedMajorId) {
    selectedMajorId = majorId;
    selectedSubjects = new Set(major.subjects.map((subject) => subject.name));
  }
  renderAll();
  if (mobileQuery.matches) {
    openSheet();
  } else {
    focusPickerTitle();
    if (sourceButton) sourceButton.blur();
  }
}

function pickAllSubjects() {
  $$('input[name="mj-subjects"]', picker).forEach((box) => {
    box.checked = true;
    selectedSubjects.add(box.value);
  });
  updatePickerUI();
}

function pickNoSubjects() {
  $$('input[name="mj-subjects"]', picker).forEach((box) => {
    box.checked = false;
  });
  selectedSubjects.clear();
  updatePickerUI();
}

function setTarget(key) {
  if (!TARGETS[key]) return;
  selectedTarget = key;
  updatePickerUI();
}

function activeSessionWouldDrop(major, subjects) {
  const session = state.activeSession;
  if (!session || session.phase === 'complete' || !Array.isArray(session.noteIds)) return false;
  const allowed = new Set(subjects);
  return session.noteIds.some((id) => {
    const note = state.notes.find((item) => item.id === id);
    return !note || (PRESET_SUBJECT_NAMES.has(note.subject) && !allowed.has(note.subject));
  });
}

function snapshotState() {
  return JSON.stringify(state);
}

function restoreSnapshot(snapshot) {
  const saved = JSON.parse(snapshot);
  Object.keys(state).forEach((key) => delete state[key]);
  Object.assign(state, saved);
}

async function commitSelection() {
  const major = selectedMajor();
  if (!major) return;
  const subjects = selectedSubjectNames();
  if (!subjects.length) {
    toast('至少选一门科目再出发。', 'error');
    return;
  }

  if (activeSessionWouldDrop(major, subjects)) {
    const ok = await openConfirm({
      title: '切换复习范围？',
      message: '你有一组题还没做完。切换后会放下当前题组（已经拿到的 XP 和考点进度会保留），下次需要重新开始一组。',
      confirmText: '切换，保留 XP',
      cancelText: '先不换',
      danger: true,
    });
    if (!ok) return;
  }

  const before = snapshotState();
  let result;
  try {
    result = setScope(state, { majorId: major.id, subjects });
  } catch (error) {
    toast(error.message || '设置范围失败。', 'error');
    return;
  }
  if (!saveState(state)) {
    restoreSnapshot(before);
    renderAll();
    storageWarning();
    return;
  }

  let message = `复习范围已切换到 ${scopeLabel(state)}。`;
  if (result.droppedSession) {
    message = '范围已切换；上一组未完成的题组已放下，已拿到的 XP 和考点进度都还在。';
  } else if (result.archivedSession) {
    message = `范围已切换；上一组已自动收下奖励。现在专注：${scopeLabel(state)}。`;
  } else if (result.addedNoteIds.length) {
    message = `已载入 ${result.addedNoteIds.length} 篇新笔记，开始 ${scopeLabel(state)} 的定向复习。`;
  }
  flashScopeNotice(message, 'success');
  window.location.href = destinationFor(selectedTarget);
}

function skipScope() {
  const hadScope = hasActiveScope(state);
  const before = snapshotState();
  clearScope(state);
  if (!saveState(state)) {
    restoreSnapshot(before);
    renderAll();
    storageWarning();
    return;
  }
  flashScopeNotice(hadScope ? '已清除专业范围，三个学习台现在显示全部笔记。' : '先不设范围：全部示例笔记都能看到。', 'success');
  window.location.href = destinationFor(selectedTarget);
}

function editScope() {
  const major = selectedMajor();
  if (!major) return;
  if (mobileQuery.matches) openSheet();
  else {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    picker.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
    focusPickerTitle();
  }
}

/* -------------------------------------------------------------------------- */
/* Events                                                                      */
/* -------------------------------------------------------------------------- */

function renderAll() {
  renderGrid();
  renderCurrent();
  renderPicker();
  syncSheet();
}

document.addEventListener('click', (event) => {
  const majorBtn = event.target.closest('.mj-major[data-major-id]');
  if (majorBtn) {
    selectMajor(majorBtn.dataset.majorId, majorBtn);
    return;
  }

  const targetBtn = event.target.closest('.mj-dest-btn[data-target]');
  if (targetBtn) {
    setTarget(targetBtn.dataset.target);
    return;
  }

  const actionEl = event.target.closest('[data-action]');
  if (!actionEl) return;
  const action = actionEl.dataset.action;
  if (action === 'close-picker') closeSheet();
  else if (action === 'edit-scope') editScope();
  else if (action === 'open-picker') openSheet();
  else if (action === 'pick-all') pickAllSubjects();
  else if (action === 'pick-none') pickNoSubjects();
  else if (action === 'commit') commitSelection();
  else if (action === 'skip') skipScope();
});

document.addEventListener('change', (event) => {
  if (!event.target.matches('input[name="mj-subjects"]')) return;
  if (event.target.checked) selectedSubjects.add(event.target.value);
  else selectedSubjects.delete(event.target.value);
  updatePickerUI();
});

backdrop.addEventListener('click', closeSheet);

document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || !sheetOpen) return;
  if (document.querySelector('.modal-backdrop')) return;
  event.preventDefault();
  closeSheet();
});

const onViewportChange = () => {
  // Crossing the breakpoint always ends a mobile sheet. On desktop the picker is
  // an ordinary visible column, so no state needs restoring.
  sheetOpen = false;
  syncSheet();
};
if (typeof mobileQuery.addEventListener === 'function') mobileQuery.addEventListener('change', onViewportChange);
else if (typeof mobileQuery.addListener === 'function') mobileQuery.addListener(onViewportChange);

const bottomSkip = $('#mj-skip-bottom');
if (bottomSkip) bottomSkip.addEventListener('click', skipScope);

renderAll();
consumeScopeNotice();
