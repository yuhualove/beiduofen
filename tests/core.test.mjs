import test from 'node:test';
import assert from 'node:assert/strict';

import {
  compileNote,
  compileNoteDetailed,
  gradeVariant,
} from '../public/js/core/compiler.js';
import {
  BOX_INTERVALS,
  addXP,
  advanceAfterFeedback,
  applyAttempt,
  archiveCompletedSession,
  buildAtomCatalog,
  createSession,
  ensureDaily,
  getAchievements,
  getCurrentQuestion,
  getDailyQuests,
  getOverallStats,
  getPoolStats,
  getSessionProgress,
  getWeekActivity,
  isErrorAtom,
  selectSessionAtoms,
  startRetryRound,
  submitAnswer,
} from '../public/js/core/engine.js';
import { createSeedState } from '../public/js/core/seed.js';
import {
  STORAGE_KEY,
  createMemoryStorage,
  createNote,
  deleteNote,
  exportState,
  getNote,
  importState,
  loadState,
  normalizeState,
  saveState,
  updateNote,
  updateNoteInk,
} from '../public/js/core/store.js';
import { HOUR, MINUTE, normalizeAnswer } from '../public/js/core/utils.js';
import {
  MAJORS,
  MAJOR_NOTE_BLUEPRINTS,
  clearScope,
  createDefaultProfile,
  ensureMajorLoaded,
  hasActiveScope,
  normalizeMajorsLoaded,
  normalizeProfile,
  scopeLabel,
  scopePillLabel,
  scopedNotes,
  setScope,
} from '../public/js/core/majors.js';

const NOW = new Date(2026, 11, 22, 10, 0, 0).getTime();
const DAY = 24 * HOUR;

function fresh() {
  const state = createSeedState(NOW);
  const catalog = buildAtomCatalog(state.notes);
  return { state, catalog };
}

function answer(session, catalog, state, correct = true, now = NOW) {
  const q = getCurrentQuestion(session, catalog);
  assert.ok(q, 'there should be a current question');
  const response = q.variant.type === 'cloze' ? (correct ? q.variant.answer : '一定不对的答案') : (correct ? 'got' : 'almost');
  const result = submitAnswer(session, catalog, response, state, now);
  return { q, result };
}

test('compiler: definitions produce recall, concept cloze and keyword cloze', () => {
  const note = {
    id: 'note_a',
    content: [
      '# 生物化学',
      '## 核心定义',
      '**光合作用**：绿色植物利用==光能==，把二氧化碳和水合成有机物并释放氧气的过程。',
      '### 光反应三步走',
      '- 第一步 · 光反应：类囊体薄膜上发生水的光解。',
      '- 第二步 · 暗反应：叶绿体基质中固定二氧化碳。',
      '## 补充',
      '线粒体是细胞进行==有氧呼吸==的主要场所。',
    ].join('\n'),
  };
  const { atoms, warnings } = compileNoteDetailed(note);
  assert.equal(atoms.length, 3);
  assert.deepEqual(warnings, []);

  const def = atoms.find((a) => a.title === '光合作用');
  assert.equal(def.kind, 'definition');
  assert.equal(def.variants.length, 3);
  assert.equal(def.variants[0].type, 'short');
  assert.equal(def.variants[0].label, '简答 · 回忆定义');
  assert.ok(def.variants[0].prompt.includes('光合作用'));
  assert.ok(def.variants[0].keyPoints.includes('光能'));
  assert.equal(def.variants[1].answer, '光合作用');
  assert.ok(def.variants[1].prompt.includes('______'));
  assert.equal(def.variants[2].answer, '光能');
  assert.ok(def.variants[2].prompt.includes('______'));
  assert.equal(def.variants[2].prompt.includes('光能'), false);

  const list = atoms.find((a) => a.title === '光反应三步走');
  assert.equal(list.kind, 'list');
  assert.equal(list.variants.length, 3);
  assert.equal(list.variants[0].type, 'short');
  assert.ok(list.variants[0].answer.includes('第一步 · 光反应'));
  assert.equal(list.variants[1].answer, '第一步 · 光反应');
  assert.ok(list.variants[1].accept.includes('光反应'));
  assert.ok(list.variants[1].prompt.includes('类囊体薄膜'));
  assert.equal(list.variants[2].answer, '第二步 · 暗反应');

  const fact = atoms.find((a) => a.kind === 'fact');
  assert.ok(fact);
  assert.equal(fact.variants[0].answer, '有氧呼吸');
  assert.ok(fact.variants[0].prompt.includes('______'));
  assert.ok(fact.variants[0].prompt.includes('线粒体'));
});

