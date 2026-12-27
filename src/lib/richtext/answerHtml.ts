// Safely renders candidate Tiptap JSON to sanitized HTML on the reviewer page
// (never trusts candidate-submitted rich_text_html directly).
import DOMPurify from 'dompurify';
import type { JSONContent } from '@tiptap/react';

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderMarks(text: string, marks?: unknown): string {
  let out = esc(text);
  if (!Array.isArray(marks)) return out;
  // Deduplicate mark types per text node so malformed candidate JSON cannot nest thousands of tags
  const seen = new Set<string>();
  for (const m of marks) {
    if (!m || typeof m !== 'object') continue;
    const type = (m as { type?: unknown }).type;
    if (typeof type !== 'string' || seen.has(type)) continue;
    seen.add(type);
    switch (type) {
      case 'bold': out = `<strong>${out}</strong>`; break;
      case 'italic': out = `<em>${out}</em>`; break;
      case 'code': out = `<code>${out}</code>`; break;
      case 'strike': out = `<s>${out}</s>`; break;
      case 'underline': out = `<u>${out}</u>`; break;
      default: break;
    }
  }
  return out;
}

const MAX_RENDER_NODES = 5_000;

interface RenderBudget {
  visited: number;
  truncated: boolean;
}

function renderNode(node: JSONContent | null | undefined, budget: RenderBudget, depth = 0): string {
  if (!node || typeof node !== 'object' || depth > 40) return '';
  if (budget.visited >= MAX_RENDER_NODES) {
    budget.truncated = true;
    return '';
  }
  budget.visited += 1;
  if (node.type === 'text') {
    return renderMarks(typeof node.text === 'string' ? node.text : '', node.marks as never);
  }
  if (node.type === 'hardBreak') return '<br />';
  if (node.type === 'horizontalRule') return '<hr />';

  const children = Array.isArray(node.content)
    ? node.content.map((c) => renderNode(c, budget, depth + 1)).join('')
    : '';

  switch (node.type) {
    case 'doc': return children;
    case 'paragraph': return `<p>${children || '&nbsp;'}</p>`;
    case 'heading': {
      const level = Math.min(4, Math.max(2, Math.trunc(Number(node.attrs?.level) || 3)));
      return `<h${level}>${children}</h${level}>`;
    }
    case 'bulletList': return `<ul>${children}</ul>`;
    case 'orderedList': return `<ol>${children}</ol>`;
    case 'listItem': return `<li>${children}</li>`;
    case 'blockquote': return `<blockquote>${children}</blockquote>`;
    case 'codeBlock': return `<pre><code>${children}</code></pre>`;
    case 'table': return `<table><tbody>${children}</tbody></table>`;
    case 'tableRow': return `<tr>${children}</tr>`;
    case 'tableHeader': return `<th>${children}</th>`;
    case 'tableCell': return `<td>${children}</td>`;
    default: return children;
  }
}

/** Pure escaped HTML serializer for Tiptap JSON (used before DOMPurify sanitization). */
export function renderAnswerNodesHtml(doc: JSONContent | null | undefined): string {
  if (!doc) return '';
  const budget: RenderBudget = { visited: 0, truncated: false };
  const html = renderNode(doc, budget, 0);
  if (budget.truncated) {
    return `${html}<p><em>… (additional content truncated for safe browser rendering)</em></p>`;
  }
  return html;
}

export function renderAnswerHtml(doc: JSONContent | null | undefined): string {
  if (!doc) return '';
  const raw = renderAnswerNodesHtml(doc);
  return DOMPurify.sanitize(raw, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'img'],
    FORBID_ATTR: ['style', 'onerror', 'onload'],
  });
}
