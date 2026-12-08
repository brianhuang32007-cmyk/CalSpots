import { Fragment, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bold, Italic, Link2, List } from 'lucide-react';
import { isOn } from '../../lib/features.js';

/*
 * A tiny Markdown subset for threads and comments: **bold**, *italic*, "- " bullet lists and
 * [text](https://…) links (bare http(s) URLs link too). Everything is built as React elements from
 * plain text, so no HTML in a post is ever interpreted. Only http and https links are allowed.
 */

const SAFE_URL = /^https?:\/\/[^\s<>"']+$/i;
const safeUrl = (u) => (SAFE_URL.test(u) ? u : null);

// One pass over the line; the first alternative that matches at a position wins.
const INLINE = /\*\*(?=\S)([\s\S]*?\S)\*\*|\*(?=[^\s*])([^*]*?[^\s*])\*|\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)<>"']+)\)|(https?:\/\/[^\s<>"']*[^\s<>"'.,;:!?)\]])|(^|[^\w@])@([a-z0-9_.]{2,30})/gi;

function inline(text, { links = true, mentions = false, keyBase = 'i' } = {}) {
  const out = [];
  let last = 0;
  let n = 0;
  INLINE.lastIndex = 0;
  const re = new RegExp(INLINE.source, INLINE.flags);
  let m;
  while ((m = re.exec(text))) {
    const [all, bold, ital, linkText, linkUrl, bare, mentionLead, mention] = m;
    // mentions: true links every @name; an array links only those usernames (the ones the server resolved).
    if (mention && (!mentions || (Array.isArray(mentions) && !mentions.includes(mention.toLowerCase())))) continue;
    if ((linkUrl || bare) && !links) continue;
    let start = m.index;
    if (mention) start += mentionLead.length;
    if (start > last) out.push(text.slice(last, start));
    const key = `${keyBase}-${n++}`;
    if (bold) out.push(<strong key={key}>{inline(bold, { links, mentions, keyBase: key })}</strong>);
    else if (ital) out.push(<em key={key}>{inline(ital, { links, mentions, keyBase: key })}</em>);
    else if (linkUrl) {
      const href = safeUrl(linkUrl);
      out.push(href
        ? <a key={key} href={href} target="_blank" rel="noopener noreferrer nofollow ugc">{inline(linkText, { links: false, mentions: false, keyBase: key })}</a>
        : all);
    } else if (bare) {
      out.push(<a key={key} href={bare} target="_blank" rel="noopener noreferrer nofollow ugc" className="md__url">{bare}</a>);
    } else if (mention) {
      out.push(isOn('profileLinks') ? <Link key={key} to={`/u/${encodeURIComponent(mention)}`} className="md__mention">@{mention}</Link> : <span key={key} className="md__mention">@{mention}</span>);
    }
    last = m.index + all.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const BULLET = /^\s*[-*•]\s+(.*)$/;

/** Splits text into paragraphs and bullet lists. */
function blocks(text) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let para = [];
  let list = null;
  const flushPara = () => { if (para.length) { out.push({ type: 'p', lines: para }); para = []; } };
  const flushList = () => { if (list) { out.push({ type: 'ul', items: list }); list = null; } };
  for (const line of lines) {
    const b = line.match(BULLET);
    if (b) { flushPara(); (list ||= []).push(b[1]); }
    else if (!line.trim()) { flushPara(); flushList(); }
    else { flushList(); para.push(line); }
  }
  flushPara();
  flushList();
  return out;
}

export default function Markdown({ text, mentions = false, className = '' }) {
  return (
    <div className={`md ${className}`}>
      {blocks(text).map((b, i) => (b.type === 'ul' ? (
        <ul key={i}>{b.items.map((it, j) => <li key={j}>{inline(it, { mentions, keyBase: `${i}-${j}` })}</li>)}</ul>
      ) : (
        <p key={i}>
          {b.lines.map((l, j) => (
            <Fragment key={j}>{j > 0 && <br />}{inline(l, { mentions, keyBase: `${i}-${j}` })}</Fragment>
          ))}
        </p>
      )))}
    </div>
  );
}

/** Plain-text version for card snippets: the markup characters removed. */
export function plainText(text) {
  return String(text || '')
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*\s][^*]*)\*/g, '$1')
    .replace(/^\s*[-*•]\s+/gm, '· ')
    .replace(/\s+/g, ' ')
    .trim();
}