test('compiler: ids are deterministic, note-scoped and unique', () => {
  const note = {
    id: 'n_scoped',
    content: '**A**：甲 ==乙==\n**A**：甲 ==乙==\n### 同名列表\n- 要点：说明一\n- 要点二',
  };
  const a = compileNote(note);
  const b = compileNote({ ...note });
  assert.deepEqual(a.map((x) => x.id), b.map((x) => x.id));
  assert.equal(new Set(a.map((x) => x.id)).size, a.length);
  assert.ok(a.every((atom) => atom.id.startsWith('n_scoped:')));
  assert.ok(a.every((atom) => atom.variants.length >= 1));
  const variantIds = a.flatMap((atom) => atom.variants.map((v) => v.id));
  assert.equal(new Set(variantIds).size, variantIds.length);
  assert.notDeepEqual(compileNote({ ...note, id: 'other' }).map((x) => x.id), a.map((x) => x.id));
});

test('compiler: seed notes compile to 27 non-empty atoms with at least two variants', () => {
  const { state, catalog } = fresh();
  assert.equal(catalog.atoms.length, 27);
  assert.deepEqual([...catalog.byNote.values()].map((a) => a.length), [9, 9, 9]);
  assert.ok(catalog.atoms.every((a) => a.variants.length >= 2));
  assert.ok(catalog.atoms.every((a) => a.variants.some((v) => v.type === 'short')));
  const titles = catalog.atoms.map((a) => a.title);
  assert.ok(titles.includes('议程设置'));
  assert.ok(titles.includes('动作电位'));
  assert.ok(titles.includes('满意原则'));
  assert.equal(new Set(catalog.atoms.map((a) => a.id)).size, 27);
  assert.equal(state.notes.length, 3);
  assert.deepEqual(getOverallStats(state, catalog, NOW), {
    total: 27, due: 9, newCount: 6, learning: 15, mastered: 6, errors: 6,
  });
  // No fill-in-the-blank prompt should show its own answer.
  for (const atom of catalog.atoms) {
    for (const variant of atom.variants.filter((v) => v.type === 'cloze')) {
      if (!variant.prompt.includes('______')) {
        // List "give the detail, name the point" variants are reverse clozes:
        // they don't need a blank, but they still must not reveal the heading.
        assert.equal(atom.kind, 'list', `${atom.id} ${variant.id} needs a blank`);
      }
      assert.equal(variant.prompt.includes(variant.answer), false, `${atom.title} / ${variant.label} leaks "${variant.answer}"`);
    }
  }
});

test('grading: normalisation, synonyms and honest short-answer self-rating', () => {
  assert.equal(normalizeAnswer(' Na⁺ 内 流！'), 'na+内流');
  assert.equal(normalizeAnswer('Ｎａ＋内流。'), 'na+内流');
  const def = compileNote({ id: 'g', content: '**钠泵**：通过==主动转运==，消耗 ATP，把 Na⁺ 泵出细胞。' });
  const [atom] = def;
  const short = atom.variants[0];
  const concept = atom.variants[1];
  const keyword = atom.variants[2];
  assert.equal(gradeVariant(concept, ' 钠 泵！'), true);
  assert.equal(gradeVariant(concept, '钠钾泵'), false);
  assert.equal(gradeVariant(keyword, '主动 转运。'), true);
  assert.equal(gradeVariant(keyword, '被动转运'), false);
  assert.equal(gradeVariant(short, 'got'), true);
  assert.equal(gradeVariant(short, 'almost'), false);
  assert.equal(gradeVariant(short, 'anything else'), false);
  const list = compileNote({ id: 'g', content: '### 两层\n- 第一层 · 知晓：意识到议题。\n- 第二层 · 显著：认为议题重要。' })[0];
  const firstCloze = list.variants[1];
  assert.equal(gradeVariant(firstCloze, '第一层 · 知晓'), true);
  assert.equal(gradeVariant(firstCloze, '知晓'), true);
  assert.equal(gradeVariant(firstCloze, '显著'), false);
});

