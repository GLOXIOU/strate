import { call } from '../store.js';

const INLINE = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\s][^*\n]*\*|\[[^\]]+\]\(https:\/\/[^)\s]+\))/g;

function inline(text) {
  return text.split(INLINE).map((t, i) => {
    if (!t) return null;
    if (t.startsWith('**')) return <strong key={i}>{t.slice(2, -2)}</strong>;
    if (t.startsWith('`')) return <code key={i}>{t.slice(1, -1)}</code>;
    const link = t.match(/^\[([^\]]+)\]\((https:\/\/[^)\s]+)\)$/);
    if (link) return <a key={i} href={link[2]} onClick={(e) => { e.preventDefault(); call('openUrl', link[2]); }}>{link[1]}</a>;
    if (t.startsWith('*') && t.endsWith('*') && t.length > 2) return <em key={i}>{t.slice(1, -1)}</em>;
    return t;
  });
}

export function Md({ text }) {
  const out = [];
  let list = null;
  for (const line of text.split('\n')) {
    const item = line.match(/^\s*(?:[-*•]|(\d+)[.)])\s+(.*)$/);
    if (item) {
      const tag = item[1] ? 'ol' : 'ul';
      if (list?.tag !== tag) { list = { tag, items: [] }; out.push(list); }
      list.items.push(item[2]);
      continue;
    }
    list = null;
    const t = line.trim();
    if (!t) { out.push(null); continue; }
    const head = t.match(/^#{1,6}\s+(.*)$/);
    const last = out[out.length - 1];
    if (head) out.push({ tag: 'h4', text: head[1] });
    else if (last?.tag === 'p') last.text += `\n${t}`;
    else out.push({ tag: 'p', text: t });
  }
  return out.filter(Boolean).map((b, i) => {
    if (b.items) { const T = b.tag; return <T key={i}>{b.items.map((x, k) => <li key={k}>{inline(x)}</li>)}</T>; }
    const T = b.tag;
    return <T key={i}>{inline(b.text)}</T>;
  });
}
