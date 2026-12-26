import { useEffect, useRef } from 'react';
import { basicSetup } from 'codemirror';
import { EditorState } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, WidgetType, placeholder } from '@codemirror/view';
import { markdown } from '@codemirror/lang-markdown';
import { glide } from '../lib/bridge';

// A single editable Markdown document. Everything is stored as plain Markdown; the
// surrounding lines are decorated like a rendered page, while the line under the
// caret keeps its editable punctuation. No contentEditable/HTML round-tripping.
class Checkbox extends WidgetType {
  constructor(at, checked) { super(); this.at = at; this.checked = checked; }
  eq(other) { return other.at === this.at && other.checked === this.checked; }
  toDOM(view) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'cm-md-check' + (this.checked ? ' on' : '');
    button.setAttribute('aria-label', this.checked ? 'Uncheck task' : 'Check task');
    button.setAttribute('aria-checked', String(this.checked));
    button.setAttribute('role', 'checkbox');
    button.textContent = this.checked ? '✓' : '';
    button.addEventListener('mousedown', (e) => e.preventDefault());
    button.addEventListener('click', (e) => {
      e.stopPropagation();
      const text = view.state.doc.sliceString(this.at, this.at + 3);
      if (!/^\[[ xX]\]$/.test(text)) return;
      view.dispatch({ changes: { from: this.at + 1, to: this.at + 2, insert: this.checked ? ' ' : 'x' } });
    });
    return button;
  }
  ignoreEvent() { return true; }
}

const safeLink = (url) => {
  if (/^(https?:|mailto:)/i.test(url)) return url;
  if (/^www\./i.test(url)) return 'https://' + url;
  return null;
};

function decorate(view) {
  const ranges = [];
  const { doc, selection } = view.state;
  const active = doc.lineAt(selection.main.head).number;
  let fence = false;
  // Iterate the whole document to preserve code-fence state when the viewport starts
  // in the middle of a fenced block; CM6 renders only the visible lines itself.
  for (let n = 1; n <= doc.lines; n++) {
    const line = doc.line(n);
    const text = line.text;
    const editing = n === active;
    let cls = '';
    let marker = null;
    let orderedMarker = null;
    const fenceMatch = /^\s{0,3}(`{3,}|~{3,})/.exec(text);
    if (fenceMatch) {
      cls = 'cm-md-fence';
      fence = !fence;
    } else if (fence) cls = 'cm-md-code';
    else {
      const heading = /^(#{1,6})\s+/.exec(text);
      const quote = /^(\s{0,3}>\s?)/.exec(text);
      const task = /^(\s*[-*+]\s+)(\[[ xX]\])\s+/.exec(text);
      const bullet = /^(\s*[-*+]\s+)/.exec(text);
      const ordered = /^(\s*\d+[.)]\s+)/.exec(text);
      const hr = /^\s{0,3}(?:[-*_]\s*){3,}$/.test(text);
      if (heading) { cls = 'cm-md-h' + heading[1].length; marker = heading[0]; }
      else if (quote) { cls = 'cm-md-quote'; marker = quote[0]; }
      else if (task) {
        cls = 'cm-md-task' + (task[2].toLowerCase() === '[x]' ? ' is-done' : '');
        marker = task[1];
        if (!editing) {
          const at = line.from + task[1].length;
          ranges.push(Decoration.replace({ widget: new Checkbox(at, task[2].toLowerCase() === '[x]') }).range(at, at + 3));
        }
      }
      else if (bullet) { cls = 'cm-md-list'; marker = bullet[0]; }
      else if (ordered) { cls = 'cm-md-list cm-md-ordered'; marker = ordered[0]; orderedMarker = ordered[0].trim(); }
      else if (hr) cls = 'cm-md-rule';
      if (marker && !editing) ranges.push(Decoration.replace({}).range(line.from, line.from + marker.length));
    }
    if (cls) ranges.push(Decoration.line({
      attributes: {
        class: cls + (editing ? ' is-editing' : ''),
        ...(orderedMarker ? { 'data-marker': orderedMarker } : {}),
      },
    }).range(line.from));
    if (fence || fenceMatch || !text || cls === 'cm-md-rule') continue;

    // Style inline Markdown immediately, even in the active line. Only conceal
    // punctuation outside the active line, so cursor movement and typing stay natural.
    const re = /(\*\*|__)(.+?)\1|(~~)(.+?)~~|(`)([^`]+)`|(\*|_)([^*_\n]+)\7|(\[)([^\]\n]+)(\]\()([^) \n]+)(\))/g;
    let m;
    while ((m = re.exec(text))) {
      const at = line.from + m.index;
      const token = m[0];
      let style, left, right, href;
      if (m[1]) { style = 'cm-md-strong'; left = right = 2; }
      else if (m[3]) { style = 'cm-md-strike'; left = right = 2; }
      else if (m[5]) { style = 'cm-md-inline-code'; left = right = 1; }
      else if (m[7]) { style = 'cm-md-em'; left = right = 1; }
      else if (m[9]) {
        href = safeLink(m[12]);
        if (!href) continue;
        style = 'cm-md-link';
        left = 1; right = token.length - m[10].length - 1;
      }
      const middleFrom = at + left;
      const middleTo = at + token.length - right;
      if (middleTo > middleFrom) {
        ranges.push(Decoration.mark(href ? { class: style, attributes: { 'data-href': href } } : { class: style }).range(middleFrom, middleTo));
      }
      if (!editing) {
        ranges.push(Decoration.replace({}).range(at, middleFrom));
        ranges.push(Decoration.replace({}).range(middleTo, at + token.length));
      }
    }
  }
  return Decoration.set(ranges, true);
}

const livePreview = ViewPlugin.fromClass(class {
  constructor(view) { this.decorations = decorate(view); }
  update(update) {
    if (update.docChanged || update.selectionSet || update.viewportChanged) this.decorations = decorate(update.view);
  }
}, { decorations: (plugin) => plugin.decorations });

export default function MarkdownEditor({ initial, onChange }) {
  const host = useRef(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  useEffect(() => {
    const view = new EditorView({
      state: EditorState.create({
        doc: initial || '',
        extensions: [
          basicSetup,
          markdown(),
          placeholder('Start writing… Markdown formats as you type'),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ 'aria-label': 'Markdown note', spellcheck: 'true' }),
          livePreview,
          EditorView.domEventHandlers({
            click(e) {
              const link = e.target.closest('.cm-md-link[data-href]');
              if (!link || !(e.ctrlKey || e.metaKey)) return false;
              e.preventDefault();
              glide.send('open:url', link.dataset.href);
              return true;
            },
          }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) onChangeRef.current(update.state.doc.toString());
          }),
        ],
      }),
      parent: host.current,
    });
    if (document.hasFocus()) view.focus();
    return () => view.destroy();
  }, []);
  return <div className="note-cm" ref={host} aria-label="Markdown note" />;
}
