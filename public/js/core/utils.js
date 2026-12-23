// Shared, dependency-free helpers used by both the browser app and Node tests.

export const MINUTE = 60 * 1000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export function hashString(input) {
  const str = String(input ?? '');
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export function uid(prefix = 'id') {
  const a = Date.now().toString(36);
  const b = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${a}_${b}`;
}

export function pad2(n) {
  return String(n).padStart(2, '0');
}

export function dayKey(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** Local-calendar day shifting; noon avoids DST boundary weirdness. */
export function shiftDayKey(ts, deltaDays) {
  const d = new Date(ts);
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + deltaDays);
  return dayKey(d.getTime());
}

export function formatDateLabel(ts) {
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      month: 'long',
      day: 'numeric',
      weekday: 'short',
    }).format(new Date(ts));
  } catch {
    return dayKey(ts);
  }
}

export function formatDuration(ms) {
  const seconds = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m > 0 ? `${m} 分 ${s} 秒` : `${s} 秒`;
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Remove the tiny note markup while keeping its text. */
export function stripMarkup(raw) {
  let s = String(raw ?? '');
  // Repeat to unwrap simple nested markers produced during hand editing.
  for (let i = 0; i < 3; i += 1) {
    s = s.replace(/\*\*([\s\S]+?)\*\*/g, '$1');
    s = s.replace(/==([\s\S]+?)==/g, '$1');
  }
  return s.replace(/[ \t]+/g, ' ').trim();
}

export function extractMarks(raw) {
  const out = [];
  const re = /==([^=\n]+?)==/g;
  let m;
  while ((m = re.exec(String(raw ?? ''))) !== null) {
    const text = stripMarkup(m[1]).trim();
    if (text && !out.includes(text)) out.push(text);
  }
  return out;
}

/**
 * Normalisation for deterministic short-answer (fill-in-the-blank) grading.
 * It intentionally removes punctuation and whitespace, folds full-width forms,
 * lowercases Latin letters and keeps useful symbols such as + and /.
 */
export function normalizeAnswer(value) {
  let s = String(value ?? '').normalize('NFKC').toLowerCase();
  s = s.replace(/[−–—]/g, '-');
  s = s.replace(/[\s\u3000]/g, '');
  s = s.replace(/[，。、；：！？,.;:!?'"“”‘’（）()【】\[\]{}《》〈〉<>·•—\-_/\\|]/g, '');
  return s;
}

export function isAnswerCorrect(input, expected, accept = []) {
  const normalized = normalizeAnswer(input);
  if (!normalized) return false;
  const candidates = [expected, ...(Array.isArray(accept) ? accept : [])]
    .filter((v) => v !== null && v !== undefined)
    .map(normalizeAnswer)
    .filter(Boolean);
  return candidates.includes(normalized);
}

/** Safe, tiny inline Markdown renderer: only **strong** and ==mark==. */
export function inlineMarkdownToHtml(raw) {
  const escaped = escapeHtml(raw);
  return escaped
    .replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>')
    .replace(/==([^=\n]+?)==/g, '<mark>$1</mark>');
}

/** Render note source into a compact read-only HTML fragment. */
export function noteContentToHtml(md) {
  const lines = String(md ?? '').replace(/\r\n?/g, '\n').split('\n');
  let html = '';
  let openList = false;
  let openQuote = false;

  const closeList = () => {
    if (openList) {
      html += '</ul>';
      openList = false;
    }
  };
  const closeQuote = () => {
    if (openQuote) {
      html += '</blockquote>';
      openQuote = false;
    }
  };
  const closeBlocks = () => {
    closeList();
    closeQuote();
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      closeBlocks();
      continue;
    }
    const heading = /^(#{1,3})\s+(.+?)$/.exec(line);
    if (heading) {
      closeBlocks();
      const level = heading[1].length === 3 ? 3 : 2;
      html += `<h${level}>${inlineMarkdownToHtml(heading[2])}</h${level}>`;
      continue;
    }
    const bullet = /^(?:[-*]|\d+[.、)])\s+(.+?)$/.exec(line);
    if (bullet) {
      closeQuote();
      if (!openList) {
        html += '<ul>';
        openList = true;
      }
      html += `<li>${inlineMarkdownToHtml(bullet[1])}</li>`;
      continue;
    }
    if (/^>\s?/.test(line)) {
      closeList();
      if (!openQuote) {
        html += '<blockquote>';
        openQuote = true;
      }
      html += `<p>${inlineMarkdownToHtml(line.replace(/^>\s?/, ''))}</p>`;
      continue;
    }
    closeBlocks();
    html += `<p>${inlineMarkdownToHtml(line)}</p>`;
  }
  closeBlocks();
  return html;
}

/** Best-effort title extraction from AI/OCR-generated markdown. */
export function extractLeadingTitle(md) {
  const lines = String(md ?? '').replace(/\r\n?/g, '\n').split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const m = /^#\s+(.+?)\s*$/.exec(lines[i]);
    if (m) {
      const rest = [...lines.slice(0, i), ...lines.slice(i + 1)].join('\n').trim();
      return { title: stripMarkup(m[1]).slice(0, 40), content: rest };
    }
  }
  return { title: null, content: String(md ?? '').trim() };
}

export function clamp(n, lo, hi) {
  return Math.max(lo, Math.min(hi, n));
}

export function shuffleDeterministic(arr, seed = 'seed') {
  const copy = [...arr];
  let state = parseInt(hashString(seed), 16) || 1;
  for (let i = copy.length - 1; i > 0; i -= 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const j = state % (i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
