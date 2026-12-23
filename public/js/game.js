// 方案 B · 海马冲刺营：把 10 题闭环装进一个有一点游戏感的小营地。
// 数据、判分、记忆盒全部复用 core/engine.js，和 /lite/ 共享同一份 localStorage。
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
  atomStatus,
  isErrorAtom,
  getLevelInfo,
  getDailyQuests,
  getWeekActivity,
  getAchievements,
  SESSION_SIZE,
} from './core/engine.js';
import {
  loadState,
  saveState,
  exportState,
  importState,
  resetState,
  STORAGE_KEY,
} from './core/store.js';
import { formatDateLabel, formatDuration } from './core/utils.js';
import { hasActiveScope, scopeLabel, scopedNotes } from './core/majors.js';
import {
  applyMotionPreference,
  consumeScopeNotice,
  escapeHtml,
  formatDateTime,
  noteColorHex,
  openConfirm,
  playChime,
  promptToHtml,
  relTime,
  storageWarning,
  toast,
} from './ui.js';

const esc = escapeHtml;
const app = typeof document !== 'undefined' ? document.getElementById('game-app') : null;
const sideEl = typeof document !== 'undefined' ? document.getElementById('g-side') : null;
const mobileTopEl = typeof document !== 'undefined' ? document.getElementById('g-mobile-top') : null;
const mobileNavEl = typeof document !== 'undefined' ? document.getElementById('g-mobile-nav') : null;

const VALID_VIEWS = ['today', 'path', 'wrong', 'me'];
const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const STATUS_META = {
  new: { label: '新考点', icon: '✦' },
  due: { label: '待复习', icon: '↻' },
  learning: { label: '巩固中', icon: '◐' },
  mastered: { label: '已拿下', icon: '✓' },
};
const LEVEL_TITLES = [
  '刚下水的小海马',
  '会冒泡的新同学',
  '记忆热身中',
  '知识冲浪手',
  '海马训练生',
  '长记忆选手',
  '考点收藏家',
  '冲刺大魔王',
  '期末传说',
];

let state = null;
let catalog = null;
let revealedShort = false;
let draft = '';
let combo = 0;
let goalBurst = false;
let focusAfterRender = null;
let focusAtomAfterRender = null;
let focusedAtomId = null;
const trailScroll = new Map();

// ------------------------------------------------------------------ helpers
function now() {
  return Date.now();
}

function soundOn() {
  return state?.settings?.sound !== false;
}

function reducedMotion() {
  return Boolean(state?.settings?.reduceMotion);
}

function withLineBreaks(value) {
  return esc(value).replace(/\n/g, '<br>');
}

function refreshCatalog() {
  catalog = buildAtomCatalog(scopedNotes(state));
  if (focusedAtomId && !catalog.byId.has(focusedAtomId)) focusedAtomId = null;
}

function persist() {
  if (!saveState(state)) storageWarning();
}

function resetQuestionState() {
  revealedShort = false;
  draft = '';
}

function scrollToTop(instant = false) {
  try {
    window.scrollTo({ top: 0, behavior: instant || reducedMotion() ? 'auto' : 'smooth' });
  } catch {
    // Scrolling is decoration; never let it break answering.
  }
}