test('selection: a standard group has 10 distinct atoms, three subjects and due-first priority', () => {
  const { state, catalog } = fresh();
  const picked = selectSessionAtoms({ state, catalog, now: NOW });
  assert.equal(picked.length, 10);
  assert.equal(new Set(picked.map((a) => a.id)).size, 10);
  const counts = {};
  for (const a of picked) counts[a.noteId] = (counts[a.noteId] || 0) + 1;
  assert.deepEqual(counts, { seed_note_1: 4, seed_note_2: 3, seed_note_3: 3 });
  for (const a of picked.slice(0, 9)) {
    assert.ok(state.progress[a.id], 'due atom has progress');
    assert.ok(state.progress[a.id].dueAt <= NOW, 'first nine are due now');
  }
  assert.equal(state.progress[picked[9].id], undefined, 'tenth slot is a new atom');

  const small = selectSessionAtoms({ state, catalog, limit: 3, now: NOW });
  assert.equal(small.length, 3);
  assert.equal(new Set(small.map((a) => a.noteId)).size, 3);

  const errors = selectSessionAtoms({ state, catalog, mode: 'errors', now: NOW });
  assert.equal(errors.length, 6);
  assert.ok(errors.every((a) => isErrorAtom(state.progress[a.id])));
  assert.equal(selectSessionAtoms({ state, catalog: buildAtomCatalog([{ ...state.notes[0], id: 'seed_note_1', content: '' }]), now: NOW }).length, 0);
  state.progress = {};
  assert.equal(selectSessionAtoms({ state, catalog, mode: 'errors', now: NOW }).length, 0);
  assert.equal(createSession({ state, catalog, mode: 'errors', now: NOW }), null);
});