/* ------------------------------------------------------------------ Editor */

/** Wraps the selection in `mark` (or removes it if already wrapped). Returns { value, start, end }. */
function wrap(value, start, end, mark, placeholder) {
  const sel = value.slice(start, end);
  const before = value.slice(0, start);
  const after = value.slice(end);
  if (before.endsWith(mark) && after.startsWith(mark)) {
    return { value: before.slice(0, -mark.length) + sel + after.slice(mark.length), start: start - mark.length, end: end - mark.length };
  }
  const inner = sel || placeholder;
  return { value: before + mark + inner + mark + after, start: start + mark.length, end: start + mark.length + inner.length };
}

function bulletize(value, start, end) {
  const lineStart = value.lastIndexOf('\n', start - 1) + 1;
  const lineEndIdx = value.indexOf('\n', end);
  const lineEnd = lineEndIdx === -1 ? value.length : lineEndIdx;
  const lines = value.slice(lineStart, lineEnd).split('\n');
  const all = lines.every((l) => BULLET.test(l));
  const next = lines.map((l) => (all ? l.replace(/^\s*[-*•]\s+/, '') : BULLET.test(l) ? l : `- ${l}`)).join('\n');
  const v = value.slice(0, lineStart) + next + value.slice(lineEnd);
  return { value: v, start: lineStart, end: lineStart + next.length };
}

function linkify(value, start, end) {
  const sel = value.slice(start, end);
  const isUrl = /^https?:\/\//i.test(sel);
  const text = isUrl ? 'link text' : sel || 'link text';
  const url = isUrl ? sel : 'https://';
  const ins = `[${text}](${url})`;
  const v = value.slice(0, start) + ins + value.slice(end);
  // Select the part still to fill in: the URL, or the text when the URL was what was selected.
  if (isUrl) return { value: v, start: start + 1, end: start + 1 + text.length };
  const urlStart = start + text.length + 3;
  return { value: v, start: urlStart, end: urlStart + url.length };
}

/**
 * Textarea with a small formatting toolbar (Bold, Italic, Bulleted list, Link), Cmd/Ctrl+B / I / K,
 * a Write / Preview switch and a character counter. Controlled: value + onChange(text).
 */