function clampPercent(value) {
  const n = Number(value) || 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

function greetingForHour(hour) {
  if (hour < 5) return '夜深了';
  if (hour < 11) return '早上好';
  if (hour < 14) return '中午好';
  if (hour < 18) return '下午好';
  return '晚上好';
}

function describeDate(ts) {
  const d = new Date(ts);
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日 · ${WEEKDAYS[d.getDay()]} · 期末周`;
}

function scopeBarHTML() {
  const active = hasActiveScope(state);
  return `
    <div class="g-scope-bar${active ? ' is-scoped' : ''}" aria-label="复习范围">
      <span class="g-scope-kicker">${active ? '当前复习范围' : '默认范围'}</span>
      <strong class="g-scope-name">${esc(scopeLabel(state))}</strong>
      <a class="g-scope-link" href="/majors/?from=game">${active ? '换专业 / 科目' : '选专业，只背要考的'} <span aria-hidden="true">→</span></a>
    </div>`;
}

function noteStats(noteId, ts) {
  return getNoteStats(state, noteId, catalog, ts);
}

// --------------------------------------------------------------- hash views
function requestedView() {
  if (typeof location === 'undefined') return null;
  const raw = String(location.hash || '').replace(/^#\/?/, '').toLowerCase();
  if (raw === 'session') return 'session';
  return VALID_VIEWS.includes(raw) ? raw : null;
}

function getView() {
  const requested = requestedView();
  if (requested === 'session') return state?.activeSession ? 'session' : 'today';
  if (requested) return requested;
  if (state?.activeSession) return 'session';
  return 'today';
}

function navigate(hash) {
  if (typeof location === 'undefined') return;
  if (location.hash === hash) {
    render();
  } else {
    location.hash = hash;
  }
}

function onHashChange() {
  resetQuestionState();
  focusAfterRender = null;
  focusAtomAfterRender = null;
  scrollToTop(true);
  render();
}

// ----------------------------------------------------------------- chrome
function brandMarkHTML() {
  return '<span class="g-brand-mark" aria-hidden="true"><img src="/assets/hippo.svg" alt="" width="46" height="46"></span>';
}

function sidebarHTML(viewName) {
  const stats = getOverallStats(state, catalog, now());
  const activeGroup = viewName === 'session' ? 'today' : viewName;
  const navItem = (id, icon, label, extra = '') => {
    const active = activeGroup === id;
    return `
      <a class="g-nav-link${active ? ' is-active' : ''}" href="#${id}"${active ? ' aria-current="page"' : ''}>
        <span class="g-nav-icon" aria-hidden="true">${icon}</span>
        <span class="g-nav-label">${label}</span>
        ${extra}
      </a>`;
  };
  const daily = state.daily || { xp: 0, goal: 30 };
  const goal = daily.goal || 30;
  const pct = clampPercent(((daily.xp || 0) / goal) * 100);
  const wrongBadge = stats.errors > 0 ? `<span class="g-nav-badge" aria-label="${stats.errors} 道错题">${stats.errors}</span>` : '';
  return `
    <div class="g-side-inner">
      <a class="g-brand" href="#today" aria-label="海马冲刺营 · 回到今天">
        ${brandMarkHTML()}
        <span class="g-brand-copy"><strong>背多分</strong><small>海马冲刺营</small></span>
      </a>

      <nav class="g-nav" aria-label="主导航">
        ${navItem('today', '☀️', '今天')}
        ${navItem('path', '🧭', '学习路径')}
        <a class="g-nav-link" href="/studio/">
          <span class="g-nav-icon" aria-hidden="true">✏️</span>
          <span class="g-nav-label">笔记工坊</span>
          <span class="g-nav-ext" aria-hidden="true">↗</span>
        </a>
        ${navItem('wrong', '🧯', '错题本', wrongBadge)}
        ${navItem('me', '👤', '我的')}
      </nav>

      <div class="g-side-foot">
        <div class="g-side-goal">
          <div class="g-side-goal-top"><span>今日能量</span><strong>${daily.xp || 0} / ${goal} XP</strong></div>
          <div class="g-bar g-bar-ink" role="progressbar" aria-label="今日 XP 目标" aria-valuemin="0" aria-valuemax="${goal}" aria-valuenow="${Math.min(daily.xp || 0, goal)}">
            <span style="width:${pct}%"></span>
          </div>
          <p>${daily.xp >= goal ? '达标啦，火苗稳稳的。' : `还差 ${goal - (daily.xp || 0)} XP 达标。`}</p>
        </div>
        <p class="g-side-motto">每天十分钟，把考点泡进海马体。</p>
        <div class="g-side-links">
          <a href="/docs/">开发文档</a><span aria-hidden="true">·</span><a href="/">全部方案</a>
        </div>
      </div>
    </div>`;
}

function mobileTopHTML() {
  const daily = state.daily || { xp: 0, goal: 30 };
  const goal = daily.goal || 30;
  return `
    <a class="g-mobile-brand" href="#today" aria-label="海马冲刺营 · 回到今天">
      ${brandMarkHTML()}
      <span class="g-brand-copy"><strong>海马冲刺营</strong><small>背多分</small></span>
    </a>
    <div class="g-mobile-chips" aria-label="学习状态">
      <span class="g-chip g-chip-fire" title="连续达标天数">🔥 ${state.user?.streak || 0}</span>
      <span class="g-chip g-chip-bolt" title="今日能量">⚡ ${daily.xp || 0}/${goal}</span>
    </div>`;
}

function mobileNavHTML(viewName) {
  const stats = getOverallStats(state, catalog, now());
  const activeGroup = viewName === 'session' ? 'today' : viewName;
  const item = (id, icon, label, extra = '') => {
    const active = activeGroup === id;
    return `
      <a class="g-mnav-link${active ? ' is-active' : ''}" href="#${id}"${active ? ' aria-current="page"' : ''}>
        <span class="g-mnav-icon" aria-hidden="true">${icon}</span>
        <span class="g-mnav-label">${label}</span>
        ${extra}
      </a>`;
  };
  const badge = stats.errors > 0 ? `<span class="g-mnav-dot" aria-hidden="true"></span>` : '';
  return [
    item('today', '☀️', '今天'),
    item('path', '🧭', '路径'),
    '<a class="g-mnav-link" href="/studio/"><span class="g-mnav-icon" aria-hidden="true">✏️</span><span class="g-mnav-label">工坊</span></a>',
    item('wrong', '🧯', '错题', badge),
    item('me', '👤', '我的'),
  ].join('');
}

function renderChrome(viewName) {
  if (sideEl) sideEl.innerHTML = sidebarHTML(viewName);
  if (mobileTopEl) mobileTopEl.innerHTML = mobileTopHTML();
  if (mobileNavEl) mobileNavEl.innerHTML = mobileNavHTML(viewName);
}

// -------------------------------------------------------------- home view
function mascotQuote() {
  const active = state.activeSession;
  const daily = state.daily || { xp: 0, goal: 30 };
  const goal = daily.goal || 30;
  const missing = Math.max(0, goal - (daily.xp || 0));
  if (active && active.phase !== 'complete') return '上一组还停在半路，海马体在等你回来。';
  if (active && active.phase === 'complete') return '这一组已经通关，快把奖励收下吧！';
  if (missing <= 0) return '今日目标已达成，火苗稳稳的。想多练就再来一组。';
  if (missing <= 10 && (daily.xp || 0) > 0) return `还差 ${missing} XP 就达标，一题就到！`;
  if (daily.groupsCompleted > 0) return '今天已经开张啦，按自己的节奏再巩固一下。';
  if ((daily.xp || 0) > 0) return `已经攒了 ${daily.xp} XP，再来一题就能达标。`;
  return '第一次就答对，记忆盒会往上走一格；答错也不要紧，换个问法再来。';
}

function homeQuestListHTML() {
  const quests = getDailyQuests(state);
  const done = quests.filter((q) => q.done).length;
  const rows = quests.map((q) => {
    const pct = clampPercent((q.current / q.target) * 100);
    return `
      <li class="g-quest${q.done ? ' is-done' : ''}">
        <span class="g-quest-icon" aria-hidden="true">${esc(q.icon)}</span>
        <div class="g-quest-body">
          <div class="g-quest-head">
            <strong>${esc(q.title)}</strong>
            <span class="g-quest-count">${q.done ? '✓ 完成' : `${q.current} / ${q.target}`}</span>
          </div>
          <div class="g-bar g-bar-lime" role="progressbar" aria-label="${esc(q.title)}" aria-valuemin="0" aria-valuemax="${q.target}" aria-valuenow="${Math.min(q.current, q.target)}">
            <span style="width:${pct}%"></span>
          </div>
        </div>
      </li>`;
  }).join('');
  return `
    <section class="g-card g-quests" aria-labelledby="g-quest-title">
      <div class="g-card-head">
        <div>
          <h2 id="g-quest-title">每日三连</h2>
          <p class="g-card-sub">今天的小目标，做完就算赢。</p>
        </div>
        <span class="g-count-pill">${done} / ${quests.length} 完成</span>
      </div>
      <ul class="g-quest-list">${rows}</ul>
    </section>`;
}

function homeWeekHTML() {
  const week = getWeekActivity(state, now());
  const goal = state.daily?.goal || 30;
  const totalXP = week.reduce((sum, d) => sum + (Number(d.xp) || 0), 0);
  const metDays = week.filter((d) => d.met).length;
  const maxValue = Math.max(goal, ...week.map((d) => Number(d.xp) || 0), 1) * 1.15;
  const goalTop = 2 + 24 + (1 - goal / maxValue) * 122;
  const label = week.map((d) => `${d.label} ${d.xp} XP${d.met ? '，已达标' : ''}`).join('；');
  const bars = week.map((d) => {
    const pct = Math.min(100, (Number(d.xp) || 0) / maxValue * 100);
    const h = d.xp > 0 ? Math.max(5, Math.round(pct)) : 0;
    const classes = ['g-week-col'];
    if (d.met) classes.push('is-met');
    if (d.label === '今天') classes.push('is-today');
    return `
      <div class="${classes.join(' ')}">
        <span class="g-week-val${d.xp === 0 ? ' is-zero' : ''}">${Number(d.xp) || 0}</span>
        <span class="g-week-barwrap"><span class="g-week-bar" style="height:${h}%"></span></span>
        <span class="g-week-day">${esc(d.label)}</span>
      </div>`;
  }).join('');
  return `
    <section class="g-card g-week" aria-labelledby="g-week-title">
      <div class="g-card-head">
        <div>
          <h2 id="g-week-title">本周脑力</h2>
          <p class="g-card-sub">柱子上到虚线，就是当天达标。</p>
        </div>
        <span class="g-count-pill">${totalXP} XP · 达标 ${metDays} 天</span>
      </div>
      <div class="g-week-plot" style="--goal-top:${goalTop.toFixed(1)}px">
        <div class="g-week-line" aria-hidden="true"><span>${goal} XP</span></div>
        <div class="g-week-cols" role="img" aria-label="本周每日获得 XP：${esc(label)}">
          ${bars}
        </div>
      </div>
    </section>`;
}

function homeSubjectsHTML(ts) {
  const notes = scopedNotes(state);
  const rows = notes.map((note) => {
    const ns = noteStats(note.id, ts);
    const pct = ns.total ? clampPercent((ns.mastered / ns.total) * 100) : 0;
    const meta = ns.total
      ? `${esc(note.subject || '未分类')} · ${ns.mastered} / ${ns.total} 已拿下${ns.errors ? ` · ${ns.errors} 道错题` : ''}`
      : `${esc(note.subject || '未分类')} · 暂时提炼不出考点`;
    return `
      <li class="g-subject-row">
        <span class="g-note-dot" style="--note-color:${noteColorHex(note.color)}" aria-hidden="true"></span>
        <div class="g-subject-body">
          <div class="g-subject-head">
            <strong>${esc(note.title || '未命名笔记')}</strong>
            <span>${ns.total ? `${pct}%` : '—'}</span>
          </div>
          <div class="g-bar g-bar-teal" role="progressbar" aria-label="${esc(note.title || '笔记')} 掌握度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}">
            <span style="width:${pct}%"></span>
          </div>
          <p class="g-subject-meta">${meta}</p>
        </div>
        <button type="button" class="g-btn g-btn-soft g-btn-mini" data-action="start-note" data-note-id="${esc(note.id)}"${ns.total ? '' : ' disabled'}>去练</button>
      </li>`;
  }).join('');

  const body = notes.length
    ? `<ul class="g-subject-list">${rows}</ul>`
    : `<div class="g-empty-inline"><p>当前范围里还没有能背的笔记。换个专业 / 科目，或者写一篇、拍一张教材照片。</p><div class="g-empty-actions"><a class="g-btn g-btn-soft g-btn-mini" href="/majors/?from=game">换范围</a><a class="g-btn g-btn-lime g-btn-mini" href="/studio/#scan">去笔记工坊</a></div></div>`;

  return `
    <section class="g-card g-subjects" aria-labelledby="g-subjects-title">
      <div class="g-card-head">
        <div>
          <h2 id="g-subjects-title">复习范围进度</h2>
          <p class="g-card-sub">每一科都可以单独冲。</p>
        </div>
        <span class="g-count-pill">${notes.length} 篇</span>
      </div>
      ${body}
      <a class="g-inline-link" href="#path">打开完整学习路径 <span aria-hidden="true">→</span></a>
    </section>`;
}

function homeWrongHTML() {
  const stats = getOverallStats(state, catalog, now());
  if (stats.errors > 0) {
    return `
      <section class="g-card g-side-wrong" aria-labelledby="g-wrong-quick-title">
        <div class="g-card-head">
          <div>
            <h2 id="g-wrong-quick-title">错题回锅</h2>
            <p class="g-card-sub">换个问法，再把它捞走。</p>
          </div>
          <span class="g-count-pill g-count-pill-coral">${stats.errors} 道</span>
        </div>
        <div class="g-wrong-mini">
          <span class="g-wrong-mini-num" aria-hidden="true">${stats.errors}</span>
          <p>道错题还在锅里，等你回来收拾。</p>
        </div>
        <button type="button" class="g-btn g-btn-coral g-btn-wide" data-action="start-errors">只捞错题 <span aria-hidden="true">→</span></button>
        <a class="g-inline-link" href="#wrong">去错题本看看 <span aria-hidden="true">→</span></a>
      </section>`;
  }
  return `
    <section class="g-card g-side-wrong is-clear" aria-labelledby="g-wrong-quick-title">
      <div class="g-card-head">
        <div>
          <h2 id="g-wrong-quick-title">错题回锅</h2>
          <p class="g-card-sub">答错不扣分，会回锅。</p>
        </div>
        <span class="g-count-pill">0 道</span>
      </div>
      <div class="g-wrong-clear">
        <span class="g-wrong-clear-icon" aria-hidden="true">✓</span>
        <div><strong>锅是空的</strong><p>答错的题会自动躺进这里；记忆盒养到第 4 格，它就会毕业。</p></div>
      </div>
      <a class="g-inline-link" href="#wrong">去错题本看看 <span aria-hidden="true">→</span></a>
    </section>`;
}

function homeView(ts) {
  ensureDaily(state, ts);
  refreshCatalog();
  const stats = getOverallStats(state, catalog, ts);
  const total = stats.total;
  const daily = state.daily || { xp: 0, goal: 30 };
  const goal = daily.goal || 30;
  const dailyPct = clampPercent(((daily.xp || 0) / goal) * 100);
  const active = state.activeSession;
  const hour = new Date(ts).getHours();

  let heroTitle;
  let heroLead;
  let ctaHTML;
  if (total === 0 && !active) {
    heroTitle = '先喂海马一口笔记。';
    heroLead = hasActiveScope(state)
      ? `当前范围（${scopeLabel(state)}）里还没有能背的考点。可以换一个科目范围，或者去笔记工坊写一段、扫一张照片。`
      : '题库还是空的。去笔记工坊写一段，或者扫一张照片，系统会把能考你的点提炼出来。';
    ctaHTML = `<a class="g-btn g-btn-ink g-btn-xl" href="${hasActiveScope(state) ? '/majors/?from=game' : '/studio/#scan'}"><span>${hasActiveScope(state) ? '换个复习范围' : '去笔记工坊'}</span><span aria-hidden="true">→</span></a>`;
  } else if (active) {
    const p = getSessionProgress(active);
    if (active.phase === 'complete') {
      heroTitle = `「${active.title || '上一组'}」已经通关。`;
      heroLead = '奖励已经算进你的 XP 了，回去点“收下”把它记进学习记录。';
      ctaHTML = '<button type="button" class="g-btn g-btn-ink g-btn-xl" data-action="resume-session"><span>收下这组奖励</span><span aria-hidden="true">→</span></button>';
    } else {
      heroTitle = '上一组还没收工。';
      heroLead = `「${active.title || '今日冲刺'}」停在第 ${active.round} 轮，已清空 ${p.cleared} / ${p.total} 个题位。${active.phase === 'round_complete' ? '错题还等着回炉。' : '小海马把题都给你留着。'}`;
      ctaHTML = '<button type="button" class="g-btn g-btn-ink g-btn-xl" data-action="resume-session"><span>继续上一组</span><span aria-hidden="true">→</span></button>';
    }
  } else if (daily.groupsCompleted > 0) {
    heroTitle = '今天已经热过身啦。';
    heroLead = `手感在线，可以再来一组巩固，或者去学习路径挑一科。今天还差 ${Math.max(0, goal - (daily.xp || 0))} XP 就达标。`;
    ctaHTML = '<button type="button" class="g-btn g-btn-ink g-btn-xl" data-action="start-smart"><span>再来一组</span><span aria-hidden="true">→</span></button>';
  } else if (stats.due > 0) {
    heroTitle = `今天有 ${stats.due} 个考点在等你。`;
    heroLead = `一组最多 10 个题位。先捞到期和错题，答错的会换一种问法再考，直到这组全部清空。`;
    ctaHTML = '<button type="button" class="g-btn g-btn-ink g-btn-xl" data-action="start-smart"><span>开始今日冲刺</span><span aria-hidden="true">→</span></button>';
  } else {
    heroTitle = '今天适合开一组新的。';
    heroLead = `从${hasActiveScope(state) ? '当前范围' : '全部笔记'}里混着抽 10 个考点。第一次就答对，记忆盒会往上推一格；不会的地方，回炉里再见。`;
    ctaHTML = '<button type="button" class="g-btn g-btn-ink g-btn-xl" data-action="start-smart"><span>开始今日冲刺</span><span aria-hidden="true">→</span></button>';
  }

  return `
    <div class="g-page g-page-home">
      ${scopeBarHTML()}
      <header class="g-home-head">
        <div>
          <p class="g-kicker">${esc(describeDate(ts))}</p>
          <h1>${esc(greetingForHour(hour))}，${esc(state.user?.name || '同学')}。<span>今天也把脑袋喂饱。</span></h1>
        </div>
        <div class="g-home-chips" aria-label="学习状态">
          <span class="g-chip g-chip-fire">🔥 <b>${state.user?.streak || 0}</b> 天连胜</span>
          <span class="g-chip g-chip-bolt">⚡ 今日 <b>${daily.xp || 0}</b>/${goal} XP</span>
        </div>
      </header>

      <section class="g-hero" aria-labelledby="g-hero-title">
        <div class="g-hero-copy">
          <p class="g-kicker g-kicker-ink">TODAY'S QUEST · 今日主线</p>
          <h2 id="g-hero-title">${esc(heroTitle)}</h2>
          <p class="g-hero-lead">${esc(heroLead)}</p>
          <div class="g-hero-actions">
            ${ctaHTML}
            <a class="g-inline-link g-hero-link" href="#path">先看看学习路径</a>
          </div>
          <p class="g-hero-footnote">最多 ${SESSION_SIZE} 个题位 · 错题换问法回炉 · 全部清空才算通关</p>
        </div>
        <div class="g-hero-art">
          <p class="g-speech"><span>小海马说</span>${esc(mascotQuote())}</p>
          <div class="g-ring" style="--pct:${dailyPct}%">
            <span class="g-ring-inner"><img src="/assets/hippo.svg" alt="小海马同学" width="136" height="136"></span>
          </div>
          <p class="g-ring-caption"><strong>${daily.xp || 0}</strong> / ${goal} 今日能量</p>
          <span class="g-hero-sticker" aria-hidden="true">+10 XP</span>
        </div>
      </section>

      <div class="g-home-grid">
        <div class="g-home-main">
          ${homeQuestListHTML()}
          ${homeWeekHTML()}
        </div>
        <aside class="g-home-aside" aria-label="复习捷径">
          ${homeWrongHTML()}
          ${homeSubjectsHTML(ts)}
        </aside>
      </div>
    </div>`;
}

// -------------------------------------------------------------- path view
function pathLegendHTML() {
  return `
    <div class="g-legend" aria-label="学习路径图例">
      <span><i class="g-legend-dot is-mastered" aria-hidden="true">✓</i>已拿下</span>
      <span><i class="g-legend-dot is-due" aria-hidden="true">↻</i>待复习</span>
      <span><i class="g-legend-dot is-learning" aria-hidden="true">◐</i>巩固中</span>
      <span><i class="g-legend-dot is-new" aria-hidden="true">✦</i>新考点</span>
    </div>`;
}

function trailDetailHTML(atom, ts) {
  const entry = state.progress?.[atom.id];
  const status = atomStatus(entry, ts);
  const meta = STATUS_META[status];
  let sentence;
  if (!entry) {
    sentence = '还没背过它。开始这科的一组题，就有机会在 10 个题位里遇到。';
  } else if (status === 'due') {
    sentence = `到期了。原定 ${formatDateTime(entry.dueAt)} 复习，现在刚刚好。`;
  } else if (status === 'mastered') {
    sentence = `已拿下。下次复习在 ${formatDateTime(entry.dueAt)}（${relTime(entry.dueAt, ts)}）。`;
  } else {
    sentence = `正在巩固。下次复习在 ${formatDateTime(entry.dueAt)}（${relTime(entry.dueAt, ts)}）。`;
  }
  const record = entry
    ? `答对过 ${entry.reps || 0} 次，答错 ${entry.wrongCount || 0} 次${isErrorAtom(entry) ? '，还在错题锅里' : ''}。`
    : '记忆盒还没开张。';
  return `
    <div class="g-trail-detail" role="status">
      <div class="g-trail-detail-main">
        <p class="g-kicker">选中考点</p>
        <h3>${esc(atom.title)}</h3>
        <p>${esc(sentence)} ${esc(record)}</p>
      </div>
      <div class="g-trail-detail-side">
        <span class="g-status-badge is-${status}"><span aria-hidden="true">${meta.icon}</span> ${meta.label}</span>
        <button type="button" class="g-btn g-btn-lime g-btn-mini" data-action="start-note" data-note-id="${esc(atom.noteId)}">就练这一科 <span aria-hidden="true">→</span></button>
      </div>
      <button type="button" class="g-icon-btn" data-action="clear-focus" aria-label="收起考点详情">×</button>
    </div>`;
}

function pathView(ts) {
  ensureDaily(state, ts);
  refreshCatalog();
  const notes = scopedNotes(state);
  if (!notes.length) {
    return `
      <div class="g-page g-page-path">
        ${scopeBarHTML()}
        <header class="g-page-head">
          <div>
            <p class="g-kicker">THE MEMORY MAP</p>
            <h1>学习路径</h1>
            <p class="g-page-lead">亮起来的先走，暗着的别怕。每一个节点都是一个能考你的考点。</p>
          </div>
          ${pathLegendHTML()}
        </header>
        <div class="g-card g-empty">
          <img src="/assets/hippo.svg" alt="" width="110" height="110">
          <h2>地图还没铺开</h2>
          <p>${hasActiveScope(state) ? `「${esc(scopeLabel(state))}」里暂时没有能背的考点。换个范围，或者去笔记工坊补一篇。` : '先到笔记工坊加一篇笔记。保存后，系统会自动把里面的定义和要点编成考点。'}</p>
          <a class="g-btn g-btn-ink" href="${hasActiveScope(state) ? '/majors/?from=game' : '/studio/#scan'}">${hasActiveScope(state) ? '换个复习范围' : '去添加笔记'} <span aria-hidden="true">→</span></a>
        </div>
      </div>`;
  }

  const cards = notes.map((note) => {
    const atoms = catalog.byNote.get(note.id) || [];
    const ns = noteStats(note.id, ts);
    const pct = atoms.length ? clampPercent((ns.mastered / atoms.length) * 100) : 0;
    const accent = noteColorHex(note.color);
    const steps = atoms.map((atom) => {
      const status = atomStatus(state.progress?.[atom.id], ts);
      const meta = STATUS_META[status];
      const focused = atom.id === focusedAtomId;
      return `
        <button type="button" class="g-trail-node is-${status}${focused ? ' is-focused' : ''}" data-action="path-node" data-atom-id="${esc(atom.id)}" aria-pressed="${focused}" aria-label="${esc(atom.title)}，${meta.label}">
          <span class="g-node-dot" aria-hidden="true">${meta.icon}</span>
          <span class="g-node-name">${esc(atom.title)}</span>
          <span class="g-node-state">${meta.label}</span>
        </button>`;
    }).join('<span class="g-trail-link" aria-hidden="true"></span>');

    const trailBody = atoms.length
      ? `<div class="g-trail-scroll" data-note-id="${esc(note.id)}" tabindex="0" role="region" aria-label="${esc(note.title || '笔记')} 的学习路径，可左右滑动">
           <div class="g-trail">${steps}</div>
         </div>
         <p class="g-trail-tip">点一个节点看复习安排 · 手机上可以左右滑动</p>`
      : '<div class="g-empty-inline"><p>这篇笔记暂时提炼不出考点。去笔记工坊把术语写成“**术语**：解释”，或者补几条要点列表。</p><a class="g-btn g-btn-soft g-btn-mini" href="/studio/">去整理笔记</a></div>';

    const detail = focusedAtomId && catalog.byId.get(focusedAtomId)?.noteId === note.id
      ? trailDetailHTML(catalog.byId.get(focusedAtomId), ts)
      : '';

    return `
      <section class="g-card g-trail-card" style="--note-accent:${accent}" aria-labelledby="trail-title-${esc(note.id)}">
        <div class="g-trail-head">
          <div class="g-trail-heading">
            <div class="g-trail-title-row">
              <span class="g-note-dot" style="--note-color:${accent}" aria-hidden="true"></span>
              <h2 id="trail-title-${esc(note.id)}">${esc(note.title || '未命名笔记')}</h2>
            </div>
            <p>${esc(note.subject || '未分类')} · ${atoms.length} 个考点 · 已拿下 ${ns.mastered} / ${atoms.length}${ns.errors ? ` · ${ns.errors} 道错题` : ''}</p>
          </div>
          <div class="g-trail-head-side">
            <div class="g-trail-progress" aria-hidden="true"><span style="width:${pct}%"></span></div>
            <button type="button" class="g-btn g-btn-ink g-btn-small" data-action="start-note" data-note-id="${esc(note.id)}"${atoms.length ? '' : ' disabled'}>冲这科 <span aria-hidden="true">→</span></button>
          </div>
        </div>
        ${trailBody}
        ${detail}
      </section>`;
  }).join('');

  return `
    <div class="g-page g-page-path">
      ${scopeBarHTML()}
      <header class="g-page-head">
        <div>
          <p class="g-kicker">THE MEMORY MAP</p>
          <h1>学习路径</h1>
          <p class="g-page-lead">亮起来的先走，暗着的别怕。每一个节点都是一个能考你的考点。</p>
        </div>
        ${pathLegendHTML()}
      </header>
      <div class="g-trail-stack">${cards}</div>
    </div>`;
}

// -------------------------------------------------------------- wrong view
function wrongView(ts) {
  ensureDaily(state, ts);
  refreshCatalog();
  const items = [];
  for (const atom of catalog.atoms) {
    const entry = state.progress?.[atom.id];
    if (isErrorAtom(entry)) items.push({ atom, entry });
  }
  items.sort((a, b) => (Number(b.entry.lastWrongAt) || 0) - (Number(a.entry.lastWrongAt) || 0));

  const listHTML = items.map(({ atom, entry }) => `
    <li class="g-error-row">
      <span class="g-error-mark" aria-hidden="true">!</span>
      <div class="g-error-main">
        <div class="g-error-title">
          <strong>${esc(atom.title)}</strong>
          <span class="g-tag g-tag-coral">错 ${entry.wrongCount || 0} 次</span>
        </div>
        <p>${esc(atom.noteTitle || '')}${atom.section ? ` · ${esc(atom.section)}` : ''}</p>
        <p class="g-error-meta">上次答错：${entry.lastWrongAt ? formatDateTime(entry.lastWrongAt) : '—'} · 记忆盒第 ${entry.box || 0} 格 / 6</p>
      </div>
    </li>`).join('');

  if (!items.length) {
    return `
      <div class="g-page g-page-wrong">
        ${scopeBarHTML()}
        <header class="g-page-head">
          <div>
            <p class="g-kicker">THE WRONG POT</p>
            <h1>错题本</h1>
            <p class="g-page-lead">错题不是黑历史，是还没煮熟的知识点。</p>
          </div>
        </header>
        <section class="g-wrong-hero is-clear" aria-labelledby="g-wrong-hero-title">
          <div>
            <p class="g-kicker g-kicker-ink">ALL CLEAR</p>
            <h2 id="g-wrong-hero-title">错题锅见底啦。</h2>
            <p>眼下没有需要回炉的错题。答错的题会自动躺进这里，回炉答对就能把它捞走。</p>
            <div class="g-wrong-actions">
              <button type="button" class="g-btn g-btn-ink g-btn-xl" data-action="start-smart"><span>去练今日冲刺</span><span aria-hidden="true">→</span></button>
            </div>
          </div>
          <div class="g-wrong-art" aria-hidden="true">
            <img src="/assets/hippo.svg" alt="" width="128" height="128">
            <span class="g-wrong-num">0</span>
            <small>待回锅</small>
          </div>
        </section>
      </div>`;
  }

  return `
    <div class="g-page g-page-wrong">
      ${scopeBarHTML()}
      <header class="g-page-head">
        <div>
          <p class="g-kicker">THE WRONG POT</p>
          <h1>错题本</h1>
          <p class="g-page-lead">错题不是黑历史，是还没煮熟的知识点。</p>
        </div>
      </header>

      <section class="g-wrong-hero" aria-labelledby="g-wrong-hero-title">
        <div>
          <p class="g-kicker g-kicker-ink">LET'S FLIP IT</p>
          <h2 id="g-wrong-hero-title">还有 ${items.length} 道错题在锅里。</h2>
          <p>只捞错的，最多 10 个题位。每答错一次，就多认识它一点——换个问法再来，直到把它们全部拿下。</p>
          <div class="g-wrong-actions">
            <button type="button" class="g-btn g-btn-ink g-btn-xl" data-action="start-errors"><span>错题狙击 · 只练错的</span><span aria-hidden="true">→</span></button>
          </div>
        </div>
        <div class="g-wrong-art" aria-hidden="true">
          <span class="g-wrong-num">${items.length}</span>
          <small>待回锅</small>
          <span class="g-wrong-steam">～</span>
        </div>
      </section>

      <section class="g-card g-error-list-card" aria-labelledby="g-error-list-title">
        <div class="g-card-head">
          <div>
            <h2 id="g-error-list-title">锅里的考点</h2>
            <p class="g-card-sub">回炉答对会清空题位；记忆盒养到第 4 格，就会离开错题本。</p>
          </div>
          <span class="g-count-pill g-count-pill-coral">${items.length} 道</span>
        </div>
        <ul class="g-error-list">${listHTML}</ul>
      </section>
    </div>`;
}

// ------------------------------------------------------------------ me view
function meView(ts) {
  ensureDaily(state, ts);
  refreshCatalog();
  const user = state.user || {};
  const level = getLevelInfo(user.xp || 0);
  const levelTitle = LEVEL_TITLES[Math.min(level.level - 1, LEVEL_TITLES.length - 1)] || '海马同学';
  const achievements = getAchievements(state);
  const earnedCount = achievements.filter((a) => a.earned).length;
  const sessions = (state.sessions || []).slice(0, 3);
  const initial = String(user.name || '同学').trim().slice(0, 1) || '同';
  const sound = state.settings?.sound !== false;
  const reduce = state.settings?.reduceMotion === true;

  const achHTML = achievements.map((a) => `
    <li class="g-ach${a.earned ? ' is-earned' : ' is-locked'}">
      <span class="g-ach-icon" aria-hidden="true">${a.earned ? a.icon : '🔒'}</span>
      <div class="g-ach-body">
        <strong>${esc(a.name)}</strong>
        <p>${esc(a.desc)}</p>
      </div>
      <span class="g-ach-state">${a.earned ? '✓ 已解锁' : '未解锁'}</span>
    </li>`).join('');

  const recentHTML = sessions.length ? `
    <section class="g-card g-recent" aria-labelledby="g-recent-title">
      <div class="g-card-head">
        <div>
          <h2 id="g-recent-title">最近收下的组</h2>
          <p class="g-card-sub">每一次通关，都算数。</p>
        </div>
        <span class="g-count-pill">最近 ${sessions.length} 组</span>
      </div>
      <ul class="g-recent-list">
        ${sessions.map((s) => `
          <li class="g-recent-row">
            <div class="g-recent-main">
              <strong>${esc(s.title || '练习组')}</strong>
              <p>${s.finishedAt ? formatDateTime(s.finishedAt) : '刚刚'} · 首次答对 ${s.firstTryCorrect || 0} / ${s.total || 0}${s.perfect ? ' · 一遍过' : ''}</p>
            </div>
            <span class="g-recent-xp">+${Number(s.earnedXP) || 0} XP</span>
          </li>`).join('')}
      </ul>
    </section>` : '';

  return `
    <div class="g-page g-page-me">
      ${scopeBarHTML()}
      <header class="g-page-head">
        <div>
          <p class="g-kicker">MY CAMP</p>
          <h1>我的冲刺档案</h1>
          <p class="g-page-lead">不跟别人比，只和昨天的自己比。每一次回炉都记在这里。</p>
        </div>
      </header>

      <section class="g-profile-card" aria-labelledby="g-profile-title">
        <div class="g-profile-main">
          <div class="g-avatar" aria-hidden="true">${esc(initial)}</div>
          <div class="g-profile-copy">
            <h2 id="g-profile-title">${esc(user.name || '同学')}<span>Lv.${level.level} · ${esc(levelTitle)}</span></h2>
            <p>累计 ${Number(user.xp) || 0} XP${level.nextAt ? ` · 还差 ${level.toNext} XP 升到 Lv.${level.level + 1}` : ' · 已经登顶啦'}</p>
            <div class="g-bar g-bar-lime g-level-bar" role="progressbar" aria-label="等级经验进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${clampPercent(level.progressPct)}">
              <span style="width:${clampPercent(level.progressPct)}%"></span>
            </div>
          </div>
        </div>
        <div class="g-profile-stats" aria-label="累计战绩">
          <div><strong>${Number(user.streak) || 0}</strong><span>连续达标</span></div>
          <div><strong>${Number(user.bestStreak) || 0}</strong><span>最长连胜</span></div>
          <div><strong>${Number(user.totalCompleted) || 0}</strong><span>通关组数</span></div>
          <div><strong>${Number(user.perfectGroups) || 0}</strong><span>一遍过</span></div>
          <div><strong>${Number(user.retryClearedTotal) || 0}</strong><span>累计回炉</span></div>
        </div>
      </section>

      <section class="g-card" aria-labelledby="g-achievement-title">
        <div class="g-card-head">
          <div>
            <h2 id="g-achievement-title">成就墙</h2>
            <p class="g-card-sub">慢慢来，都会亮起来的。</p>
          </div>
          <span class="g-count-pill">${earnedCount} / ${achievements.length} 已解锁</span>
        </div>
        <ul class="g-achievements">${achHTML}</ul>
      </section>

      <div class="g-me-grid">
        <section class="g-card" aria-labelledby="g-prefs-title">
          <div class="g-card-head">
            <div>
              <h2 id="g-prefs-title">营地的开关</h2>
              <p class="g-card-sub">按你喜欢的方式练。</p>
            </div>
          </div>
          <div class="g-pref-list">
            <div class="g-pref-row">
              <div><strong>答题音效</strong><p>答对、答错和通关时的小提示音，关掉就安安静静。</p></div>
              <button type="button" class="g-switch" role="switch" aria-checked="${sound}" aria-label="答题音效" data-action="toggle-sound"><span></span></button>
            </div>
            <div class="g-pref-row">
              <div><strong>减少动态效果</strong><p>跳过庆祝动画并缩短过渡，图书馆里也能安心背。</p></div>
              <button type="button" class="g-switch" role="switch" aria-checked="${reduce}" aria-label="减少动态效果" data-action="toggle-motion"><span></span></button>
            </div>
          </div>
        </section>

        <section class="g-card" aria-labelledby="g-data-title">
          <div class="g-card-head">
            <div>
              <h2 id="g-data-title">学习数据</h2>
              <p class="g-card-sub">只存在这台设备，不上传云端。</p>
            </div>
            <span class="g-count-pill">仅存本机</span>
          </div>
          <p class="g-data-note">换设备或清理浏览器前，先导出备份。备份里包含笔记、电子笔批注、XP 和复习进度。</p>
          <div class="g-data-actions">
            <button type="button" class="g-btn g-btn-soft g-btn-small" data-action="export-backup">导出备份</button>
            <button type="button" class="g-btn g-btn-soft g-btn-small" data-action="import-backup">导入备份</button>
            <button type="button" class="g-btn g-btn-danger g-btn-small" data-action="reset-demo">恢复示例数据</button>
          </div>
          <input id="g-import-file" class="sr-only" type="file" accept="application/json,.json">
          <p class="g-data-hint">导入会覆盖当前笔记和进度；恢复示例数据会移除你新增的全部内容。</p>
        </section>
      </div>

      ${recentHTML}

      <div class="g-me-links">
        <a href="/docs/">开发文档</a>
        <a href="/">返回方案首页</a>
        <a href="/lite/">切换到纯享版</a>
      </div>
    </div>`;
}

// ------------------------------------------------------------- session UI
function recallBoxHTML(textValue = draft) {
  const text = String(textValue || '').trim();
  if (!text) return '';
  return `<div class="g-recall-box"><span>你刚才写下的</span><p>${withLineBreaks(text)}</p></div>`;
}

function sessionHUDHTML(session, progress, slotIndex) {
  const segments = session.slots.map((slot, index) => {
    const classes = ['g-seg'];
    if (slot.cleared) classes.push('is-cleared');
    else if (index === slotIndex) classes.push('is-current');
    const label = slot.cleared ? '已清空' : index === slotIndex ? '当前题位' : '待作答';
    return `<span class="${classes.join(' ')}" title="${label}"></span>`;
  }).join('');
  const comboLabel = combo > 1 ? `🔥 连击 ×${combo}` : '稳扎稳打';
  return `
    <div class="g-hud">
      <button type="button" class="g-icon-btn g-exit-btn" data-action="exit-session" aria-label="退出本组，返回今天" title="退出本组">×</button>
      <div class="g-hud-center">
        <div class="g-hud-segs" role="progressbar" aria-label="题位清空进度" aria-valuemin="0" aria-valuemax="${progress.total}" aria-valuenow="${progress.cleared}">${segments}</div>
        <span class="g-hud-text">${progress.cleared} / ${progress.total} 已拿下</span>
      </div>
      <div class="g-hud-side">
        <span class="g-combo${combo > 1 ? ' is-hot' : ''}">${comboLabel}</span>
        <button type="button" class="g-btn g-btn-ghost g-btn-mini g-pause-btn" data-action="pause-session">先收好</button>
      </div>
    </div>`;
}

function clozeFormHTML() {
  return `
    <form class="g-answer-form" data-form="cloze" aria-labelledby="question-prompt" autocomplete="off">
      <label class="sr-only" for="answer-input">填写答案</label>
      <input class="g-answer-input" id="answer-input" name="answer" type="text" value="${esc(draft)}" placeholder="把空补上，写关键词就行" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="done" required>
      <button class="g-btn g-btn-ink g-btn-wide g-btn-xl" type="submit"><span>交给海马</span><span aria-hidden="true">→</span></button>
    </form>
    <p class="g-answer-meta">按 Enter 提交 · 写一个词或短语就行，不用写整句。</p>`;
}

function shortDraftFormHTML() {
  return `
    <form class="g-answer-form" data-form="short-draft" aria-labelledby="question-prompt">
      <label class="sr-only" for="answer-input">写下你的回忆</label>
      <textarea class="g-answer-input g-answer-textarea" id="answer-input" name="answer" rows="4" placeholder="写几个关键词或一句自己的话；想不起来，也可以直接翻牌…" autocomplete="off" spellcheck="false">${esc(draft)}</textarea>
      <button class="g-btn g-btn-ink g-btn-wide g-btn-xl" type="submit">${draft.trim() ? '翻牌对答案' : '想不起来，翻牌'} <span aria-hidden="true">→</span></button>
    </form>
    <p class="g-answer-meta">不按字数评分 · 先回忆再看参考答案 · 用“记住了 / 没记住”自评</p>`;
}

function shortRevealHTML(session, question) {
  const { variant, slot } = question;
  const points = Array.isArray(variant.keyPoints) ? variant.keyPoints : [];
  const pointsHTML = points.length
    ? `<p class="g-key-label">踩中这些关键词就够了</p>
       <ul class="g-key-list">${points.map((point) => `<li>${esc(point)}</li>`).join('')}</ul>`
    : '';
  const isRetry = slot.attempts > 0;
  return `
    ${recallBoxHTML()}
    <div class="g-short-reveal" role="group" aria-labelledby="g-ref-title">
      <div class="g-ref-head"><h2 id="g-ref-title">参考答案</h2><span>先对照，再自评</span></div>
      <p class="g-reference-answer">${withLineBreaks(variant.answer || '')}</p>
      ${pointsHTML}
      <div class="g-rate-actions">
        <button type="button" class="g-btn g-btn-lime g-rate-btn" data-action="rate-short" data-rate="got">
          <span class="g-rate-mark" aria-hidden="true">✓</span>
          <span><b>${isRetry ? '记住了 · 回炉通过' : '记住了 · 判对'}</b><small>${isRetry ? '回炉答对 +6 XP，题位清空' : '第一次答对 +10 XP，记忆盒 +1'}</small></span>
        </button>
        <button type="button" class="g-btn g-btn-soft g-rate-btn" data-action="rate-short" data-rate="almost">
          <span class="g-rate-mark" aria-hidden="true">×</span>
          <span><b>没记住 · 进错题</b><small>没关系，下一轮换个问法再考</small></span>
        </button>
      </div>
      <p class="g-rate-hint">凭第一反应选。诚实比“看起来会了”更重要。</p>
    </div>`;
}

function feedbackHTML(session, question) {
  const last = session.lastAnswer;
  if (!last) return '';
  const isShort = question.variant.type === 'short';
  const response = typeof last.response === 'string' ? last.response : '';
  const userDraft = typeof last.userDraft === 'string' ? last.userDraft.trim() : '';
  let head;
  let sub;
  if (last.correct) {
    head = isShort
      ? (last.wasFirstTry ? '想起来了！' : '回炉通过！')
      : (last.wasFirstTry ? '答对啦！' : '回炉答对！');
    sub = last.wasFirstTry ? '第一次就答对，记忆盒往上走一格。' : '换个问法也答对了，这个题位清空。';
  } else {
    head = isShort ? '没关系，再记一遍。' : '差一点点，再记一遍。';
    sub = '这题先记在错题锅里，下一轮换个问法再来。';
  }
  let nextLabel = '下一题';
  if (!session.pending.length) nextLabel = session.retryQueue.length ? '看看这轮错题' : '收下这一组';
  // Short answers are self-rated with the internal tokens 'got' / 'almost';
  // those tokens must never be shown back to the student as what they wrote.
  const wrongYour = !last.correct && !isShort && response.trim()
    ? `<p class="g-your-answer">你写的是：<b>${esc(response)}</b></p>`
    : '';
  return `
    <div class="g-feedback ${last.correct ? 'is-correct' : 'is-wrong'}" role="status">
      <div class="g-feedback-head">
        <span class="g-feedback-face" aria-hidden="true">${last.correct ? '🎉' : '💡'}</span>
        <div><strong>${head}</strong><p>${sub}</p></div>
        ${last.xpEarned > 0 ? `<span class="g-xp-pop">+${last.xpEarned} XP</span>` : ''}
      </div>
      ${isShort && userDraft ? recallBoxHTML(userDraft) : ''}
      ${wrongYour}
      <div class="g-feedback-answer">
        <span>${last.correct ? '参考答案' : '正确答案'}</span>
        <p>${withLineBreaks(question.variant.answer || '')}</p>
      </div>
      <p class="g-feedback-note">${last.correct
        ? (last.wasFirstTry ? '这一格已经清空。到日子了，记忆盒会再把它送回来。' : '回炉答对也算清空；只有第一次就答对，才会晋升记忆盒。')
        : '答错不扣分。下一轮只考错题，并且会换一种问法。'}</p>
      ${goalBurst ? `<div class="g-goal-burst" role="status">🔥 今日能量达标，连胜来到 ${state.user?.streak || 0} 天！</div>` : ''}
      <button type="button" class="g-btn g-btn-ink g-btn-wide g-btn-xl" data-action="next">${esc(nextLabel)} <span aria-hidden="true">→</span></button>
    </div>`;
}

function brokenSessionHTML() {
  return `
    <section class="g-session">
      <div class="g-card g-empty">
        <h1>这一组题需要重开</h1>
        <p>它引用的笔记可能刚被修改或删除了。先退出这一组，再重新抽一组就好。</p>
        <button type="button" class="g-btn g-btn-ink btn-small" data-action="exit-session">退出这一组</button>
      </div>
    </section>`;
}

function questionView() {
  const session = state.activeSession;
  const progress = getSessionProgress(session);
  const question = getCurrentQuestion(session, catalog);
  if (!question) return brokenSessionHTML();

  const { variant, atom, slot, slotIndex, round } = question;
  const isFeedback = session.phase === 'feedback';
  const isShort = variant.type === 'short';
  const sourceBits = [atom.noteTitle, atom.section].filter(Boolean).map(esc).join(' · ');
  const hint = isShort
    ? '先合上笔记，在脑子里或下面写一遍，再翻牌。'
    : '填一个词或短语，不用写整句。第一反应最准。';

  let body;
  if (isFeedback) body = feedbackHTML(session, question);
  else if (!isShort) body = clozeFormHTML();
  else if (revealedShort) body = shortRevealHTML(session, question);
  else body = shortDraftFormHTML();

  let whisper;
  if (isFeedback) whisper = session.lastAnswer?.correct ? '漂亮！记完这一题，再继续往前。' : '错题不是坏消息，它只是告诉我们下一轮该复习哪里。';
  else if (round > 1) whisper = '这道是上一轮的错题，换个问法再确认一下。';
  else if (isShort && revealedShort) whisper = '对照关键词，凭第一反应选，别对自己客气。';
  else if (isShort) whisper = '先回忆，再翻牌——不会也能对答案，不扣分。';
  else whisper = '把空格补上就行。答错了，它会换个问法再回来。';

  return `
    <section class="g-session" aria-label="第 ${round} 轮答题">
      ${sessionHUDHTML(session, progress, slotIndex)}
      <div class="g-session-info">
        <span class="g-round-pill">第 ${round} 轮</span>
        <span class="g-session-title">${esc(session.title || '今日冲刺')}</span>
        <span class="g-session-xp">⚡ 本组 +${session.earnedXP || 0} XP</span>
      </div>
      <article class="g-question-card" aria-labelledby="question-prompt">
        <div class="g-q-meta">
          <span class="g-type-chip"><span aria-hidden="true">${isShort ? '💭' : '✏️'}</span> ${esc(variant.label || (isShort ? '简答' : '填空'))}</span>
          <span class="g-q-source">${sourceBits}</span>
        </div>
        <h1 class="g-prompt" id="question-prompt">${promptToHtml(variant.prompt || '')}</h1>
        <p class="g-hint">${esc(hint)}</p>
        ${body}
      </article>
      <div class="g-whisper-row">
        <span class="g-whisper-avatar" aria-hidden="true"><img src="/assets/hippo.svg" alt="" width="36" height="36"></span>
        <p><b>小海马：</b>${esc(whisper)}</p>
      </div>
    </section>`;
}

function roundReportView() {
  const session = state.activeSession;
  const progress = getSessionProgress(session);
  const retryAtoms = session.retryQueue
    .map((slotIndex) => catalog.byId.get(session.slots[slotIndex]?.atomId))
    .filter(Boolean);
  const rows = retryAtoms.map((atom, index) => `
    <li class="g-report-row">
      <span class="g-report-index">${String(index + 1).padStart(2, '0')}</span>
      <div><strong>${esc(atom.title)}</strong><p>${esc(atom.noteTitle || '')}${atom.section ? ` · ${esc(atom.section)}` : ''}</p></div>
      <span class="g-tag g-tag-gold">待回炉</span>
    </li>`).join('');

  return `
    <section class="g-report" aria-labelledby="g-round-title">
      <div class="g-report-hero">
        <div>
          <span class="g-report-stamp">第 ${session.round} 轮 · 本轮小结</span>
          <h1 id="g-round-title">这轮有 ${retryAtoms.length} 个考点还要再腌一遍。</h1>
          <p>别急着走。下一轮只考这些，而且会换一种问法。直到 ${progress.total} 个题位全部清空，这一组才算通关。</p>
        </div>
        <img class="g-report-hippo" src="/assets/hippo.svg" alt="" width="126" height="126">
      </div>
      <div class="g-report-progress">
        <div class="g-report-progress-label"><span>${progress.cleared} / ${progress.total} 个题位已清空</span><strong>${progress.percent}%</strong></div>
        <div class="g-bar g-bar-ink g-bar-big" role="progressbar" aria-label="题位清空进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${progress.percent}">
          <span style="width:${progress.percent}%"></span>
        </div>
      </div>
      <section class="g-card g-report-list-card" aria-labelledby="g-report-list-title">
        <div class="g-card-head">
          <div>
            <h2 id="g-report-list-title">下一轮的题目清单</h2>
            <p class="g-card-sub">还是这些考点，但不会是一模一样的空。</p>
          </div>
          <span class="g-count-pill">${retryAtoms.length} 个</span>
        </div>
        <ol class="g-report-list">${rows}</ol>
      </section>
      <div class="g-report-actions">
        <button type="button" class="g-btn g-btn-ink g-btn-xl" data-action="retry-round"><span>开始错题回炉</span><span aria-hidden="true">→</span></button>
        <button type="button" class="g-btn g-btn-soft g-btn-xl" data-action="pause-session">先存着，等会儿再来</button>
      </div>
      <p class="g-report-footnote">回炉答对 +6 XP，但不会把记忆盒往上推。稳稳记住，比一次冲快更重要。</p>
    </section>`;
}

function completeView() {
  const session = state.activeSession;
  const total = session.slots.length;
  const wrong = session.stats.wrong;
  const first = session.stats.firstTryCorrect;
  const perfect = wrong === 0;
  const elapsed = Math.max(0, (session.finishedAt || Date.now()) - (session.startedAt || session.finishedAt || Date.now()));
  const bonus = Number(session.bonusXP) || 0;
  const baseXP = Math.max(0, (Number(session.earnedXP) || 0) - bonus);
  const confettiColors = ['var(--g-lime)', 'var(--g-coral)', 'var(--g-sky)', 'var(--g-violet)', 'var(--g-gold)'];
  const confetti = Array.from({ length: 26 }, (_, i) => {
    const left = 4 + ((i * 37) % 92);
    const dx = (((i * 29) % 21) - 10) * 8;
    const rotation = (i * 67) % 360;
    const delay = ((i % 7) * 0.12).toFixed(2);
    return `<i style="--x:${left}%;--dx:${dx}px;--rot:${rotation}deg;--delay:${delay}s;--c:${confettiColors[i % confettiColors.length]};--w:${7 + (i % 4) * 3}px;--h:${10 + (i % 3) * 4}px"></i>`;
  }).join('');
  const stars = Array.from({ length: total }, () => '<span aria-hidden="true">★</span>').join('');
  const breakdown = [`答题 +${baseXP}`, '通关 +20', ...(perfect ? ['零失误 +10'] : [])].join(' · ');

  return `
    <section class="g-complete" aria-labelledby="g-complete-title">
      <div class="g-confetti" aria-hidden="true">${confetti}</div>
      <div class="g-complete-ribbon">全部清空 · 这一组拿下</div>
      <img class="g-complete-hippo" src="/assets/hippo.svg" alt="小海马举着满分试卷" width="168" height="168">
      <p class="g-kicker g-kicker-lime">NICE WORK!</p>
      <h1 id="g-complete-title">${perfect ? '一遍过，太稳了！' : '错题回炉，全部拿下！'}</h1>
      <p class="g-complete-lead">${perfect
        ? `${total} 个题位第一次就全部答对，海马体吃得饱饱的。`
        : `错了 ${wrong} 次也没关系：换了问法重新答对，${total} 个题位现在全部清空。`}</p>
      <div class="g-stars" role="img" aria-label="${total} 个题位全部清空">${stars}</div>
      <div class="g-complete-stats" aria-label="这一组的成绩">
        <div><strong>${first} / ${total}</strong><span>第一次就答对</span></div>
        <div><strong>${esc(formatDuration(elapsed))}</strong><span>本组用时</span></div>
        <div><strong>+${session.earnedXP || 0}</strong><span>本组 XP</span></div>
      </div>
      <p class="g-xp-breakdown">${esc(breakdown)}</p>
      ${goalBurst ? `<div class="g-goal-burst g-goal-burst-dark" role="status">🔥 今日能量达标，连胜来到 ${state.user?.streak || 0} 天！</div>` : ''}
      <div class="g-complete-actions">
        <button type="button" class="g-btn g-btn-lime g-btn-xl" data-action="archive-again"><span>收下奖励，再来一组</span><span aria-hidden="true">→</span></button>
        <button type="button" class="g-btn g-btn-outline-light g-btn-xl" data-action="archive-home">收下奖励，回首页</button>
      </div>
    </section>`;
}

function sessionHTML() {
  const session = state.activeSession;
  if (!session) return homeView(now());
  if (session.phase === 'complete') return completeView();
  if (session.phase === 'round_complete') return roundReportView();
  return questionView();
}

// ------------------------------------------------------------- render loop
function render() {
  if (!app || !state) return;
  const ts = now();
  ensureDaily(state, ts);
  refreshCatalog();
  applyMotionPreference(state);
  const viewName = getView();
  renderChrome(viewName);
  document.body.dataset.view = viewName;
  if (viewName === 'session') app.innerHTML = sessionHTML();
  else if (viewName === 'path') app.innerHTML = pathView(ts);
  else if (viewName === 'wrong') app.innerHTML = wrongView(ts);
  else if (viewName === 'me') app.innerHTML = meView(ts);
  else app.innerHTML = homeView(ts);
  afterRender(viewName);
}

function afterRender(viewName) {
  if (!app) return;
  // Restore the horizontal scroll position of every learning trail.
  app.querySelectorAll('.g-trail-scroll').forEach((el) => {
    if (trailScroll.has(el.dataset.noteId)) el.scrollLeft = trailScroll.get(el.dataset.noteId) || 0;
  });

  const nodeToFocus = focusAtomAfterRender;
  focusAtomAfterRender = null;
  if (nodeToFocus) {
    const node = Array.from(app.querySelectorAll('[data-action="path-node"]')).find((el) => el.dataset.atomId === nodeToFocus);
    if (node) {
      try { node.focus({ preventScroll: true }); } catch { node.focus(); }
    }
  }

  if (focusAfterRender) {
    const target = app.querySelector(focusAfterRender);
    focusAfterRender = null;
    if (target) {
      try { target.focus({ preventScroll: true }); } catch { target.focus(); }
    }
  }

  if (viewName === 'session') {
    const feedback = app.querySelector('.g-feedback');
    if (feedback) {
      try { feedback.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' }); } catch { /* deco only */ }
    }
  }
}

// ------------------------------------------------------------- session ops
function startSession({ mode = 'smart', noteIds = [], title = null } = {}) {
  if (state.activeSession) {
    navigate('#session');
    return;
  }
  refreshCatalog();
  let session;
  try {
    session = createSession({ state, catalog, noteIds, mode, now: now(), title });
  } catch (error) {
    toast(error?.message || '暂时不能开始这一组。', 'error');
    return;
  }
  if (!session) {
    toast(
      mode === 'errors'
        ? '错题锅是空的：眼下没有需要回锅的错题。'
        : '还没有可以背的考点。先去笔记工作站添加内容。',
      'info',
    );
    return;
  }
  state.activeSession = session;
  combo = 0;
  goalBurst = false;
  resetQuestionState();
  persist();
  focusAfterRender = '#answer-input';
  navigate('#session');
  if (location.hash === '#session') render();
}

function applyAnswer(response) {
  const session = state.activeSession;
  if (!session || session.phase !== 'question') return;
  const submittedDraft = String(draft || '').trim();
  const beforeDaily = state.daily?.xp || 0;
  const beforeGoalDate = state.user?.lastGoalDate;
  let result;
  try {
    result = submitAnswer(session, catalog, response, state);
  } catch (error) {
    toast(error?.message || '这次提交没有成功，请再试一次。', 'error');
    render();
    return;
  }
  // submitAnswer uses internal self-rating tokens for short answers; keep the
  // student's own words separately so the feedback card can still show them.
  if (session.lastAnswer) session.lastAnswer.userDraft = submittedDraft;
  resetQuestionState();
  goalBurst = false;
  if (result.correct) {
    combo += 1;
    playChime('correct', soundOn());
  } else {
    combo = 0;
    playChime('wrong', soundOn());
  }
  const daily = state.daily || {};
  if ((daily.xp || 0) >= (daily.goal || 30) && beforeDaily < (daily.goal || 30) && state.user?.lastGoalDate !== beforeGoalDate) {
    goalBurst = true;
    toast(`今日能量达标！连胜来到 ${state.user?.streak || 0} 天。`, 'success', 4200);
  }
  persist();
  focusAfterRender = '[data-action="next"]';
  render();
}

function advanceFromFeedback() {
  const session = state.activeSession;
  if (!session || session.phase !== 'feedback') return;
  const beforeDaily = state.daily?.xp || 0;
  try {
    advanceAfterFeedback(session, catalog, state);
  } catch (error) {
    toast(error?.message || '没法进入下一题，请刷新后再试。', 'error');
    return;
  }
  resetQuestionState();
  let crossedGoal = false;
  const daily = state.daily || {};
  if ((daily.xp || 0) >= (daily.goal || 30) && beforeDaily < (daily.goal || 30)) crossedGoal = true;
  if (session.phase === 'complete') {
    goalBurst = crossedGoal;
    if (crossedGoal) toast(`今日能量达标！连胜来到 ${state.user?.streak || 0} 天。`, 'success', 4200);
    playChime('complete', soundOn());
    focusAfterRender = '[data-action="archive-again"]';
  } else if (session.phase === 'round_complete') {
    goalBurst = false;
    focusAfterRender = '[data-action="retry-round"]';
  } else {
    goalBurst = false;
    focusAfterRender = '#answer-input';
  }
  persist();
  scrollToTop();
  render();
}

function startRetry() {
  const session = state.activeSession;
  if (!session) return;
  try {
    startRetryRound(session, catalog, now());
  } catch (error) {
    toast(error?.message || '现在还不能开始错题回炉。', 'error');
    return;
  }
  combo = 0;
  goalBurst = false;
  resetQuestionState();
  persist();
  focusAfterRender = '#answer-input';
  scrollToTop();
  render();
}

function archiveAndContinue(again) {
  const session = state.activeSession;
  if (!session || session.phase !== 'complete') return;
  try {
    archiveCompletedSession(state, session);
  } catch (error) {
    toast(error?.message || '归档失败，请再试一次。', 'error');
    return;
  }
  persist();
  combo = 0;
  goalBurst = false;
  resetQuestionState();
  if (again) {
    startSession({ mode: 'smart' });
  } else {
    navigate('#today');
    if (location.hash === '#today') render();
  }
}

function pauseSession() {
  if (!state.activeSession) return;
  toast('这一组已经收好了。回首页点「继续」，接着背。', 'info', 3200);
  navigate('#today');
}

async function confirmExit() {
  const sessionId = state.activeSession?.id;
  if (!sessionId) return;
  const ok = await openConfirm({
    title: '先不背这一组了？',
    message: '这一组的作答进度会丢弃；已经获得的 XP 和已完成组数会保留。想等会儿接着背，可以点“先收好”。',
    confirmText: '退出本组',
    cancelText: '继续背',
    danger: true,
  });
  if (!ok || !state.activeSession || state.activeSession.id !== sessionId) return;
  abandonSession(state);
  combo = 0;
  goalBurst = false;
  resetQuestionState();
  persist();
  navigate('#today');
}

// ------------------------------------------------------------------ me ops
function downloadBackup() {
  try {
    const blob = new Blob([exportState(state)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const stamp = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `beiduofen-backup-${stamp}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('备份已导出。把它和安全的地方放在一起。', 'success');
  } catch (error) {
    toast('导出失败：浏览器不允许下载文件。', 'error');
  }
}

