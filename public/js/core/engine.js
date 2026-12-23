// The review loop, XP economy, daily quests and simplified spaced repetition.
// Pure-ish functions over plain objects: no DOM, storage or network here.

import { compileNote, gradeVariant } from './compiler.js';
import { DAY, HOUR, MINUTE, dayKey, shiftDayKey, uid } from './utils.js';

export const BOX_INTERVALS = [0, 10 * MINUTE, DAY, 3 * DAY, 7 * DAY, 14 * DAY, 30 * DAY];
export const SESSION_SIZE = 10;
export const DAILY_GOAL_XP = 30;
export const XP_FIRST_TRY = 10;
export const XP_RETRY = 6;
export const XP_COMPLETE = 20;
export const XP_PERFECT = 10;
export const LEVEL_THRESHOLDS = [0, 100, 250, 450, 700, 1000, 1400, 1900, 2500];

export function buildAtomCatalog(notes) {
  const atoms = [];
  const byId = new Map();
  const byNote = new Map();
  for (const note of notes || []) {
    const compiled = compileNote(note).map((atom) => ({
      ...atom,
      noteTitle: note.title,
      subject: note.subject || '',
      noteColor: note.color || 'coral',
    }));
    byNote.set(note.id, compiled);
    for (const atom of compiled) {
      atoms.push(atom);
      byId.set(atom.id, atom);
    }
  }
  return { atoms, byId, byNote };
}

export function isErrorAtom(entry) {
  return Boolean(entry && entry.wrongCount > 0 && entry.box < 4);
}

/** 'new' | 'due' | 'learning' | 'mastered' for display and tests. */
export function atomStatus(entry, now = Date.now()) {
  if (!entry) return 'new';
  if (entry.dueAt <= now) return 'due';
  return entry.box >= 4 ? 'mastered' : 'learning';
}

export function getPoolStats(progress, atoms, now = Date.now()) {
  const stats = { total: atoms.length, due: 0, newCount: 0, learning: 0, mastered: 0, errors: 0 };
  for (const atom of atoms) {
    const entry = progress[atom.id];
    if (!entry) {
      stats.newCount += 1;
      continue;
    }
    if (entry.dueAt <= now) stats.due += 1;
    if (entry.box >= 4) stats.mastered += 1;
    else stats.learning += 1;
    if (isErrorAtom(entry)) stats.errors += 1;
  }
  return stats;
}

export function getNoteStats(state, noteId, catalog, now = Date.now()) {
  return getPoolStats(state.progress || {}, catalog.byNote.get(noteId) || [], now);
}

export function getOverallStats(state, catalog, now = Date.now()) {
  return getPoolStats(state.progress || {}, catalog.atoms, now);
}

export function scoreCandidate(entry, now = Date.now()) {
  if (!entry) return 55;
  let score;
  if (entry.dueAt <= now) {
    const overdueHours = Math.max(0, (now - entry.dueAt) / HOUR);
    score = 70 + (6 - entry.box) * 5 + Math.min(24, overdueHours * 0.25);
  } else {
    score = 20 + (6 - entry.box);
  }
  if (entry.wrongCount > 0) score += 8;
  return score;
}

/**
 * Pick up to `limit` distinct atoms. Candidates are scored per subject, then
 * taken round-robin so a 10-question group usually spans all chosen subjects.
 */
export function selectSessionAtoms({ state, catalog, noteIds = [], mode = 'smart', limit = SESSION_SIZE, now = Date.now() }) {
  let scopeIds = Array.isArray(noteIds) && noteIds.length ? noteIds : (state.notes || []).map((n) => n.id);
  scopeIds = [...new Set(scopeIds)];
  const buckets = [];
  for (const noteId of scopeIds) {
    let atoms = [...(catalog.byNote.get(noteId) || [])];
    if (mode === 'errors') {
      atoms = atoms.filter((atom) => isErrorAtom(state.progress?.[atom.id]));
    }
    atoms.sort((a, b) => scoreCandidate(state.progress?.[b.id], now) - scoreCandidate(state.progress?.[a.id], now));
    if (atoms.length) buckets.push(atoms);
  }
  const picked = [];
  const max = Math.max(1, Math.floor(limit));
  while (picked.length < max && buckets.some((b) => b.length)) {
    for (const bucket of buckets) {
      if (picked.length >= max) break;
      if (bucket.length) picked.push(bucket.shift());
    }
  }
  return picked;
}

function labelForSession(noteIds, mode, notes, title) {
  if (title) return title;
  if (mode === 'errors') return '错题小灶';
  if (noteIds.length === 1) {
    const note = (notes || []).find((n) => n.id === noteIds[0]);
    return `${note?.subject || note?.title || '单科'} · 专项冲刺`;
  }
  return '智能混合复习';
}