test('loop: one wrong answer triggers a retry round with a fresh variant; all-clear completes', () => {
  const { state, catalog } = fresh();
  const session = createSession({ state, catalog, now: NOW, id: 'test_session' });
  assert.equal(session.slots.length, 10);
  assert.equal(session.round, 1);
  assert.equal(session.phase, 'question');
  assert.equal(session.pending.length, 9);
  assert.equal(new Set(session.slots.map((s) => s.atomId)).size, 10);
  assert.equal(state.progress[session.slots[0].atomId].box, 1);

  // Round 1: deliberately miss slot 0, get the other nine right.
  const first = answer(session, catalog, state, false);
  const failedAtomId = first.q.atom.id;
  const failedVariantId = first.q.variant.id;
  assert.deepEqual(first.result, {
    ...session.lastAnswer,
    correct: false,
    wasFirstTry: true,
    xpEarned: 0,
  });
  assert.equal(session.phase, 'feedback');
  assert.equal(first.q.slot.cleared, false);
  assert.equal(session.retryQueue.length, 1);
  assert.equal(state.progress[failedAtomId].box, 0);
  assert.ok(state.progress[failedAtomId].dueAt <= NOW);
  advanceAfterFeedback(session, catalog, state, NOW);
  for (let i = 1; i < 10; i += 1) {
    assert.equal(session.phase, 'question');
    answer(session, catalog, state, true);
    advanceAfterFeedback(session, catalog, state, NOW);
  }
  assert.equal(session.phase, 'round_complete');
  assert.equal(session.current, null);
  assert.deepEqual(session.retryQueue, [0]);
  assert.equal(session.pending.length, 0);
  assert.equal(session.stats.questions, 10);
  assert.equal(session.stats.firstTryCorrect, 9);
  assert.equal(session.stats.wrong, 1);
  assert.equal(session.stats.retryCorrect, 0);
  assert.equal(session.earnedXP, 90);
  assert.equal(session.slots.filter((s) => s.cleared).length, 9);
  assert.equal(state.daily.groupsCompleted, 0);

  // Round 2: the only question is the failed slot, with a new variant.
  startRetryRound(session, catalog, NOW);
  assert.equal(session.round, 2);
  assert.equal(session.pending.length, 0);
  assert.equal(session.phase, 'question');
  const retry1 = getCurrentQuestion(session, catalog);
  assert.equal(retry1.atom.id, failedAtomId);
  assert.equal(retry1.round, 2);
  assert.notEqual(retry1.variant.id, failedVariantId);
  assert.notEqual(retry1.variant.label, '简答 · 回忆定义');
  assert.deepEqual(session.slots.map((s) => s.atomId).slice(0, 1), [failedAtomId]);
  assert.equal(session.slots.length, 10);

  // Miss the retry too: it comes back again, and no XP is awarded.
  const wrongRetry = answer(session, catalog, state, false);
  const retryVariant2 = wrongRetry.q.variant.id;
  assert.equal(wrongRetry.result.correct, false);
  assert.equal(wrongRetry.result.xpEarned, 0);
  advanceAfterFeedback(session, catalog, state, NOW);
  assert.equal(session.phase, 'round_complete');
  assert.deepEqual(session.retryQueue, [0]);
  assert.equal(session.earnedXP, 90);
  assert.equal(state.daily.groupsCompleted, 0);

  startRetryRound(session, catalog, NOW);
  assert.equal(session.round, 3);
  const retry2 = getCurrentQuestion(session, catalog);
  assert.notEqual(retry2.variant.id, retryVariant2);
  assert.notEqual(retry2.variant.id, failedVariantId);
  const right = answer(session, catalog, state, true);
  assert.equal(right.result.correct, true);
  assert.equal(right.result.wasFirstTry, false);
  assert.equal(right.result.xpEarned, 6);
  const step = advanceAfterFeedback(session, catalog, state, NOW);
  assert.equal(step.phase, 'complete');
  assert.equal(session.phase, 'complete');
  assert.ok(session.slots.every((s) => s.cleared));
  assert.equal(session.bonusXP, 20); // not perfect, no +10
  assert.equal(session.earnedXP, 116);
  assert.equal(session.completionAwarded, true);
  assert.equal(session.stats.questions, 12);
  assert.equal(state.daily.groupsCompleted, 1);
  assert.equal(state.daily.retryCleared, 2); // seed 1 + this successful retry
  assert.equal(state.daily.xp, 20 + 90 + 6 + 20);
  assert.equal(state.user.xp, 640 + 116);
  assert.equal(state.user.totalCompleted, 5);
  assert.equal(state.user.perfectGroups, 1);
  assert.equal(state.user.streak, 5);
  assert.equal(state.user.lastGoalDate, '2026-12-22');
  assert.equal(state.daily.xp, state.history['2026-12-22']);
  // Retry-correct never promotes the box above its pre-session value.
  assert.equal(state.progress[failedAtomId].box, 1);
  assert.equal(state.progress[failedAtomId].dueAt, NOW + BOX_INTERVALS[1]);
  assert.equal(state.progress[failedAtomId].wrongCount, 3); // seeded 1 + two misses

  // Completion is idempotent and the guard blocks double awarding.
  assert.throws(() => advanceAfterFeedback(session, catalog, state, NOW), /不能进入下一题/);
  assert.throws(() => submitAnswer(session, catalog, 'got', state, NOW), /答题阶段/);
  assert.equal(state.user.xp, 756);
  const summary = archiveCompletedSession(state, session);
  assert.equal(state.activeSession, null);
  assert.equal(state.sessions.length, 1);
  assert.equal(summary.attempts, 12);
  assert.equal(summary.total, 10);
  assert.equal(summary.rounds, 3);
  assert.equal(summary.firstTryCorrect, 9);
  assert.equal(summary.retryCorrect, 1);
  assert.equal(summary.wrong, 2);
  assert.equal(summary.accuracy, 83);
  assert.equal(summary.perfect, false);
  assert.equal(summary.earnedXP, 116);
  assert.equal(summary.bonusXP, 20);
  assert.equal(getDailyQuests(state).find((q) => q.id === 'group').done, true);
});