async function handleImportFile(file) {
  let text;
  try {
    text = await file.text();
  } catch {
    toast('读不到这个文件，请换一个再试。', 'error');
    return;
  }
  const ok = await openConfirm({
    title: '用这个备份覆盖当前进度？',
    message: `备份文件：${file.name || '未命名文件'}\n导入会替换当前的笔记、电子笔批注、XP 和复习进度。`,
    confirmText: '导入并覆盖',
    cancelText: '先不导入',
    danger: true,
  });
  if (!ok) return;
  let imported;
  try {
    imported = importState(text, now());
  } catch (error) {
    toast(error?.message || '这个备份文件不能用。', 'error', 4800);
    return;
  }
  state = imported;
  combo = 0;
  goalBurst = false;
  resetQuestionState();
  focusedAtomId = null;
  trailScroll.clear();
  persist();
  toast('备份导入成功，笔记和进度都回来了。', 'success', 4200);
  if (typeof location !== 'undefined' && location.hash === '#today') render();
  else navigate('#today');
}

async function resetDemo() {
  const ok = await openConfirm({
    title: '恢复为示例数据？',
    message: '现在的笔记、电子笔批注、XP 和复习进度都会被清空，并换回三篇示例笔记和初始进度。想保留的话，先导出备份。',
    confirmText: '恢复示例数据',
    cancelText: '先不恢复',
    danger: true,
  });
  if (!ok) return;
  state = resetState(now());
  combo = 0;
  goalBurst = false;
  resetQuestionState();
  focusedAtomId = null;
  trailScroll.clear();
  persist();
  toast('已恢复示例数据。', 'success');
  if (typeof location !== 'undefined' && location.hash === '#today') render();
  else navigate('#today');
}