/**
 * Create a group. Every slot is bound to one distinct atom for the whole
 * session; only the variant shown may change between rounds.
 */
export function createSession({ state, catalog, noteIds = [], mode = 'smart', limit = SESSION_SIZE, now = Date.now(), id = null, title = null }) {
  const picked = selectSessionAtoms({ state, catalog, noteIds, mode, limit, now });
  if (!picked.length) return null;
  ensureDaily(state, now);
  const effectiveNoteIds = [...new Set(picked.map((a) => a.noteId))];
  const session = {
    id: id || uid('sess'),
    createdAt: now,
    startedAt: now,
    finishedAt: null,
    title: labelForSession(effectiveNoteIds, mode, state.notes, title),
    mode,
    noteIds: effectiveNoteIds,
    limit: picked.length,
    round: 1,
    phase: 'question',
    slots: picked.map((atom) => ({
      atomId: atom.id,
      variantId: null,
      lastVariantId: null,
      attempts: 0,
      wrongCount: 0,
      cleared: false,
      usedVariantIds: [],
    })),
    pending: picked.map((_, i) => i),
    retryQueue: [],
    current: null,
    lastAnswer: null,
    stats: { questions: 0, firstTryCorrect: 0, retryCorrect: 0, wrong: 0 },
    earnedXP: 0,
    bonusXP: 0,
    completionAwarded: false,
  };
  askNext(session, catalog, now);
  return session;
}

function askNext(session, catalog, now) {
  if (!session.pending.length) {
    throw new Error('没有待作答的题位。');
  }
  const slotIndex = session.pending.shift();
  const slot = session.slots[slotIndex];
  const atom = catalog.byId.get(slot.atomId);
  if (!atom || !atom.variants?.length) {
    throw new Error('这组题引用的笔记已被删除，请结束本组后重新开始。');
  }
  const used = new Set([...(slot.usedVariantIds || []), slot.lastVariantId].filter(Boolean));
  let variant = atom.variants.find((v) => !used.has(v.id));
  if (!variant) variant = atom.variants.find((v) => v.id !== slot.lastVariantId);
  if (!variant) variant = atom.variants[0];
  session.current = { slotIndex, variantId: variant.id, round: session.round, askedAt: now };
  slot.lastVariantId = variant.id;
  slot.variantId = variant.id;
  slot.usedVariantIds = [...used, variant.id];
  session.phase = 'question';
  session.lastAnswer = null;
  return { slot, atom, variant };
}

export function getCurrentQuestion(session, catalog) {
  if (!session?.current) return null;
  const slot = session.slots[session.current.slotIndex];
  const atom = slot ? catalog.byId.get(slot.atomId) : null;
  const variant = atom?.variants.find((v) => v.id === session.current.variantId) || null;
  if (!slot || !atom || !variant) return null;
  return {
    slot,
    slotIndex: session.current.slotIndex,
    atom,
    variant,
    round: session.current.round,
    askedAt: session.current.askedAt,
  };
}

export function getSessionProgress(session) {
  if (!session) return null;
  const total = session.slots.length;
  const cleared = session.slots.filter((s) => s.cleared).length;
  const remainingSlots = total - cleared;
  return {
    total,
    cleared,
    remainingSlots,
    round: session.round,
    currentRoundRemaining: session.pending.length + (session.current ? 1 : 0),
    retryCount: session.retryQueue.length,
    percent: total ? Math.round((cleared / total) * 100) : 0,
  };
}

export function ensureDaily(state, now = Date.now()) {
  const today = dayKey(now);
  const yesterday = shiftDayKey(now, -1);
  if (!state.history) state.history = {};
  if (!state.daily || state.daily.date !== today) {
    if (state.daily?.date) {
      state.history[state.daily.date] = Math.max(
        state.history[state.daily.date] || 0,
        state.daily.xp || 0,
      );
    }
    const goal = state.daily?.goal || DAILY_GOAL_XP;
    state.daily = { date: today, xp: 0, goal, groupsCompleted: 0, retryCleared: 0 };
  }
  if (!state.user) state.user = {};
  if (state.user.lastGoalDate && state.user.lastGoalDate < yesterday && (state.user.streak || 0) > 0) {
    state.user.streak = 0;
  }
  return state.daily;
}

/** Add XP, keep history in sync, and award the streak once per goal day. */
export function addXP(state, amount, now = Date.now()) {
  const daily = ensureDaily(state, now);
  const delta = Number(amount) || 0;
  state.user.xp = Math.max(0, (state.user.xp || 0) + delta);
  daily.xp = Math.max(0, (daily.xp || 0) + delta);
  state.history[daily.date] = daily.xp;
  let goalJustReached = false;
  if (daily.xp >= daily.goal && state.user.lastGoalDate !== daily.date) {
    state.user.streak = state.user.lastGoalDate === shiftDayKey(now, -1) ? (state.user.streak || 0) + 1 : 1;
    state.user.lastGoalDate = daily.date;
    state.user.bestStreak = Math.max(state.user.bestStreak || 0, state.user.streak);
    goalJustReached = true;
  }
  return { xpAdded: delta, goalJustReached, daily };
}

