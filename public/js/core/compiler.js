// Turn friendly notes into reviewable knowledge atoms.
// Supported authoring syntax:
//   ## 章节 / ### 小节
//   **术语**：解释 ==关键词==
//   ### 要点标题
//   - 要点
//   > 一句话记忆：……
// Plain paragraphs also get a best-effort sentence/cloze pass.

import { extractMarks, hashString, isAnswerCorrect, normalizeAnswer, stripMarkup } from './utils.js';

const HEADING_RE = /^\s{0,3}(#{1,3})\s+(.+?)\s*$/;
const BULLET_RE = /^\s*(?:[-*]|\d+[.、)])\s+(.+?)\s*$/;
const BOLD_DEF_RE = /^\s*\*\*(.+?)\*\*\s*[：:]\s*(.+?)\s*$/;
const PLAIN_DEF_RE = /^\s*([^#>*=\-–—\s][^：:]{0,39}?)\s*[：:]\s*(.+?)\s*$/;
const IGNORE_DEF_TERMS = new Set(['注意', '提示', '说明', '例如', '例', '例子', '考点', '口诀', '记忆', '一句话记忆', '总结', '补充']);
const LIST_LABEL_STRIP = /^(?:第[一二三四五六七八九十\d]+\s*(?:层|条|点|步|项|个)?\s*[·•：:\-—]?\s*|[（(]?[一二三四五六七八九十\d]+[）)、.．]\s*)/;

function cleanInline(raw) {
  return stripMarkup(raw).replace(/\s+/g, ' ').trim();
}

function uniqueStrings(list) {
  const out = [];
  for (const item of list) {
    const text = String(item ?? '').trim();
    if (text && !out.includes(text)) out.push(text);
  }
  return out;
}

function addVariantsFromDefinition(termRaw, bodyRaw) {
  const term = cleanInline(termRaw);
  const body = cleanInline(bodyRaw);
  const variants = [];
  if (!term || !body) return variants;

  // 1) Definition recall: the user explains it in their own words, then checks
  //    their recall against the reference and highlighted key points.
  variants.push({
    type: 'short',
    label: '简答 · 回忆定义',
    prompt: `不查笔记，用自己的话解释「${term}」。`,
    answer: body,
    keyPoints: extractMarks(bodyRaw).filter((m) => m !== term),
    accept: [],
  });

  // 2) Concept recall: a definition with the term blanked out.
  const conceptPrompt = body.includes(term) ? body.split(term).join('______') : `______：${body}`;
  variants.push({
    type: 'cloze',
    label: '填空 · 写出概念',
    prompt: conceptPrompt,
    answer: term,
    keyPoints: [],
    accept: [term],
  });

  // 3) One fill-in-the-blank per hand-marked keyword.
  for (const mark of extractMarks(bodyRaw)) {
    if (normalizeAnswer(mark) === normalizeAnswer(term) || !body.includes(mark)) continue;
    // Blank every literal occurrence so a keyword repeated in the definition
    // cannot leak the answer through a second mention.
    const prompt = body.split(mark).join('______');
    if (!prompt.includes('______')) continue;
    variants.push({
      type: 'cloze',
      label: '填空 · 关键词',
      prompt,
      answer: mark,
      keyPoints: [],
      accept: [mark],
    });
  }
  return variants;
}

function splitListItem(raw) {
  const plain = cleanInline(raw);
  let head = '';
  let detail = plain;
  const idx = plain.search(/[：:]/);
  if (idx > 0 && idx < 32) {
    const candidateHead = plain.slice(0, idx).trim();
    const candidateDetail = plain.slice(idx + 1).trim();
    if (candidateHead && candidateDetail) {
      head = candidateHead;
      detail = candidateDetail;
    }
  }

  let accepts = [];
  if (head) {
    const stripped = head.replace(LIST_LABEL_STRIP, '').trim();
    const tail = head.split(/\s*[·•—\-]\s*/).filter(Boolean).pop() || '';
    accepts = uniqueStrings([head, stripped, stripped.replace(/^[·•—\-]\s*/, ''), tail]);
  }
  return { plain, head, detail, accepts };
}

function addVariantsFromList(title, bullets) {
  const items = bullets.map(splitListItem).filter((it) => it.plain);
  if (!items.length) return [];
  const variants = [];
  variants.push({
    type: 'short',
    label: '简答 · 复述要点',
    prompt: `不查笔记，写出「${title}」的全部要点。`,
    answer: items.map((it, i) => `${i + 1}. ${it.plain}`).join('\n'),
    keyPoints: items.map((it) => it.head || it.plain),
    accept: [],
  });
  items.slice(0, 6).forEach((it, i) => {
    let prompt;
    if (it.head) {
      // If the explanation itself mentions the heading (e.g. 不应期…绝对不应期),
      // blank those mentions too so the prompt cannot simply be copied.
      const safeDetail = it.detail.split(it.head).join('______');
      prompt = `补全「${title}」的这一项：\n\n${safeDetail}`;
    } else {
      prompt = `补全「${title}」：\n\n${items.map((x, j) => (j === i ? '______' : x.plain)).join('；')}`;
    }
    variants.push({
      type: 'cloze',
      label: '填空 · 补全要点',
      prompt,
      answer: it.head || it.plain,
      keyPoints: [],
      accept: it.accepts.length ? it.accepts : [it.head || it.plain],
    });
  });
  return variants;
}

function addFactVariants(sentenceRaw, section) {
  const sentence = cleanInline(sentenceRaw);
  if (sentence.length < 8) return [];
  const marks = extractMarks(sentenceRaw).filter((m) => m.length >= 2);
  let targets = marks.slice(0, 2);
  if (!targets.length) {
    const m = /(?:^|[，,；;]\s*)(.{2,20}?)(?:是指|指的是|是|包括|称为|叫做)/.exec(sentence);
    if (m) targets = [m[1].trim()];
  }
  const variants = [];
  for (const target of targets) {
    if (!target || target.length < 2 || target.length > 30) continue;
    const pos = sentence.indexOf(target);
    if (pos < 0) continue;
    const prompt = `${sentence.slice(0, pos)}______${sentence.slice(pos + target.length)}`;
    variants.push({
      type: 'cloze',
      label: '填空 · 补全原句',
      prompt,
      answer: target,
      keyPoints: [],
      accept: [target],
      explanation: section ? `出自「${section}」` : '',
    });
  }
  return variants;
}

/**
 * @param {{id?: string, content?: string}} note
 * @returns {{atoms: Array<object>, warnings: string[]}}
 */
export function compileNoteDetailed(note) {
  const noteId = String(note?.id || 'note');
  const lines = String(note?.content || '').replace(/\r\n?/g, '\n').split('\n');
  const drafts = [];
  const warnings = [];
  let section = '';
  let subsection = '';
  let list = null;

  const flushList = () => {
    if (!list) return;
    const title = list.title || '笔记要点';
    const variants = addVariantsFromList(title, list.bullets);
    if (variants.length) {
      drafts.push({ order: list.order, kind: 'list', title, section: list.section, variants });
    } else {
      warnings.push(`第 ${list.order + 1} 行：列表为空，未生成题目`);
    }
    list = null;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i];
    const line = rawLine.trim();

    if (!line) {
      flushList();
      continue;
    }

    const heading = HEADING_RE.exec(line);
    if (heading) {
      flushList();
      const text = cleanInline(heading[2]);
      if (heading[1].length === 2) {
        section = text;
        subsection = '';
      } else if (heading[1].length === 3) {
        subsection = text;
      }
      continue;
    }

    if (/^>\s?/.test(line)) {
      flushList();
      continue;
    }

    const bullet = BULLET_RE.exec(line);
    if (bullet) {
      if (!list) {
        list = {
          order: i,
          section,
          title: subsection || section,
          bullets: [],
        };
      }
      list.bullets.push(bullet[1]);
      continue;
    }
    flushList();

    const boldDef = BOLD_DEF_RE.exec(line);
    if (boldDef) {
      const variants = addVariantsFromDefinition(boldDef[1], boldDef[2]);
      if (variants.length) {
        drafts.push({
          order: i,
          kind: 'definition',
          title: cleanInline(boldDef[1]),
          section,
          variants,
        });
      }
      continue;
    }

    const plainDef = PLAIN_DEF_RE.exec(line);
    if (plainDef && !IGNORE_DEF_TERMS.has(cleanInline(plainDef[1]))) {
      const variants = addVariantsFromDefinition(plainDef[1], plainDef[2]);
      if (variants.length) {
        drafts.push({
          order: i,
          kind: 'definition',
          title: cleanInline(plainDef[1]),
          section,
          variants,
        });
      }
      continue;
    }

    // Free-form paragraphs: be conservative, only turn explicitly marked
    // sentences or clear "X 是/指 …" definitions into clozes.
    const sentences = rawLine.split(/(?<=[。！？!?])/).filter((s) => s.trim());
    let made = 0;
    for (const sentence of sentences) {
      const variants = addFactVariants(sentence, section);
      if (!variants.length) continue;
      const answer = variants[0].answer;
      drafts.push({
        order: i,
        kind: 'fact',
        title: answer.slice(0, 28),
        section,
        variants,
        suffix: made,
      });
      made += 1;
    }
    if (!made && cleanInline(rawLine).length >= 12) {
      warnings.push(`第 ${i + 1} 行：未识别出明确考点，可改成「**术语**：解释」或列点`);
    }
  }
  flushList();

  drafts.sort((a, b) => a.order - b.order || (a.suffix || 0) - (b.suffix || 0));
  const seen = new Map();
  const atoms = drafts.map((draft) => {
    const signature = `${draft.kind}|${draft.title}|${draft.variants[0]?.answer || ''}`;
    const baseId = `${noteId}:${draft.kind}:${hashString(signature)}`;
    const count = (seen.get(baseId) || 0) + 1;
    seen.set(baseId, count);
    const id = count === 1 ? baseId : `${baseId}-${count}`;
    return {
      id,
      noteId,
      kind: draft.kind,
      title: draft.title,
      section: draft.section || '',
      variants: draft.variants.map((v, idx) => ({
        ...v,
        keyPoints: uniqueStrings(v.keyPoints || []),
        accept: uniqueStrings(v.accept || []),
        id: `${id}:v${idx + 1}`,
      })),
    };
  });
  return { atoms, warnings };
}

export function compileNote(note) {
  return compileNoteDetailed(note).atoms;
}

/** Chosen-answer grading for one variant. */
export function gradeVariant(variant, response) {
  if (!variant) return null;
  if (variant.type === 'cloze') {
    return isAnswerCorrect(response, variant.answer, variant.accept);
  }
  // For short answers the learner types a recall first, then self-rates after
  // seeing the reference. Only a confident "got it" clears the slot; "almost"
  // deliberately sends the item back to the retry round.
  return response === 'got';
}