test('loop: a perfect first round completes with the perfect bonus', () => {
  const { state, catalog } = fresh();
  const session = createSession({ state, catalog, now: NOW, id: 'perfect' });
  while (session.phase === 'question') {
    answer(session, catalog, state, true);
    advanceAfterFeedback(session, catalog, state, NOW);
  }
  assert.equal(session.phase, 'complete');
  assert.equal(session.round, 1);
  assert.equal(session.stats.firstTryCorrect, 10);
  assert.equal(session.bonusXP, 30);
  assert.equal(session.earnedXP, 130);
  assert.equal(state.daily.xp, 150);
  assert.equal(state.user.xp, 770);
  assert.equal(state.user.totalCompleted, 5);
  assert.equal(state.user.perfectGroups, 2);
  assert.equal(state.user.streak, 5);
  assert.equal(state.daily.retryCleared, 1);
  assert.equal(state.daily.groupsCompleted, 1);
  assert.equal(getSessionProgress(session).cleared, 10);
  const summary = archiveCompletedSession(state, session);
  assert.equal(summary.perfect, true);
  assert.equal(summary.accuracy, 100);
  assert.equal(summary.bonusXP, 30);
  assert.equal(state.sessions.length, 1);
});

test('schedule: Leitner boxes, wrong-now, retry-correct no promotion', () => {
  const state = { progress: {} };
  let s = applyAttempt(state, 'a', true, true, NOW);
  assert.deepEqual(s, { boxBefore: 0, boxAfter: 1, dueAt: NOW + BOX_INTERVALS[1], intervalMs: 10 * MINUTE });
  s = applyAttempt(state, 'a', true, true, NOW + 11 * MINUTE);
  assert.equal(s.boxAfter, 2);
  assert.equal(s.dueAt, NOW + 11 * MINUTE + DAY);
  assert.equal(state.progress.a.wrongCount, 0);
  s = applyAttempt(state, 'a', false, true, NOW + HOUR);
  assert.equal(s.boxAfter, 1); // 2 → 1
  assert.equal(s.dueAt, NOW + HOUR);
  assert.equal(state.progress.a.wrongCount, 1);
  s = applyAttempt(state, 'a', true, false, NOW + 2 * HOUR);
  assert.equal(s.boxAfter, 1); // retry success does not promote
  assert.equal(s.intervalMs, BOX_INTERVALS[1]);
  assert.equal(state.progress.a.lastWrongAt, NOW + HOUR);
  assert.equal(state.progress.a.wrongCount, 1);
  applyAttempt(state, 'new', false, true, NOW);
  assert.equal(state.progress.new.box, 0);
  assert.equal(state.progress.new.dueAt, NOW);
  const afterRetry = applyAttempt(state, 'new', true, false, NOW + 1);
  assert.equal(afterRetry.boxAfter, 1);
  state.progress.maxed = { box: 6, dueAt: 0, reps: 3, wrongCount: 0, lastReviewedAt: 0, lastWrongAt: null };
  const capped = applyAttempt(state, 'maxed', true, true, NOW);
  assert.equal(capped.boxAfter, 6);
  assert.equal(capped.intervalMs, 30 * DAY);
  assert.deepEqual(BOX_INTERVALS, [0, 10 * MINUTE, DAY, 3 * DAY, 7 * DAY, 14 * DAY, 30 * DAY]);
});

test('daily: streak increments once at goal, rolls over, and breaks after a missed day', () => {
  const state = createSeedState(NOW);
  assert.equal(state.user.streak, 4);
  let res = addXP(state, 10, NOW);
  assert.equal(res.goalJustReached, true);
  assert.equal(state.user.streak, 5);
  assert.equal(state.user.bestStreak, 7);
  assert.equal(state.daily.xp, 30);
  res = addXP(state, 5, NOW);
  assert.equal(res.goalJustReached, false);
  assert.equal(state.user.streak, 5);

  // Next day: XP resets; reaching the goal again increments the streak once.
  const tomorrow = NOW + DAY;
  assert.equal(ensureDaily(state, tomorrow).xp, 0);
  assert.equal(state.daily.groupsCompleted, 0);
  assert.equal(state.daily.retryCleared, 0);
  assert.equal(state.user.streak, 5);
  res = addXP(state, 30, tomorrow);
  assert.equal(res.goalJustReached, true);
  assert.equal(state.user.streak, 6);
  res = addXP(state, 20, tomorrow);
  assert.equal(res.goalJustReached, false);
  assert.equal(state.user.streak, 6);

  // Skip two days: the streak is cleared on loading/ensuring the new day.
  ensureDaily(state, tomorrow + 2 * DAY);
  assert.equal(state.user.streak, 0);
  addXP(state, 30, tomorrow + 2 * DAY);
  assert.equal(state.user.streak, 1);
  assert.equal(state.user.bestStreak, 7);
});