/**
 * Simplified Leitner boxes. First-try success promotes one box; a wrong answer
 * drops a box and becomes due now; a retry success never promotes a box.
 */
export function applyAttempt(state, atomId, correct, wasFirstTry, now = Date.now()) {
  const prev = state.progress?.[atomId];
  const boxBefore = prev?.box ?? 0;
  let boxAfter;
  let dueAt;
  if (correct) {
    boxAfter = wasFirstTry ? Math.min(6, boxBefore + 1) : Math.max(1, boxBefore);
    dueAt = now + BOX_INTERVALS[boxAfter];
  } else {
    boxAfter = Math.max(0, boxBefore - 1);
    dueAt = now;
  }
  const next = {
    box: boxAfter,
    dueAt,
    reps: (prev?.reps || 0) + (correct ? 1 : 0),
    wrongCount: (prev?.wrongCount || 0) + (correct ? 0 : 1),
    lastReviewedAt: now,
    lastWrongAt: correct ? (prev?.lastWrongAt ?? null) : now,
  };
  state.progress[atomId] = next;
  return { boxBefore, boxAfter, dueAt, intervalMs: dueAt - now };
}

export function submitAnswer(session, catalog, response, state, now = Date.now()) {
  if (!session || session.phase !== 'question' || !session.current) {
    throw new Error('当前不在答题阶段。');
  }
  const question = getCurrentQuestion(session, catalog);
  if (!question) throw new Error('当前题目已失效，请结束本组后重新开始。');
  const { slot, slotIndex, atom, variant } = question;
  ensureDaily(state, now);
  const wasFirstTry = slot.attempts === 0;
  const correct = gradeVariant(variant, response);
  const round = session.round;
  slot.attempts += 1;
  session.stats.questions += 1;

  let xpEarned = 0;
  if (correct) {
    slot.cleared = true;
    if (wasFirstTry) {
      session.stats.firstTryCorrect += 1;
      xpEarned = XP_FIRST_TRY;
    } else {
      session.stats.retryCorrect += 1;
      xpEarned = XP_RETRY;
    }
  } else {
    slot.cleared = false;
    slot.wrongCount += 1;
    session.stats.wrong += 1;
    session.retryQueue.push(slotIndex);
  }

  const schedule = applyAttempt(state, atom.id, correct, wasFirstTry, now);

  if (correct && !wasFirstTry) {
    ensureDaily(state, now);
    state.daily.retryCleared = (state.daily.retryCleared || 0) + 1;
    state.user.retryClearedTotal = (state.user.retryClearedTotal || 0) + 1;
  }
  if (xpEarned > 0) {
    addXP(state, xpEarned, now);
    session.earnedXP += xpEarned;
  }

  session.lastAnswer = {
    slotIndex,
    atomId: atom.id,
    variantId: variant.id,
    response,
    correct,
    wasFirstTry,
    xpEarned,
    round,
    at: now,
    schedule,
  };
  session.phase = 'feedback';
  return session.lastAnswer;
}

function completeSession(state, session, now) {
  if (session.phase === 'complete') return session;
  if (!session.slots.every((s) => s.cleared)) {
    throw new Error('还有题位没有清空，不能结算。');
  }
  ensureDaily(state, now);
  const bonus = XP_COMPLETE + (session.stats.wrong === 0 ? XP_PERFECT : 0);
  addXP(state, bonus, now);
  session.earnedXP += bonus;
  session.bonusXP = bonus;
  session.completionAwarded = true;
  state.user.totalCompleted = (state.user.totalCompleted || 0) + 1;
  if (session.stats.wrong === 0) state.user.perfectGroups = (state.user.perfectGroups || 0) + 1;
  ensureDaily(state, now);
  state.daily.groupsCompleted = (state.daily.groupsCompleted || 0) + 1;
  session.phase = 'complete';
  session.current = null;
  session.finishedAt = now;
  return session;
}

/**
 * Call after showing feedback. Moves to the next fresh question, the round
 * report, or the completion screen; state XP is awarded on completion here.
 */
export function advanceAfterFeedback(session, catalog, state, now = Date.now()) {
  if (!session || session.phase !== 'feedback') throw new Error('现在不能进入下一题。');
  session.current = null;
  if (session.pending.length > 0) {
    askNext(session, catalog, now);
    return { phase: session.phase, session };
  }
  if (session.retryQueue.length > 0) {
    session.phase = 'round_complete';
    return { phase: session.phase, session };
  }
  completeSession(state, session, now);
  return { phase: session.phase, session };
}