// ------------------------------------------------------------------ events
function onAppClick(event) {
  const target = event.target.closest?.('[data-action]');
  if (!target || !app.contains(target)) return;
  const action = target.dataset.action;
  switch (action) {
    case 'start-smart':
      startSession({ mode: 'smart' });
      break;
    case 'start-note':
      startSession({ mode: 'smart', noteIds: [target.dataset.noteId] });
      break;
    case 'start-errors':
      startSession({ mode: 'errors', title: '错题回锅 · 只捞错题' });
      break;
    case 'resume-session':
      if (state.activeSession) navigate('#session');
      break;
    case 'exit-session':
      confirmExit();
      break;
    case 'pause-session':
      pauseSession();
      break;
    case 'next':
      advanceFromFeedback();
      break;
    case 'retry-round':
      startRetry();
      break;
    case 'rate-short':
      applyAnswer(target.dataset.rate === 'got' ? 'got' : 'almost');
      break;
    case 'archive-home':
      archiveAndContinue(false);
      break;
    case 'archive-again':
      archiveAndContinue(true);
      break;
    case 'path-node': {
      const scroller = target.closest('.g-trail-scroll');
      if (scroller) trailScroll.set(scroller.dataset.noteId, scroller.scrollLeft);
      focusedAtomId = target.dataset.atomId || null;
      focusAtomAfterRender = focusedAtomId;
      render();
      break;
    }
    case 'clear-focus':
      focusedAtomId = null;
      render();
      break;
    case 'toggle-sound':
      state.settings = state.settings || {};
      state.settings.sound = state.settings.sound === false;
      persist();
      focusAfterRender = '[data-action="toggle-sound"]';
      if (state.settings.sound) playChime('click', true);
      render();
      toast(state.settings.sound ? '答题音效已打开。' : '已安静：答题音效关闭。', 'info', 2200);
      break;
    case 'toggle-motion':
      state.settings = state.settings || {};
      state.settings.reduceMotion = state.settings.reduceMotion !== true;
      persist();
      applyMotionPreference(state);
      focusAfterRender = '[data-action="toggle-motion"]';
      render();
      toast(state.settings.reduceMotion ? '已减少动态效果，庆祝画面会安静一些。' : '已恢复动态效果。', 'info', 2600);
      break;
    case 'export-backup':
      downloadBackup();
      break;
    case 'import-backup':
      app.querySelector('#g-import-file')?.click();
      break;
    case 'reset-demo':
      resetDemo();
      break;
    default:
      break;
  }
}

