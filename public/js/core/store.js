// Browser persistence. Everything lives under one localStorage key so notes,
// ink marks, spaced-repetition progress and an in-progress quiz stay together.

import { compileNote } from './compiler.js';
import { ensureDaily } from './engine.js';
import { ensureMajorLoaded, normalizeMajorsLoaded, normalizeProfile, scopedNotes } from './majors.js';
import { createSeedState, DAILY_GOAL_XP, SCHEMA_VERSION } from './seed.js';
import { uid } from './utils.js';

export const STORAGE_KEY = 'beiduofen:v1';
export const NOTE_COLORS = ['coral', 'teal', 'violet', 'amber'];

export function createMemoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return data.has(key) ? data.get(key) : null;
    },
    setItem(key, value) {
      data.set(key, String(value));
    },
    removeItem(key) {
      data.delete(key);
    },
    dump() {
      return Object.fromEntries(data);
    },
  };
}

function defaultStorage() {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizeNote(note, index, now) {
  return {
    id: String(note.id || `note_${index + 1}_${Date.now()}`),
    title: String(note.title || '未命名笔记').slice(0, 80),
    subject: String(note.subject || '通识').slice(0, 24),
    color: NOTE_COLORS.includes(note.color) ? note.color : NOTE_COLORS[index % NOTE_COLORS.length],
    content: String(note.content || ''),
    ink: Array.isArray(note.ink) ? note.ink.filter((s) => s && Array.isArray(s.points) && s.points.length) : [],
    createdAt: Number.isFinite(note.createdAt) ? note.createdAt : now,
    updatedAt: Number.isFinite(note.updatedAt) ? note.updatedAt : now,
  };
}

function normalizeActiveSession(session) {
  if (!isPlainObject(session)) return null;
  if (!Array.isArray(session.slots) || !session.slots.length) return null;
  if (!Array.isArray(session.pending) || !Array.isArray(session.retryQueue)) return null;
  if (!isPlainObject(session.stats)) return null;
  if (!['question', 'feedback', 'round_complete', 'complete'].includes(session.phase)) return null;
  return session;
}

/**
 * Validate + fill defaults for persisted/imported JSON. Throws on data that is
 * not a recognisable backup so import can report a useful error.
 */
export function normalizeState(input, now = Date.now()) {
  if (!isPlainObject(input) || !Array.isArray(input.notes)) {
    throw new Error('备份文件格式不正确：缺少 notes 列表。');
  }
  const seed = createSeedState(now);
  const notes = input.notes.map((n, i) => normalizeNote(isPlainObject(n) ? n : {}, i, now));
  const notesIds = new Set(notes.map((n) => n.id));
  if (notesIds.size !== notes.length) throw new Error('备份中有重复的笔记 ID，已取消导入。');

  const state = {
    schema: SCHEMA_VERSION,
    notes,
    progress: {},
    sessions: Array.isArray(input.sessions) ? input.sessions.filter(isPlainObject).slice(0, 30) : [],
    activeSession: normalizeActiveSession(input.activeSession),
    history: isPlainObject(input.history) ? { ...input.history } : {},
    daily: isPlainObject(input.daily)
      ? {
          date: String(input.daily.date || ''),
          xp: Math.max(0, Number(input.daily.xp) || 0),
          goal: Math.max(10, Number(input.daily.goal) || DAILY_GOAL_XP),
          groupsCompleted: Math.max(0, Number(input.daily.groupsCompleted) || 0),
          retryCleared: Math.max(0, Number(input.daily.retryCleared) || 0),
        }
      : { date: '', xp: 0, goal: DAILY_GOAL_XP, groupsCompleted: 0, retryCleared: 0 },
    user: {
      ...seed.user,
      ...(isPlainObject(input.user) ? input.user : {}),
      xp: Math.max(0, Number(input.user?.xp) || 0),
      streak: Math.max(0, Number(input.user?.streak) || 0),
      bestStreak: Math.max(0, Number(input.user?.bestStreak) || 0),
      totalCompleted: Math.max(0, Number(input.user?.totalCompleted) || 0),
      perfectGroups: Math.max(0, Number(input.user?.perfectGroups) || 0),
      retryClearedTotal: Math.max(0, Number(input.user?.retryClearedTotal) || 0),
    },
    settings: {
      sound: input.settings?.sound !== false,
      reduceMotion: input.settings?.reduceMotion === true,
    },
    seq: {
      note: Math.max(Number(input.seq?.note) || 0, notes.length + 10),
      session: Math.max(Number(input.seq?.session) || 0, 1),
    },
    profile: normalizeProfile(input.profile),
    majorsLoaded: normalizeMajorsLoaded(input.majorsLoaded),
    seededAt: Number(input.seededAt) || now,
  };

  if (isPlainObject(input.progress)) {
    for (const [atomId, entry] of Object.entries(input.progress)) {
      if (!isPlainObject(entry)) continue;
      const box = Math.max(0, Math.min(6, Number(entry.box) || 0));
      state.progress[atomId] = {
        box,
        dueAt: Number(entry.dueAt) || 0,
        reps: Math.max(0, Number(entry.reps) || 0),
        wrongCount: Math.max(0, Number(entry.wrongCount) || 0),
        lastReviewedAt: Number(entry.lastReviewedAt) || 0,
        lastWrongAt: entry.lastWrongAt == null ? null : Number(entry.lastWrongAt) || null,
      };
    }
  }

  if (state.profile.majorId) {
    ensureMajorLoaded(state, state.profile.majorId, now);
    const scopedIds = new Set(scopedNotes(state).map((note) => note.id));
    if (state.activeSession?.noteIds?.some((id) => !scopedIds.has(id))) {
      // 旧备份可能在还存在题组时被手动改写 profile。宁可让用户重新点开一组，
      // 也不要把范围外的题硬塞进当前目录（引擎会找不到对应 catalog）。
      state.activeSession = null;
    }
  }

  // ensureDaily archives an old day's XP before rolling the daily record.
  ensureDaily(state, now);
  return state;
}

export function loadState(storage = defaultStorage(), now = Date.now()) {
  let raw = null;
  try {
    raw = storage?.getItem(STORAGE_KEY) || null;
  } catch {
    raw = null;
  }
  if (raw) {
    try {
      return normalizeState(JSON.parse(raw), now);
    } catch (error) {
      // Keep an untouched copy for manual recovery, then continue with seed data.
      try {
        storage?.setItem(`${STORAGE_KEY}:corrupt-backup`, raw);
        storage?.removeItem(STORAGE_KEY);
      } catch {
        // Storage can be full/read-only; the app still works in memory.
      }
      if (typeof console !== 'undefined') console.warn('保存的数据损坏，已备份并使用示例数据。', error);
    }
  }
  const fresh = createSeedState(now);
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(fresh));
  } catch {
    // ignore quota / private-mode failures
  }
  return fresh;
}