/** Start a fresh retry round with only this round's wrong slots, fresh variants. */
export function startRetryRound(session, catalog, now = Date.now()) {
  if (session.phase !== 'round_complete') throw new Error('只有轮次小结后才能开始错题回炉。');
  if (!session.retryQueue.length) throw new Error('本轮没有需要回炉的错题。');
  session.pending = session.retryQueue;
  session.retryQueue = [];
  session.round += 1;
  session.current = null;
  askNext(session, catalog, now);
  return session;
}

/** Move a completed group into history and clear the active session. */
export function archiveCompletedSession(state, session) {
  if (!session || session.phase !== 'complete') throw new Error('只能归档已完成的会话。');
  const attempts = session.stats.questions;
  const correctAttempts = session.stats.firstTryCorrect + session.stats.retryCorrect;
  const summary = {
    id: session.id,
    title: session.title,
    startedAt: session.startedAt,
    finishedAt: session.finishedAt,
    total: session.slots.length,
    attempts,
    firstTryCorrect: session.stats.firstTryCorrect,
    retryCorrect: session.stats.retryCorrect,
    wrong: session.stats.wrong,
    rounds: session.round,
    earnedXP: session.earnedXP,
    bonusXP: session.bonusXP,
    perfect: session.stats.wrong === 0,
    accuracy: attempts ? Math.round((correctAttempts / attempts) * 100) : 100,
    noteIds: [...session.noteIds],
  };
  state.sessions = [summary, ...(state.sessions || [])].slice(0, 30);
  if (!state.activeSession || state.activeSession.id === session.id) state.activeSession = null;
  return summary;
}

export function abandonSession(state) {
  state.activeSession = null;
}

export function getLevelInfo(xp) {
  const safeXP = Math.max(0, Number(xp) || 0);
  let idx = 0;
  for (let i = 0; i < LEVEL_THRESHOLDS.length; i += 1) {
    if (safeXP >= LEVEL_THRESHOLDS[i]) idx = i;
  }
  const currentFloor = LEVEL_THRESHOLDS[idx];
  const nextAt = LEVEL_THRESHOLDS[idx + 1] ?? null;
  const progressPct = nextAt === null ? 100 : Math.round(((safeXP - currentFloor) / (nextAt - currentFloor)) * 100);
  return {
    level: idx + 1,
    currentFloor,
    nextAt,
    progressPct,
    toNext: nextAt === null ? 0 : nextAt - safeXP,
  };
}

export function getDailyQuests(state) {
  const daily = state.daily || {};
  const goal = daily.goal || DAILY_GOAL_XP;
  const xp = Math.min(daily.xp || 0, goal);
  const groups = Math.min(daily.groupsCompleted || 0, 1);
  const retries = Math.min(daily.retryCleared || 0, 3);
  return [
    { id: 'xp', icon: '⚡', title: `赚到 ${goal} XP`, current: xp, target: goal, done: xp >= goal },
    { id: 'group', icon: '🔄', title: '完成 1 组循环刷题', current: groups, target: 1, done: groups >= 1 },
    { id: 'retry', icon: '🧯', title: '清掉 3 道错题', current: retries, target: 3, done: retries >= 3 },
  ];
}

export function getWeekActivity(state, now = Date.now()) {
  const out = [];
  const goal = state.daily?.goal || DAILY_GOAL_XP;
  const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
  for (let i = 6; i >= 0; i -= 1) {
    const ts = now - i * DAY;
    const key = dayKey(ts);
    const xp = key === state.daily?.date ? (state.daily?.xp || 0) : (state.history?.[key] || 0);
    out.push({
      key,
      label: i === 0 ? '今天' : `周${weekdays[new Date(ts).getDay()]}`,
      xp,
      met: xp >= goal,
    });
  }
  return out;
}

export function getAchievements(state) {
  const user = state.user || {};
  return [
    { id: 'first', icon: '🌱', name: '第一口知识', desc: '完成第 1 组循环刷题', earned: (user.totalCompleted || 0) >= 1 },
    { id: 'perfect', icon: '💎', name: '一遍过', desc: '一组 10 题零失误', earned: (user.perfectGroups || 0) >= 1 },
    { id: 'streak', icon: '🔥', name: '连击小火苗', desc: '连续 3 天达成目标', earned: (user.bestStreak || 0) >= 3 },
    { id: 'week', icon: '🏆', name: '七日不断更', desc: '连续 7 天达成目标', earned: (user.bestStreak || 0) >= 7 },
    { id: 'xp', icon: '⭐', name: '六年级学长', desc: '累计获得 500 XP', earned: (user.xp || 0) >= 500 },
    { id: 'notes', icon: '📚', name: '笔记收藏家', desc: '拥有 3 篇以上笔记', earned: (state.notes?.length || 0) >= 3 },
  ];
}
