import { marked } from 'marked';
import DOMPurify from 'dompurify';

export function renderMarkdownHtml(md: string): string {
  const raw = marked.parse(md ?? '', { async: false, gfm: true, breaks: false });
  return DOMPurify.sanitize(typeof raw === 'string' ? raw : '', {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'textarea', 'select', 'img'],
    FORBID_ATTR: ['onerror', 'onload', 'onclick', 'style'],
  });
}