test('store: seed load, note edits, ink persistence and session resume', () => {
  const storage = createMemoryStorage();
  const state = loadState(storage, NOW);
  assert.equal(state.notes.length, 3);
  assert.ok(storage.getItem(STORAGE_KEY));
  const catalog = buildAtomCatalog(state.notes);
  const session = createSession({ state, catalog, now: NOW, id: 'persisted' });
  state.activeSession = session;
  const q = getCurrentQuestion(session, catalog);
  submitAnswer(session, catalog, q.variant.type === 'cloze' ? q.variant.answer : 'got', state, NOW);
  saveState(state, storage);

  const loaded = loadState(storage, NOW);
  assert.equal(loaded.activeSession.id, 'persisted');
  assert.equal(loaded.activeSession.phase, 'feedback');
  assert.equal(loaded.activeSession.slots.length, 10);
  assert.equal(loaded.user.xp, 650);
  assert.equal(loaded.daily.xp, 30);
  assert.equal(loaded.user.streak, 5);

  const note = createNote(state, {
    title: '英语：词根',
    subject: '英语',
    content: '**词根**：单词的基本意义单位。==意义单位==',
  }, NOW);
  assert.match(note.id, /^note_\d+$/);
  assert.equal(getNote(state, note.id).title, '英语：词根');
  updateNote(state, note.id, { title: '英语：词根与词缀', content: '**词根**：词的基本意义单位。==基本意义==', color: 'amber' }, NOW + 1000);
  updateNoteInk(state, note.id, [
    { tool: 'highlighter', color: '#ffe65c', width: 18, points: [[0.1, 0.2, 0.5], [0.4, 0.25, 0.5]] },
    { tool: 'pen', color: '#e25138', width: 4, points: [[0.4, 0.3, 0.4]] },
  ], NOW + 2000);
  saveState(state, storage);
  const again = loadState(storage, NOW + 3000);
  const reloadedNote = getNote(again, note.id);
  assert.equal(reloadedNote.title, '英语：词根与词缀');
  assert.equal(reloadedNote.color, 'amber');
  assert.equal(reloadedNote.ink.length, 2);
  assert.deepEqual(reloadedNote.ink[0].points[1], [0.4, 0.25, 0.5]);
  // Atom IDs changed with the definition text; new atoms are compiled cleanly.
  const newAtoms = compileNote(reloadedNote);
  assert.equal(newAtoms.length, 1);
});

test('store: corrupt data is backed up, import/export validates, delete cleans up progress', () => {
  const raw = '{not json';
  const storage = createMemoryStorage({ [STORAGE_KEY]: raw });
  const recovered = loadState(storage, NOW);
  assert.equal(recovered.notes.length, 3);
  assert.equal(storage.getItem(`${STORAGE_KEY}:corrupt-backup`), raw);
  assert.ok(storage.getItem(STORAGE_KEY));

  const state = createSeedState(NOW);
  const catalog = buildAtomCatalog(state.notes);
  state.activeSession = createSession({ state, catalog, noteIds: ['seed_note_1'], now: NOW });
  const json = exportState(state);
  assert.doesNotThrow(() => JSON.parse(json));
  const imported = importState(json, NOW);
  assert.equal(imported.notes.length, 3);
  assert.equal(imported.activeSession.id, state.activeSession.id);
  assert.equal(imported.notes[0].title, state.notes[0].title);
  assert.throws(() => importState('{bad', NOW), /有效的 JSON/);
  assert.throws(() => importState(JSON.stringify({ ...JSON.parse(json), schema: 99 }), NOW), /版本不匹配/);
  assert.throws(() => normalizeState({}), /格式不正确/);
  assert.throws(() => normalizeState({ notes: [{ id: 'a' }, { id: 'a' }] }, NOW), /重复/);
  const fixed = normalizeState(JSON.parse(json), NOW + DAY);
  assert.equal(fixed.daily.date, '2026-12-23');
  assert.equal(fixed.daily.xp, 0);

  const deleteState = createSeedState(NOW);
  const beforeKeys = Object.keys(deleteState.progress);
  assert.equal(deleteNote(deleteState, 'seed_note_1'), true);
  const afterKeys = Object.keys(deleteState.progress);
  assert.equal(afterKeys.length < beforeKeys.length, true);
  assert.equal(afterKeys.some((k) => k.startsWith('seed_note_1:')), false);
  assert.equal(deleteState.notes.some((n) => n.id === 'seed_note_1'), false);
  assert.equal(deleteNote(deleteState, 'not_there'), false);
});

