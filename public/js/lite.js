// 方案 A · 纯享刷题版：没有关卡、商店和倒计时，只有一组十题和错题回炉。
import {
  buildAtomCatalog,
  createSession,
  getCurrentQuestion,
  getOverallStats,
  getNoteStats,
  getSessionProgress,
  submitAnswer,
  advanceAfterFeedback,
  startRetryRound,
  archiveCompletedSession,
  abandonSession,
  ensureDaily,
} from './core/engine.js';
import { loadState, saveState, STORAGE_KEY } from './core/store.js';
import { hasActiveScope, scopeLabel, scopedNotes } from './core/majors.js';
import {
  applyMotionPreference,
  consumeScopeNotice,
  escapeHtml,
  noteColorHex,
  openConfirm,
  playChime,
  promptToHtml,
  storageWarning,
  toast,
} from './ui.js';

const esc = escapeHtml;
const app = typeof document !== 'undefined' ? document.getElementById('lite-app') : null;

let state = null;
let catalog = null;
let revealedShort = false;
let draft = '';
let focusAfterRender = null;

const WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

function now() {
  return Date.now();
}

function dateLabel(ts) {
  const d = new Date(ts);
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日 · ${WEEKDAYS[d.getDay()]} · 期末周`;
}

function soundOn() {
  return state?.settings?.sound !== false;
}

function reducedMotion() {
  return Boolean(state?.settings?.reduceMotion);
}

function persist() {
  if (!saveState(state)) storageWarning();
}

function resetQuestionState() {
  revealedShort = false;
  draft = '';
}

function scrollToTop() {
  try {
    window.scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' });
  } catch {
    // Scrolling is decoration; never let it break answering.
  }
}

function withLineBreaks(value) {
  return esc(value).replace(/\n/g, '<br>');
}

// ---------------------------------------------------------------- dashboard
function scopeBarHTML() {
  const active = hasActiveScope(state);
  return `
    <div class="lite-scope-bar${active ? ' is-scoped' : ''}" aria-label="复习范围">
      <span class="lite-scope-kicker">${active ? '当前复习范围' : '默认范围'}</span>
      <strong class="lite-scope-name">${esc(scopeLabel(state))}</strong>
      <a class="lite-scope-link" href="/majors/?from=lite">${active ? '换专业 / 科目' : '选专业，只背要考的'} <span aria-hidden="true">→</span></a>
    </div>`;
}

function dashboardHTML(ts) {
  ensureDaily(state, ts);
  refreshCatalog();
  const notes = scopedNotes(state);
  const activeScope = hasActiveScope(state);
  const scopeEmpty = activeScope && notes.length === 0;
  const stats = getOverallStats(state, catalog, ts);
  const total = stats.total;
  const masteryPct = total ? Math.round((stats.mastered / total) * 100) : 0;
  const daily = state.daily || { groupsCompleted: 0 };

  let headline = '今天先背一组。';
  if (total === 0) headline = '今天，先从一篇笔记开始。';
  else if (daily.groupsCompleted > 0) headline = '今天已经开张，再来一组？';
  else if (stats.due > 0) headline = `今天有 ${stats.due} 个到期考点。`;

  let planSub;
  if (total === 0) {
    planSub = scopeEmpty
      ? `「${scopeLabel(state)}」里暂时没有可背的考点。换个范围，或者去笔记工作站写一篇、扫一张照片。`
      : '题库里还没有可背的考点。先去笔记工作站写一篇，回来就能出题。';
  } else if (stats.due > 0) {
    planSub = `有 ${stats.due} 个考点到复习时间了。一次最多 10 题；答错的只回炉错题，直到这个组全部清空。`;
  } else {
    planSub = '直接从题库里挑一组。答错不要紧——只看错题、换个问法再来一轮，直到这组全对。';
  }

  const cta = total === 0
    ? scopeEmpty
      ? '<a class="btn btn-primary lite-primary" href="/majors/?from=lite"><span>换个复习范围</span><span class="arrow" aria-hidden="true">→</span></a>'
      : '<a class="btn btn-primary lite-primary" href="/studio/#scan"><span>去添加一篇笔记</span><span class="arrow" aria-hidden="true">→</span></a>'
    : '<button type="button" class="btn btn-primary lite-primary" data-action="start-smart"><span>开始一组</span><span class="arrow" aria-hidden="true">→</span></button>';

  const footnote = total === 0
    ? '支持扫描照片、手打或粘贴。没有头绪？到笔记工作站点“载入示例”。'
    : '一组最多 10 题 · 错了只重练错题 · 这组全对才算收工';

  let notesBody = '';
  if (notes.length === 0) {
    notesBody = `
      <div class="lite-empty">
        <h3>${activeScope ? '当前范围里还没有笔记' : '笔记还是空的'}</h3>
        <p>${activeScope ? `「${esc(scopeLabel(state))}」里还没有笔记。先换个专业 / 科目，或者去笔记工作站写一篇、扫一张照片。` : '去笔记工作站扫一张照片、写一段文字，或者贴上一篇现成的笔记。'}</p>
        <div class="lite-empty-actions">
          ${activeScope ? '<a class="btn btn-small" href="/majors/?from=lite">换个复习范围</a>' : ''}
          <a class="btn btn-primary btn-small" href="/studio/#scan">去添加笔记</a>
        </div>
      </div>`;
  } else if (total === 0) {
    notesBody = `
      <div class="lite-empty">
        <h3>这些笔记还没提炼出考点</h3>
        <p>给笔记里的术语补上“：解释”，或者写几条“1. 要点”列表，系统就能自动出题。</p>
        <a class="btn btn-primary btn-small" href="/studio/">去工作台整理</a>
      </div>`;
  } else {
    const rows = notes.map((note) => {
      const atoms = catalog.byNote.get(note.id) || [];
      const ns = getNoteStats(state, note.id, catalog, ts);
      let descriptor;
      if (!atoms.length) descriptor = '暂无可背考点';
      else if (ns.errors > 0) descriptor = `${atoms.length} 个考点 · ${ns.errors} 道错题待回炉`;
      else if (ns.due > 0) descriptor = `${atoms.length} 个考点 · ${ns.due} 个到期`;
      else if (ns.newCount > 0) descriptor = `${atoms.length} 个考点 · ${ns.newCount} 个新考点`;
      else if (ns.mastered === atoms.length) descriptor = `${atoms.length} 个考点 · 全部掌握`;
      else descriptor = `${atoms.length} 个考点 · 正在巩固`;
      const disabled = atoms.length === 0 ? ' disabled' : '';
      const buttonLabel = atoms.length === 0 ? '暂无考点' : '背这科';
      return `
        <div class="note-row">
          <span class="note-dot" style="--note-color:${noteColorHex(note.color)}" aria-hidden="true"></span>
          <div class="note-info">
            <h3>${esc(note.title || '未命名笔记')}</h3>
            <p>${esc(note.subject || '未分类')} · ${esc(descriptor)}</p>
          </div>
          <button type="button" class="btn btn-ghost btn-small" data-action="start-note" data-note-id="${esc(note.id)}"${disabled}>${buttonLabel}</button>
        </div>`;
    }).join('');
    notesBody = `<div class="note-list">${rows}</div>`;
  }

  const errorCard = stats.errors > 0
    ? `
      <section class="lite-side-card" aria-labelledby="error-title">
        <div class="lite-side-top">
          <span class="lite-side-icon" aria-hidden="true">↻</span>
          <div>
            <h2 id="error-title">错题小灶</h2>
            <p>有 ${stats.errors} 个考点还在错题本里。只抽错题，换一种问法把漏洞补上。</p>
          </div>
        </div>
        <button type="button" class="btn btn-gold" data-action="start-errors">单独回炉 <span aria-hidden="true">→</span></button>
      </section>`
    : `
      <section class="lite-side-card is-clear" aria-labelledby="error-title">
        <div class="lite-side-top">
          <span class="lite-side-icon" aria-hidden="true">✓</span>
          <div>
            <h2 id="error-title">错题小灶是空的</h2>
            <p>眼下没有需要回炉的错题。答错的题会自动出现在这里，方便单独收拾。</p>
          </div>
        </div>
      </section>`;

  return `
    ${scopeBarHTML()}
    <section class="lite-intro" aria-labelledby="lite-title">
      <div>
        <p class="lite-date">${esc(dateLabel(ts))}</p>
        <h1 id="lite-title">${esc(headline)}</h1>
        <p>不闯关，不花哨。打开就背，背完就走。</p>
      </div>
      <p class="lite-intro-note">慢一点没关系，记牢才算数。<br>每个题位都要清空，这组才算过。</p>
    </section>

    <div class="lite-layout">
      <div class="lite-col">
        <section class="lite-panel plan-panel" aria-labelledby="plan-title">
          <p class="eyebrow">Today's set</p>
          <h2 id="plan-title">${total > 0 ? '十个题位，一组清空。' : '还差一篇能出题的笔记。'}</h2>
          <p class="plan-sub">${esc(planSub)}</p>
          <div class="lite-stats" aria-label="当前题库统计">
            <div class="lite-stat"><strong>${stats.due}</strong><span>到期要复习</span></div>
            <div class="lite-stat"><strong>${stats.newCount}</strong><span>还没背的新考点</span></div>
            <div class="lite-stat"><strong>${stats.mastered}</strong><span>已掌握</span></div>
          </div>
          ${cta}
          <p class="lite-plan-footnote">${esc(footnote)}</p>
          <div class="lite-mastery">
            <div class="lite-mastery-label"><span>题库掌握度</span><strong>${masteryPct}% · ${stats.mastered} / ${total}</strong></div>
            <div class="lite-mastery-bar" role="progressbar" aria-label="题库掌握度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${masteryPct}">
              <div class="lite-mastery-fill" style="width:${masteryPct}%"></div>
            </div>
          </div>
        </section>

        <section class="lite-panel" aria-labelledby="notes-title">
          <div class="lite-panel-head">
            <h2 id="notes-title">挑一本笔记</h2>
            <span>${notes.length} 本笔记 · ${total} 个考点</span>
          </div>
          ${notesBody}
        </section>
      </div>

      <aside class="lite-col aside" aria-label="复习辅助">
        ${errorCard}
        <section class="lite-panel" aria-labelledby="how-lite-title">
          <div class="lite-panel-head">
            <h2 id="how-lite-title">这一组怎么运转</h2>
            <span>10 题闭环</span>
          </div>
          <ol class="lite-steps">
            <li><strong>先抽一组。</strong>最多 10 个考点，每个考点先占一个题位。</li>
            <li><strong>错了，换个问法再来。</strong>填空写不出，或简答没记住，都会进入“错题回炉”。</li>
            <li><strong>下一轮只考错题。</strong>题量会变少，但要直到这 10 个题位全部清空，才算过关。</li>
            <li><strong>只有本组第一次就答对</strong>，才把记忆盒往上推一格；回炉答对也算清空。</li>
          </ol>
        </section>
      </aside>
    </div>`;
}

// --------------------------------------------------------------- answering
function refreshCatalog() {
  catalog = buildAtomCatalog(scopedNotes(state));
}

function recallBoxHTML() {
  const text = String(draft || '').trim();
  if (!text) return '';
  return `<div class="recall-box"><span>你刚才写下的</span><p>${esc(text).replace(/\n/g, '<br>')}</p></div>`;
}

function questionTopHTML(session, progress) {
  return `
    <div class="lite-session-top">
      <button type="button" class="lite-quit" data-action="exit-session">← 退出本组</button>
      <span class="lite-round-tag">第 ${session.round} 轮 · ${progress.total} 个题位</span>
    </div>
    <div class="lite-progress">
      <div class="lite-progress-label">
        <span>${esc(session.title || '智能混合复习')} · 已清空 ${progress.cleared} / ${progress.total}</span>
        <strong>${progress.percent}%</strong>
      </div>
      <div class="lite-progress-bar" role="progressbar" aria-label="题位清空进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${progress.percent}">
        <div class="lite-progress-fill" style="width:${progress.percent}%"></div>
      </div>
    </div>`;
}

function feedbackHTML(session, question) {
  const last = session.lastAnswer;
  if (!last) return '';
  const variant = question.variant;
  const isShort = variant.type === 'short';
  const response = typeof last.response === 'string' ? last.response : '';

  let head;
  if (last.correct) {
    if (isShort) head = last.wasFirstTry ? `记住了，+${last.xpEarned} XP` : `想起来了，回炉通过 +${last.xpEarned} XP`;
    else head = last.wasFirstTry ? `答对了，+${last.xpEarned} XP` : `回炉答对，+${last.xpEarned} XP`;
  } else {
    head = isShort ? '没记住，这题留下回炉' : '差一点，这题留下回炉';
  }

  let yourWrong = '';
  if (!last.correct && !isShort && response.trim()) {
    yourWrong = `<p class="feedback-answer your-wrong">你写的是：${esc(response)}</p>`;
  }

  let nextLabel;
  if (session.pending.length > 0) nextLabel = '下一题';
  else if (session.retryQueue.length > 0) nextLabel = '查看本轮错题';
  else nextLabel = '收下这一组';

  let note;
  let actionNote = '';
  if (last.correct) {
    note = last.wasFirstTry
      ? '这个题位已清空。第一次就答对，记忆盒会替你把它安排到更晚再复习。'
      : '题位已清空。回炉答对也算数，但只有本组第一次就答对，才会把记忆盒往上推一格。';
  } else {
    note = '已加入本轮错题。下一轮会换一种问法再考你，直到你答对。';
  }

  return `
    <div class="feedback${last.correct ? '' : ' wrong'}" role="status">
      <div class="feedback-head">
        <span class="feedback-icon" aria-hidden="true">${last.correct ? '✓' : '×'}</span>
        <span>${esc(head)}</span>
      </div>
      ${!last.correct && isShort ? recallBoxHTML() : ''}
      ${yourWrong}
      <p class="feedback-answer"><b>${last.correct ? '参考答案' : '正确答案'}：</b>${withLineBreaks(variant.answer || '')}</p>
      <p class="feedback-note">${esc(note)}</p>
      <div class="feedback-actions">
        <button type="button" class="btn btn-primary" data-action="next">${esc(nextLabel)} <span aria-hidden="true">→</span></button>
      </div>
    </div>`;
}

function clozeFormHTML() {
  return `
    <form class="answer-form" data-form="cloze" aria-labelledby="question-prompt" autocomplete="off">
      <label class="sr-only" for="answer-input">填写答案</label>
      <input class="answer-input" id="answer-input" name="answer" type="text" value="${esc(draft)}" placeholder="把空格补上…" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="done" required>
      <button class="btn btn-primary" type="submit">提交答案</button>
    </form>
    <p class="answer-meta">按 Enter 提交 · 写一个词或短语就行，不用写整句。</p>`;
}

function shortDraftFormHTML() {
  return `
    <form class="answer-form answer-form-column" data-form="short-draft" aria-labelledby="question-prompt">
      <label class="sr-only" for="answer-input">写下你的回忆</label>
      <textarea class="answer-input" id="answer-input" name="answer" rows="4" placeholder="写几个关键词或一句自己的话；写不出也可以直接对答案…" autocomplete="off" spellcheck="false">${esc(draft)}</textarea>
      <button class="btn btn-primary" type="submit">对答案</button>
    </form>
    <p class="answer-meta">这题不按字数评分。先尽力回忆，再看参考答案，然后诚实地选“记住了”或“没记住”。</p>`;
}

function shortRevealHTML(session, question) {
  const { variant, slot } = question;
  const points = Array.isArray(variant.keyPoints) ? variant.keyPoints : [];
  const pointsHTML = points.length
    ? `<p class="key-point-label">踩中这些关键词就够了</p>
       <ul class="key-point-list">${points.map((point) => `<li>${esc(point)}</li>`).join('')}</ul>`
    : '';
  const isRetry = slot.attempts > 0;
  const firstLabel = isRetry ? '记住了 · 回炉通过' : '记住了 · 判对';
  const hint = isRetry
    ? '回炉答对 +6 XP，题位清空；但不会把记忆盒往上推。'
    : '第一次就答对 +10 XP；记不清就诚实点“没记住”，下一轮换个问法再来。';
  return `
    ${recallBoxHTML()}
    <div class="short-reveal" role="group" aria-labelledby="reference-title">
      <h3 id="reference-title">参考答案</h3>
      <p class="reference-answer">${withLineBreaks(variant.answer || '')}</p>
      ${pointsHTML}
      <div class="rate-actions">
        <button type="button" class="btn btn-teal" data-action="rate-short" data-rate="got">${firstLabel}</button>
        <button type="button" class="btn" data-action="rate-short" data-rate="almost">没记住 · 进错题</button>
      </div>
      <p class="rate-hint">${esc(hint)}</p>
    </div>`;
}

function brokenSessionHTML() {
  return `
    <section class="lite-session">
      <div class="lite-empty">
        <h3>这一组题需要重开</h3>
        <p>它引用的笔记可能刚被修改或删除了。先退出这一组，再重新抽一组就好。</p>
        <button type="button" class="btn btn-primary btn-small" data-action="exit-session">退出这一组</button>
      </div>
    </section>`;
}

function questionHTML(ts) {
  const session = state.activeSession;
  const progress = getSessionProgress(session);
  const question = getCurrentQuestion(session, catalog);
  if (!question) return brokenSessionHTML();

  const { variant, atom, round } = question;
  const isFeedback = session.phase === 'feedback';
  const isShort = variant.type === 'short';
  const sourceBits = [atom.noteTitle, atom.section].filter(Boolean).map(esc).join(' · ');
  const hint = isShort
    ? '先合上笔记，在脑子里或下面写一遍，再对答案。自评诚实，复习才作数。'
    : '填一个词或短语，不用写整句。';

  let body;
  if (isFeedback) body = feedbackHTML(session, question);
  else if (!isShort) body = clozeFormHTML();
  else if (revealedShort) body = shortRevealHTML(session, question);
  else body = shortDraftFormHTML();

  return `
    <section class="lite-session" aria-label="第 ${round} 轮答题">
      ${questionTopHTML(session, progress)}
      <article class="question-card" aria-labelledby="question-prompt">
        <div class="q-tags">
          <span class="q-type">${esc(variant.label || (isShort ? '简答' : '填空'))}</span>
          <span class="q-source">${sourceBits}</span>
        </div>
        <h2 class="question-prompt" id="question-prompt">${promptToHtml(variant.prompt || '')}</h2>
        <p class="question-hint">${esc(hint)}</p>
        ${body}
      </article>
    </section>`;
}

function roundReportHTML() {
  const session = state.activeSession;
  const progress = getSessionProgress(session);
  const retryAtoms = session.retryQueue
    .map((slotIndex) => catalog.byId.get(session.slots[slotIndex]?.atomId))
    .filter(Boolean);
  const rows = retryAtoms.map((atom, index) => `
    <li class="report-item"><span>${String(index + 1).padStart(2, '0')}</span><div>${esc(atom.title)}</div></li>`).join('');

  return `
    <section class="lite-report" aria-labelledby="round-title">
      <span class="report-kicker">第 ${session.round} 轮 · 本轮小结</span>
      <h1 id="round-title">这轮错了 ${retryAtoms.length} 题，先别急着走。</h1>
      <p class="report-lead">错的题已经单独圈出来了。下一轮只考这些，并且会换一种问法。要直到这 ${progress.total} 个题位全部清空，这一组才算结束。</p>
      <div class="report-progress">
        <span>${progress.cleared} / ${progress.total} 个题位已清空</span>
        <div class="report-progress-bar" role="progressbar" aria-label="题位清空进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${progress.percent}">
          <div class="report-progress-fill" style="width:${progress.percent}%"></div>
        </div>
      </div>
      <ul class="report-list" aria-label="待回炉的考点">${rows}</ul>
      <div class="report-actions">
        <button type="button" class="btn btn-primary" data-action="retry-round">开始错题回炉 <span aria-hidden="true">→</span></button>
        <button type="button" class="btn" data-action="exit-session">先歇会儿</button>
      </div>
    </section>`;
}

function completeHTML() {
  const session = state.activeSession;
  const total = session.slots.length;
  const wrong = session.stats.wrong;
  const kicker = wrong === 0 ? '一组清空 · 一遍过' : '一组清空 · 回炉成功';
  const lead = wrong === 0
    ? `这 ${total} 个考点第一次就全记住了。没有靠蒙，也没有留尾巴。`
    : `卡壳的 ${wrong} 次没有白费。错题换了问法重新答对，${total} 个题位现在全部清空。`;
  const title = wrong === 0 ? '一遍过，漂亮！' : '错题回炉后，十个题位全部清空。';

  return `
    <section class="lite-report lite-complete" aria-labelledby="complete-title">
      <img class="complete-hippo" src="/assets/hippo.svg" alt="小海马冲冲举着高分试卷">
      <span class="report-kicker">${esc(kicker)}</span>
      <h1 id="complete-title">${esc(title)}</h1>
      <p class="complete-lead">${esc(lead)}</p>
      <div class="complete-stats" aria-label="这一组的成绩">
        <div class="complete-stat"><strong>${total}</strong><span>个题位全部清空</span></div>
        <div class="complete-stat"><strong>${session.stats.firstTryCorrect} / ${total}</strong><span>第一次就答对</span></div>
        <div class="complete-stat"><strong>+${session.earnedXP}</strong><span>本轮 XP</span></div>
      </div>
      <div class="report-actions">
        <button type="button" class="btn btn-primary" data-action="again">再背一组 <span aria-hidden="true">→</span></button>
        <button type="button" class="btn" data-action="home">回首页看看</button>
      </div>
    </section>`;
}

function render() {
  if (!app || !state) return;
  const ts = now();
  ensureDaily(state, ts);
  refreshCatalog();
  applyMotionPreference(state);

  let html;
  const session = state.activeSession;
  if (!session) html = dashboardHTML(ts);
  else if (session.phase === 'complete') html = completeHTML();
  else if (session.phase === 'round_complete') html = roundReportHTML();
  else html = questionHTML(ts);

  app.innerHTML = html;
  afterRender();
}

function afterRender() {
  if (!app) return;
  if (focusAfterRender) {
    const target = app.querySelector(focusAfterRender);
    focusAfterRender = null;
    if (target) {
      try {
        target.focus({ preventScroll: true });
      } catch {
        target.focus();
      }
    }
  }
  const feedback = app.querySelector('.feedback');
  if (feedback) {
    try {
      feedback.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
    } catch {
      // ignore old browsers
    }
  }
}

// -------------------------------------------------------------- session ops
function startSession({ mode = 'smart', noteIds = [] } = {}) {
  if (state.activeSession) {
    render();
    return;
  }
  refreshCatalog();
  let session;
  try {
    session = createSession({ state, catalog, noteIds, mode, now: now() });
  } catch (error) {
    toast(error?.message || '暂时不能开始这一组。', 'error');
    return;
  }
  if (!session) {
    toast(
      mode === 'errors'
        ? '错题小灶是空的：眼下没有需要回炉的错题。'
        : hasActiveScope(state)
          ? `当前范围（${scopeLabel(state)}）里还没有可背的考点。换个范围，或者去笔记工作站补充内容。`
          : '还没有可以背的考点。先去笔记工作站添加内容。',
      'info',
    );
    return;
  }
  state.activeSession = session;
  persist();
  resetQuestionState();
  scrollToTop();
  focusAfterRender = '#answer-input';
  render();
}

async function confirmExit() {
  const session = state.activeSession;
  if (!session) {
    render();
    return;
  }
  const isComplete = session.phase === 'complete';
  const ok = await openConfirm({
    title: isComplete ? '回到首页？' : '先到这儿？',
    message: isComplete
      ? '这组已经完成，回到首页后会记入统计。'
      : '这一组还没清空的题位不会算完成；已经答对的考点和拿到的 XP 会保留。',
    confirmText: isComplete ? '回首页' : '退出本组',
    cancelText: isComplete ? '留在这里' : '继续背',
  });
  if (!ok) return;
  const current = state.activeSession;
  if (!current || current.id !== session.id) {
    render();
    return;
  }
  if (current.phase === 'complete') archiveCompletedSession(state, current);
  else abandonSession(state);
  persist();
  resetQuestionState();
  scrollToTop();
  focusAfterRender = null;
  render();
}

function handleNext() {
  const session = state.activeSession;
  if (!session || session.phase !== 'feedback') return;
  const result = advanceAfterFeedback(session, catalog, state, now());
  persist();
  resetQuestionState();
  if (result.phase === 'complete') playChime('complete', soundOn());
  scrollToTop();
  if (result.phase === 'complete') focusAfterRender = '[data-action="again"]';
  else if (result.phase === 'round_complete') focusAfterRender = '[data-action="retry-round"]';
  else focusAfterRender = '#answer-input';
  render();
}

function handleAgain() {
  const session = state.activeSession;
  if (!session || session.phase !== 'complete') {
    render();
    return;
  }
  refreshCatalog();
  archiveCompletedSession(state, session);
  let next = null;
  try {
    next = createSession({ state, catalog, now: now() });
  } catch (error) {
    toast(error?.message || '暂时不能开始新的一组。', 'error');
  }
  state.activeSession = next;
  persist();
  resetQuestionState();
  scrollToTop();
  focusAfterRender = next ? '#answer-input' : null;
  if (!next) toast('题库里暂时没有可背的考点了。去笔记工作站加一点新内容吧。', 'info');
  render();
}

function handleHome() {
  const session = state.activeSession;
  if (session?.phase === 'complete') archiveCompletedSession(state, session);
  else if (session) abandonSession(state);
  persist();
  resetQuestionState();
  scrollToTop();
  focusAfterRender = null;
  render();
}

// ------------------------------------------------------------------ events
async function onClick(event) {
  const button = event.target.closest?.('button[data-action]');
  if (!button || button.disabled) return;
  const action = button.dataset.action;

  if (action === 'start-smart') {
    startSession({ mode: 'smart' });
  } else if (action === 'start-note') {
    const noteId = button.dataset.noteId || '';
    if (!scopedNotes(state).some((note) => note.id === noteId)) {
      toast('这本笔记已经不在了，刷新页面看看。', 'error');
      return;
    }
    startSession({ mode: 'smart', noteIds: [noteId] });
  } else if (action === 'start-errors') {
    startSession({ mode: 'errors' });
  } else if (action === 'exit-session') {
    await confirmExit();
  } else if (action === 'next') {
    handleNext();
  } else if (action === 'retry-round') {
    const session = state.activeSession;
    if (!session || session.phase !== 'round_complete') return;
    startRetryRound(session, catalog, now());
    persist();
    resetQuestionState();
    scrollToTop();
    focusAfterRender = '#answer-input';
    render();
  } else if (action === 'rate-short') {
    const session = state.activeSession;
    const question = getCurrentQuestion(session, catalog);
    if (!session || session.phase !== 'question' || !question || question.variant.type !== 'short' || !revealedShort) return;
    const rate = button.dataset.rate === 'got' ? 'got' : 'almost';
    const last = submitAnswer(session, catalog, rate, state, now());
    persist();
    revealedShort = false;
    playChime(last.correct ? 'correct' : 'wrong', soundOn());
    focusAfterRender = '[data-action="next"]';
    render();
  } else if (action === 'again') {
    handleAgain();
  } else if (action === 'home') {
    handleHome();
  }
}

function onSubmit(event) {
  const form = event.target.closest?.('form[data-form]');
  if (!form) return;
  event.preventDefault();
  const session = state.activeSession;
  if (!session || session.phase !== 'question') return;
  const question = getCurrentQuestion(session, catalog);
  if (!question) {
    render();
    return;
  }

  const formType = form.dataset.form;
  if (formType === 'short-draft' && question.variant.type === 'short') {
    const textarea = form.querySelector('textarea');
    draft = textarea ? textarea.value : draft;
    revealedShort = true;
    focusAfterRender = '[data-action="rate-short"]';
    render();
    return;
  }

  if (formType === 'cloze' && question.variant.type === 'cloze') {
    const input = form.querySelector('input');
    const answer = String(input?.value ?? draft ?? '').trim();
    if (!answer) {
      toast('先写一个词或短语，再提交。', 'info', 2400);
      input?.focus();
      return;
    }
    draft = answer;
    const last = submitAnswer(session, catalog, answer, state, now());
    persist();
    playChime(last.correct ? 'correct' : 'wrong', soundOn());
    focusAfterRender = '[data-action="next"]';
    render();
  }
}

function onInput(event) {
  if (event.target?.id === 'answer-input') draft = event.target.value;
}

function bindEvents() {
  app.addEventListener('click', onClick);
  app.addEventListener('submit', onSubmit);
  app.addEventListener('input', onInput);
}

function boot() {
  state = loadState();
  ensureDaily(state, now());
  refreshCatalog();
  applyMotionPreference(state);
  bindEvents();
  if (state.activeSession?.phase === 'question') focusAfterRender = '#answer-input';
  render();
  consumeScopeNotice();
}

if (app) {
  boot();
  window.addEventListener('storage', (event) => {
    if (event.key !== STORAGE_KEY || !event.newValue) return;
    try {
      state = loadState();
      ensureDaily(state, now());
      refreshCatalog();
      resetQuestionState();
      render();
      consumeScopeNotice();
    } catch {
      // If another tab wrote something unexpected, the local view stays put.
    }
  });
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    try {
      state = loadState();
      ensureDaily(state, now());
      refreshCatalog();
      resetQuestionState();
      render();
      consumeScopeNotice();
    } catch {
      // A stale restored page must never break the current session.
    }
  });
}