export function MarkdownEditor({ id, value, onChange, max, rows = 8, placeholder, invalid, describedBy, label = 'Body', onFocus }) {
  const ref = useRef(null);
  const [preview, setPreview] = useState(false);
  const counterId = useId();
  const over = value.length > max;
  const near = !over && value.length > max * 0.9;

  const apply = (fn) => {
    const ta = ref.current;
    if (!ta) return;
    const r = fn(ta.value, ta.selectionStart, ta.selectionEnd);
    onChange(r.value);
    requestAnimationFrame(() => { ta.focus(); ta.setSelectionRange(r.start, r.end); });
  };
  const tools = [
    { key: 'b', label: 'Bold', icon: Bold, run: () => apply((v, s, e) => wrap(v, s, e, '**', 'bold text')) },
    { key: 'i', label: 'Italic', icon: Italic, run: () => apply((v, s, e) => wrap(v, s, e, '*', 'italic text')) },
    { key: null, label: 'Bulleted list', icon: List, run: () => apply(bulletize) },
    { key: 'k', label: 'Link', icon: Link2, run: () => apply(linkify) },
  ];
  const onKeyDown = (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
    const t = tools.find((x) => x.key && x.key === e.key.toLowerCase());
    if (t) { e.preventDefault(); t.run(); }
  };

  return (
    <div className={`md-editor ${invalid ? 'is-invalid' : ''}`}>
      <div className="md-editor__bar">
        <div className="md-editor__tools" role="toolbar" aria-label={`${label} formatting`} aria-controls={id}>
          {tools.map((t) => (
            <button key={t.label} type="button" className="md-editor__tool" onClick={t.run} disabled={preview}
              aria-label={t.key ? `${t.label} (${navigator.platform?.startsWith('Mac') ? 'Cmd' : 'Ctrl'}+${t.key.toUpperCase()})` : t.label}
              title={t.label}>
              <t.icon aria-hidden="true" />
            </button>
          ))}
        </div>
        {isOn('editorPreview') && <button type="button" className="md-editor__mode" aria-pressed={preview} onClick={() => setPreview((p) => !p)}>
          {preview ? 'Edit' : 'Preview'}
        </button>}
      </div>
      {preview ? (
        <div className="md-editor__preview" aria-label={`${label} preview`} role="region">
          {value.trim() ? <Markdown text={value} /> : <p className="secondary body-14">Nothing to preview yet.</p>}
        </div>
      ) : (
        <textarea
          ref={ref}
          id={id}
          className="textarea md-editor__input"
          rows={rows}
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          onFocus={onFocus}
          aria-invalid={invalid || over ? 'true' : undefined}
          aria-describedby={[describedBy, counterId].filter(Boolean).join(' ')}
        />
      )}
      <div className="md-editor__foot">
        <span className="label-12 secondary md-editor__help">**bold**, *italic*, - list, [text](https://…)</span>
        <span id={counterId} className={`label-12 tabular md-editor__count ${over ? 'is-over' : near ? 'is-near' : ''}`} aria-live={near || over ? 'polite' : 'off'}>
          {value.length.toLocaleString('en-US')} / {max.toLocaleString('en-US')}
          <span className="visually-hidden"> characters</span>
        </span>
      </div>
    </div>
  );
}

/**
 * The same Bold / Italic / List / Link buttons as MarkdownEditor, for a textarea owned by someone else
 * (the comment composer keeps MentionTextarea for @mentions and adds these above it).
 * textareaRef: ref to the textarea. onChange(text) gets the new value.
 */
export function FormatTools({ textareaRef, onChange, label = 'Comment' }) {
  const apply = (fn) => {
    const ta = textareaRef.current;
    if (!ta) return;
    const r = fn(ta.value, ta.selectionStart, ta.selectionEnd);
    onChange(r.value);
    requestAnimationFrame(() => { ta.focus(); ta.setSelectionRange(r.start, r.end); });
  };
  const tools = [
    { label: 'Bold', icon: Bold, run: () => apply((v, s, e) => wrap(v, s, e, '**', 'bold text')) },
    { label: 'Italic', icon: Italic, run: () => apply((v, s, e) => wrap(v, s, e, '*', 'italic text')) },
    { label: 'Bulleted list', icon: List, run: () => apply(bulletize) },
    { label: 'Link', icon: Link2, run: () => apply(linkify) },
  ];
  return (
    <div className="md-editor__tools" role="toolbar" aria-label={`${label} formatting`}>
      {tools.map((t) => (
        <button key={t.label} type="button" className="md-editor__tool" onClick={t.run} aria-label={t.label} title={t.label}
          onMouseDown={(e) => e.preventDefault() /* keep the selection in the textarea */}>
          <t.icon aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}

/** Cmd/Ctrl+B, I, K for a plain textarea (pairs with FormatTools). Returns true when it handled the key. */
export function formatShortcut(e, onChange) {
  if (!(e.metaKey || e.ctrlKey) || e.altKey) return false;
  const k = e.key.toLowerCase();
  const fn = k === 'b' ? (v, s, en) => wrap(v, s, en, '**', 'bold text') : k === 'i' ? (v, s, en) => wrap(v, s, en, '*', 'italic text') : k === 'k' ? linkify : null;
  if (!fn) return false;
  e.preventDefault();
  const ta = e.currentTarget;
  const r = fn(ta.value, ta.selectionStart, ta.selectionEnd);
  onChange(r.value);
  requestAnimationFrame(() => ta.setSelectionRange(r.start, r.end));
  return true;
}