function onAppSubmit(event) {
  const form = event.target.closest?.('form[data-form]');
  if (!form) return;
  event.preventDefault();
  if (form.dataset.form === 'cloze') {
    const input = form.querySelector('#answer-input');
    const value = String(input?.value || '').trim();
    if (!value) {
      toast('先写下你想到的答案，再交给小海马。', 'info', 2400);
      input?.focus();
      return;
    }
    draft = input.value;
    applyAnswer(value);
  } else if (form.dataset.form === 'short-draft') {
    const textarea = form.querySelector('#answer-input');
    draft = textarea ? textarea.value : draft;
    revealedShort = true;
    focusAfterRender = '[data-action="rate-short"][data-rate="got"]';
    render();
  }
}

function onAppInput(event) {
  if (event.target?.id === 'answer-input') draft = event.target.value;
}

async function onAppChange(event) {
  if (event.target?.id !== 'g-import-file') return;
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file) return;
  await handleImportFile(file);
}

function onStorage(event) {
  if (event.key !== STORAGE_KEY) return;
  state = loadState();
  render();
  consumeScopeNotice();
  toast('已同步另一个标签页里的进度。', 'info', 2600);
}

function onPageShow(event) {
  if (!event.persisted) return;
  state = loadState();
  render();
  consumeScopeNotice();
}

function wireEvents() {
  app.addEventListener('click', onAppClick);
  app.addEventListener('submit', onAppSubmit);
  app.addEventListener('input', onAppInput);
  app.addEventListener('change', onAppChange);
  app.addEventListener('scroll', (event) => {
    const el = event.target;
    if (el?.classList?.contains('g-trail-scroll')) trailScroll.set(el.dataset.noteId, el.scrollLeft);
  }, true);
  window.addEventListener('hashchange', onHashChange);
  window.addEventListener('storage', onStorage);
  window.addEventListener('pageshow', onPageShow);
}

// --------------------------------------------------------------------- boot
if (app) {
  state = loadState();
  wireEvents();
  render();
  consumeScopeNotice();
}
