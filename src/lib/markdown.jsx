// Small, dependency-free markdown renderer for Notes. Builds React elements (no innerHTML).
const HR = /^\s{0,3}(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/;
const HEADING = /^\s{0,3}(#{1,6})(?:\s+(.*?))?\s*#*\s*$/;
const FENCE = /^\s{0,3}(`{3,}|~{3,})\s*([\w-]*)\s*$/;
const TASK = /^(\s*)[-*+]\s+\[([ xX])\]\s+(.*)$/;
const BULLET = /^(\s*)[-*+]\s+(.*)$/;
const ORDERED = /^(\s*)\d+[.)]\s+(.*)$/;
const QUOTE = /^\s{0,3}>\s?(.*)$/;

const INLINE = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(__[^_\n]+__)|(~~[^~\n]+~~)|(\*[^*\n]+\*)|(_[^_\n]+_)|(\[[^\]\n]+\]\([^)\s]+\))/g;

function safeHref(raw) {
  const u = raw.trim();
  if (/^(https?:|mailto:)/i.test(u)) return u;
  if (/^www\./i.test(u)) return 'https://' + u;
  return null;
}

function inline(text, opts, prefix = 'i') {
  const out = [];
  let last = 0;
  let n = 0;
  const re = new RegExp(INLINE.source, 'g');
  let m;
  while ((m = re.exec(text))) {
    const key = prefix + n++;
    if (m.index > last) out.push(text.slice(last, m.index));
    const tok = m[0];
    if (tok[0] === '`') out.push(<code key={key}>{tok.slice(1, -1)}</code>);
    else if (tok.startsWith('**') || tok.startsWith('__')) out.push(<strong key={key}>{inline(tok.slice(2, -2), opts, key + 'b')}</strong>);
    else if (tok.startsWith('~~')) out.push(<del key={key}>{inline(tok.slice(2, -2), opts, key + 's')}</del>);
    else if (tok[0] === '*' || tok[0] === '_') out.push(<em key={key}>{inline(tok.slice(1, -1), opts, key + 'e')}</em>);
    else {
      const lm = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(tok);
      const href = lm && safeHref(lm[2]);
      if (lm && href) {
        out.push(
          <a
            key={key} href={href}
            onClick={(e) => { e.preventDefault(); if (opts.onLink) opts.onLink(href); }}
          >
            {inline(lm[1], opts, key + 'l')}
          </a>
        );
      } else out.push(tok);
    }
    last = m.index + tok.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function inlineLines(text, opts, key) {
  return text.split('\n').map((line, i) => (
    <span key={key + 'l' + i}>{i > 0 && <br />}{inline(line, opts, key + 'i' + i)}</span>
  ));
}

const startsBlock = (line) => !line.trim() || HR.test(line) || HEADING.test(line) || FENCE.test(line) || QUOTE.test(line) || TASK.test(line) || BULLET.test(line) || ORDERED.test(line);

export function renderMarkdown(source, opts = {}) {
  const text = String(source || '').replace(/\r\n?/g, '\n');
  const lines = text.split('\n');
  const out = [];
  let i = 0;
  let k = 0;
  const key = () => 'm' + k++;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }

    let m = FENCE.exec(line);
    if (m) {
      const mark = m[1][0];
      const lang = m[2];
      const code = [];
      i++;
      while (i < lines.length && !new RegExp('^\\s{0,3}' + mark + '{3,}\\s*$').test(lines[i])) { code.push(lines[i]); i++; }
      if (i < lines.length) i++;
      out.push(<pre key={key()}><code className={lang ? 'lang-' + lang : undefined}>{code.join('\n')}</code></pre>);
      continue;
    }

    if (HR.test(line)) { out.push(<hr key={key()} />); i++; continue; }

    m = HEADING.exec(line);
    if (m) {
      const level = Math.min(6, m[1].length);
      const Tag = 'h' + level;
      out.push(<Tag key={key()}>{inline(m[2] || '', opts, 'h' + k)}</Tag>);
      i++;
      continue;
    }

    if (QUOTE.test(line)) {
      const parts = [];
      while (i < lines.length && QUOTE.test(lines[i])) { parts.push(QUOTE.exec(lines[i])[1]); i++; }
      out.push(<blockquote key={key()}>{inlineLines(parts.join('\n'), opts, 'q' + k)}</blockquote>);
      continue;
    }

    if (TASK.test(line)) {
      const items = [];
      while (i < lines.length && TASK.test(lines[i])) {
        const tm = TASK.exec(lines[i]);
        const lineIndex = i;
        items.push({ checked: tm[2].toLowerCase() === 'x', text: tm[3], lineIndex });
        i++;
      }
      out.push(
        <ul key={key()} className="md-tasks">
          {items.map((it) => (
            <li key={it.lineIndex} className={it.checked ? 'done' : undefined}>
              <button
                type="button" role="checkbox" aria-checked={it.checked} className={'md-check' + (it.checked ? ' on' : '')}
                onClick={() => opts.onToggleTask && opts.onToggleTask(it.lineIndex)}
              >
                {it.checked ? '✓' : ''}
              </button>
              <span className="md-task-text">{inline(it.text, opts, 't' + it.lineIndex)}</span>
            </li>
          ))}
        </ul>
      );
      continue;
    }

    if (BULLET.test(line)) {
      const items = [];
      while (i < lines.length && !TASK.test(lines[i]) && BULLET.test(lines[i])) {
        items.push(BULLET.exec(lines[i])[2]);
        i++;
      }
      out.push(<ul key={key()}>{items.map((it, j) => <li key={j}>{inline(it, opts, 'u' + k + j)}</li>)}</ul>);
      continue;
    }

    m = ORDERED.exec(line);
    if (m) {
      const items = [];
      const start = Math.max(1, parseInt((/^\s*(\d+)/.exec(line) || [])[1] || '1', 10));
      while (i < lines.length && ORDERED.test(lines[i])) { items.push(ORDERED.exec(lines[i])[2]); i++; }
      out.push(<ol key={key()} start={start}>{items.map((it, j) => <li key={j}>{inline(it, opts, 'o' + k + j)}</li>)}</ol>);
      continue;
    }

    const para = [];
    while (i < lines.length && !startsBlock(lines[i])) { para.push(lines[i]); i++; }
    if (!para.length) { para.push(line); i++; }
    out.push(<p key={key()}>{inlineLines(para.join('\n'), opts, 'p' + k)}</p>);
  }

  return <>{out}</>;
}

export function toggleTaskLine(source, lineIndex) {
  const lines = String(source || '').replace(/\r\n?/g, '\n').split('\n');
  const line = lines[lineIndex];
  if (typeof line !== 'string') return source;
  lines[lineIndex] = line.replace(/^(\s*[-*+]\s+\[)([ xX])(\])/, (_, a, mark, b) => a + (mark === ' ' ? 'x' : ' ') + b);
  return lines.join('\n');
}