test('achievements and quests yield honest, data-driven progress', () => {
  const state = createSeedState(NOW);
  const quests = getDailyQuests(state);
  assert.equal(quests.length, 3);
  assert.equal(quests.find((q) => q.id === 'xp').current, 20);
  assert.equal(quests.find((q) => q.id === 'xp').done, false);
  assert.equal(quests.find((q) => q.id === 'retry').current, 1);
  const achievements = getAchievements(state);
  assert.equal(achievements.find((a) => a.id === 'first').earned, true);
  assert.equal(achievements.find((a) => a.id === 'perfect').earned, true);
  assert.equal(achievements.find((a) => a.id === 'streak').earned, true);
  assert.equal(achievements.find((a) => a.id === 'week').earned, true);
  assert.equal(achievements.find((a) => a.id === 'xp').earned, true);
  assert.equal(achievements.find((a) => a.id === 'notes').earned, true);
});

test('seed history stays in the past so the weekly chart reflects real activity', () => {
  const state = createSeedState(NOW);
  const week = getWeekActivity(state, NOW);
  assert.deepEqual(week.map((d) => d.xp), [52, 0, 32, 40, 35, 45, 20]);
  assert.deepEqual(week.map((d) => d.met), [true, false, true, true, true, true, false]);
  assert.equal(week[5].label, '周一');
  assert.equal(week[6].label, '今天');
  // Seeding must never invent future activity.
  assert.equal(Object.keys(state.history).some((key) => key > '2026-12-22'), false);
  assert.equal(state.history['2026-12-21'], 45);
  assert.equal(state.history['2026-12-16'], 52);
});

test('majors: presets cover 8 majors and 16 subjects, and all 13 new notes compile cleanly', () => {
  assert.equal(MAJORS.length, 8);
  const subjects = MAJORS.flatMap((major) => major.subjects.map((subject) => subject.name));
  assert.equal(subjects.length, 16);
  assert.equal(new Set(subjects).size, 16);
  assert.equal(MAJOR_NOTE_BLUEPRINTS.length, 13);

  let atomCount = 0;
  for (const blueprint of MAJOR_NOTE_BLUEPRINTS) {
    const { atoms, warnings } = compileNoteDetailed({
      id: blueprint.id,
      title: blueprint.title,
      subject: blueprint.subject,
      content: blueprint.content,
    });
    assert.deepEqual(warnings, [], blueprint.id);
    assert.equal(atoms.length, 7, blueprint.id);
    atomCount += atoms.length;
  }
  assert.equal(atomCount, 91);

  const state = createSeedState(NOW);
  assert.equal(state.notes.length, 3);
  assert.deepEqual(state.profile, createDefaultProfile());
  assert.deepEqual(state.profile, { majorId: null, subjects: [] });
  assert.deepEqual(state.majorsLoaded, []);
  assert.equal(hasActiveScope(state), false);
  assert.equal(scopedNotes(state), state.notes);
  assert.equal(scopeLabel(state), '全部示例');
  assert.equal(scopePillLabel(state), '选专业');
});

