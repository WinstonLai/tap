// Ensures candidate assessment instructions always clarify that the portal code editor
// has no runtime execution and encourage candidates to test code in Databricks Free Edition.

export const CODE_EDITOR_GUIDELINE =
  'The code editor in this web portal does not support runtime execution. You are encouraged to set up **Databricks Free Edition** to run and test your SQL/PySpark code, and only paste your confirmed code into this web portal.';

const GUIDELINES_HEADING_RE =
  /\b(guideline|guidelines|instruction|instructions|expectation|expectations|note|notes|rule|rules)\b/i;

/**
 * Replaces legacy "Databricks Community Edition" wording (any casing / inline whitespace)
 * with "Databricks Free Edition".
 */
export function normalizeDatabricksEdition(text: string): string {
  return text.replace(/\bDatabricks\s+Community\s+Edition\b/gi, 'Databricks Free Edition');
}

/**
 * Appends the Databricks Free Edition / no-runtime code editor guideline to an assessment's
 * `intro_md` when not already mentioned, and normalizes any legacy "Databricks Community Edition"
 * wording to "Databricks Free Edition" while preserving existing markdown structure cleanly.
 */
export function withCodeEditorGuideline(introMd: string): string {
  const updated = normalizeDatabricksEdition(introMd);
  const normalized = updated.replace(/\r\n/g, '\n').trimEnd();
  if (!normalized) {
    return `## Code Editor & Testing\n\n- ${CODE_EDITOR_GUIDELINE}`;
  }
  if (/\bdatabricks\b/i.test(normalized)) {
    return updated;
  }

  const headings = [...normalized.matchAll(/^(#{1,6})\s+(.+)$/gm)];
  const lastHeading = headings[headings.length - 1];

  if (lastHeading && lastHeading.index !== undefined && GUIDELINES_HEADING_RE.test(lastHeading[2])) {
    const trailingSection = normalized.slice(lastHeading.index + lastHeading[0].length).trim();
    if (trailingSection) {
      const paragraphs = trailingSection.split(/\n\s*\n/);
      const lastParagraph = paragraphs[paragraphs.length - 1] ?? '';

      const bulletMatch = lastParagraph.match(/^([-*+])\s+/);
      if (bulletMatch) {
        return `${normalized}\n${bulletMatch[1]} ${CODE_EDITOR_GUIDELINE}`;
      }

      if (/^\d+[.)]\s+/.test(lastParagraph)) {
        const topNumbers = [...lastParagraph.matchAll(/^(\d+)([.)])\s+/gm)];
        const lastNumber = topNumbers[topNumbers.length - 1];
        if (lastNumber) {
          const nextNum = Number(lastNumber[1]) + 1;
          return `${normalized}\n${nextNum}${lastNumber[2]} ${CODE_EDITOR_GUIDELINE}`;
        }
      }
    }
    return `${normalized}\n\n- ${CODE_EDITOR_GUIDELINE}`;
  }

  const headingHashes = lastHeading?.[1] ?? '##';
  return `${normalized}\n\n${headingHashes} Code Editor & Testing\n\n- ${CODE_EDITOR_GUIDELINE}`;
}