export function saveState(state, storage = defaultStorage()) {
  if (!storage) return false;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch (error) {
    if (typeof console !== 'undefined') console.warn('无法写入本地存储。', error);
    return false;
  }
}

function nextNoteId(state) {
  state.seq = state.seq || { note: 10, session: 1 };
  let id;
  do {
    state.seq.note = (state.seq.note || 0) + 1;
    id = `note_${state.seq.note}`;
  } while (state.notes.some((n) => n.id === id));
  return id;
}

export function createNote(state, fields = {}, now = Date.now()) {
  const note = {
    id: nextNoteId(state),
    title: String(fields.title || '未命名笔记').slice(0, 80),
    subject: String(fields.subject || '通识').slice(0, 24),
    color: NOTE_COLORS.includes(fields.color) ? fields.color : NOTE_COLORS[state.notes.length % NOTE_COLORS.length],
    content: String(fields.content || ''),
    ink: Array.isArray(fields.ink) ? fields.ink : [],
    createdAt: now,
    updatedAt: now,
  };
  state.notes.unshift(note);
  return note;
}

export function getNote(state, noteId) {
  return state.notes.find((n) => n.id === noteId) || null;
}

export function updateNote(state, noteId, patch, now = Date.now()) {
  const note = getNote(state, noteId);
  if (!note) return null;
  if (patch.title !== undefined) note.title = String(patch.title).slice(0, 80) || '未命名笔记';
  if (patch.subject !== undefined) note.subject = String(patch.subject).slice(0, 24) || '通识';
  if (patch.content !== undefined) note.content = String(patch.content);
  if (patch.color !== undefined && NOTE_COLORS.includes(patch.color)) note.color = patch.color;
  note.updatedAt = now;
  return note;
}

export function updateNoteInk(state, noteId, ink, now = Date.now()) {
  const note = getNote(state, noteId);
  if (!note) return null;
  note.ink = Array.isArray(ink) ? ink : [];
  note.updatedAt = now;
  return note;
}

export function deleteNote(state, noteId) {
  const index = state.notes.findIndex((n) => n.id === noteId);
  if (index < 0) return false;
  const [note] = state.notes.splice(index, 1);
  for (const atom of compileNote(note)) delete state.progress[atom.id];
  if (state.activeSession?.noteIds?.includes(noteId)) state.activeSession = null;
  return true;
}

export function resetState(now = Date.now()) {
  return createSeedState(now);
}

export function exportState(state) {
  return JSON.stringify(state, null, 2);
}

export function importState(json, now = Date.now()) {
  let parsed;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error('这不是有效的 JSON 备份文件。');
  }
  if (parsed?.schema !== SCHEMA_VERSION) {
    throw new Error('备份版本不匹配：请选择由“背多分”导出的备份。');
  }
  return normalizeState(parsed, now);
}

export function newNoteId(state) {
  return nextNoteId(state);
}