test('majors: lazy loading, scope filtering, and switching a live or completed session', () => {
  const state = createSeedState(NOW);
  const first = setScope(state, { majorId: 'cs', subjects: ['数据结构'] }, NOW);
  assert.deepEqual(first.addedNoteIds, ['major_note_data_structures', 'major_note_computer_networks']);
  assert.deepEqual(state.profile, { majorId: 'cs', subjects: ['数据结构'] });
  assert.deepEqual(state.majorsLoaded, ['cs']);
  assert.equal(state.notes.length, 5);
  assert.deepEqual(scopedNotes(state).map((note) => note.id), ['major_note_data_structures']);
  assert.equal(hasActiveScope(state), true);
  assert.equal(scopeLabel(state), '计算机 · 数据结构');
  assert.equal(scopePillLabel(state), '计算机 · 1 科');

  // Loading the same major again must be idempotent.
  assert.deepEqual(ensureMajorLoaded(state, 'cs', NOW), []);
  assert.equal(state.notes.length, 5);

  // The preset filter only applies to the 16 preset subjects; user notes in
  // their own subject (e.g. 实验心理学) remain visible inside every scope.
  const custom = { id: 'custom_extra', subject: '实验心理学', title: '自建笔记' };
  state.notes.push(custom);
  assert.ok(scopedNotes(state).includes(custom));
  state.notes.pop();

  assert.deepEqual(
    normalizeProfile({ majorId: 'cs', subjects: ['传播学', '数据结构', '不存在'] }),
    { majorId: 'cs', subjects: ['数据结构'] },
  );
  assert.deepEqual(normalizeProfile({ majorId: 'cs', subjects: ['传播学'] }), createDefaultProfile());
  assert.deepEqual(normalizeProfile({ majorId: 'unknown', subjects: ['数据结构'] }), createDefaultProfile());
  assert.deepEqual(normalizeMajorsLoaded(['law', 'law', 'unknown', 'cs']), ['law', 'cs']);
  assert.throws(() => setScope(state, { majorId: 'unknown', subjects: ['数据结构'] }), /专业/);
  assert.throws(() => setScope(state, { majorId: 'cs', subjects: [] }), /至少/);

  // Changing scope while a group is in progress drops the unfinished group but
  // keeps all atom progress and XP. It must not crash or leak a stale session.
  const csCatalog = buildAtomCatalog(scopedNotes(state));
  state.activeSession = createSession({ state, catalog: csCatalog, noteIds: ['major_note_data_structures'], now: NOW });
  assert.equal(state.activeSession.slots.length, 7);
  const second = setScope(state, { majorId: 'medicine', subjects: ['生理学'] }, NOW + 1000);
  assert.equal(second.droppedSession, true);
  assert.equal(second.archivedSession, null);
  assert.equal(state.activeSession, null);
  assert.deepEqual(second.addedNoteIds, ['major_note_immunology']);
  assert.deepEqual(state.profile, { majorId: 'medicine', subjects: ['生理学'] });
  assert.deepEqual(scopedNotes(state).map((note) => note.id), ['seed_note_2']);

  // A completed-but-unclaimed group is archived before the scope switch.
  const medicineCatalog = buildAtomCatalog(scopedNotes(state));
  state.activeSession = createSession({ state, catalog: medicineCatalog, noteIds: ['seed_note_2'], now: NOW + 2000 });
  state.activeSession.phase = 'complete';
  state.activeSession.finishedAt = NOW + 3000;
  const beforeSessions = state.sessions.length;
  const third = setScope(state, { majorId: 'law', subjects: ['法理学'] }, NOW + 4000);
  assert.equal(third.droppedSession, false);
  assert.ok(third.archivedSession);
  assert.equal(state.activeSession, null);
  assert.equal(state.sessions.length, beforeSessions + 1);
  assert.deepEqual(state.sessions[0].noteIds, ['seed_note_2']);
  assert.deepEqual(third.addedNoteIds, ['major_note_jurisprudence', 'major_note_constitutional_law']);

  // Scope settings survive a state round-trip through normalizeState.
  const roundtrip = normalizeState(JSON.parse(JSON.stringify(state)), NOW + 5000);
  assert.deepEqual(roundtrip.profile, { majorId: 'law', subjects: ['法理学'] });
  assert.deepEqual(roundtrip.majorsLoaded, ['cs', 'medicine', 'law']);

  clearScope(state);
  assert.equal(hasActiveScope(state), false);
  assert.deepEqual(state.profile, createDefaultProfile());
  assert.equal(scopedNotes(state), state.notes);
  assert.ok(state.notes.length >= 8);
});
