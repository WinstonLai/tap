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

function renderMarks(text: string, marks?: Array<{ type: string; attrs?: Record<string, unknown> }>): string {
  let out = esc(text);
  for (const m of marks ?? []) {
    switch (m.type) {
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

function renderNode(node: JSONContent | null | undefined, depth = 0): string {
  if (!node || typeof node !== 'object' || depth > 40) return '';
  if (node.type === 'text') {
    return renderMarks(typeof node.text === 'string' ? node.text : '', node.marks as never);
  }
  if (node.type === 'hardBreak') return '<br />';
  if (node.type === 'horizontalRule') return '<hr />';

  const children = Array.isArray(node.content)
    ? node.content.map((c) => renderNode(c, depth + 1)).join('')
    : '';

  switch (node.type) {
    case 'doc': return children;
    case 'paragraph': return `<p>${children || '&nbsp;'}</p>`;
    case 'heading': {
      const level = Math.min(4, Math.max(2, Number(node.attrs?.level) || 3));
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

export function renderAnswerHtml(doc: JSONContent | null | undefined): string {
  if (!doc) return '';
  const raw = renderNode(doc);
  return DOMPurify.sanitize(raw, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'img'],
    FORBID_ATTR: ['style', 'onerror', 'onload'],
  });
}
