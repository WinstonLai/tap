// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { JSONContent } from '@tiptap/react';
import { describe, expect, it } from 'vitest';
import RichTextEditor from './RichTextEditor';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function findButton(container: HTMLElement, label: string): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === label);
}

describe('RichTextEditor table management controls', () => {
  it('shows contextual row/column/delete controls inside a table and executes them cleanly', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root: Root = createRoot(container);
    let latestJson: JSONContent | null = null;

    try {
      act(() => {
        root.render(
          createElement(RichTextEditor, {
            value: null,
            onChange: ({ json }) => {
              latestJson = json;
            },
          }),
        );
      });

      // Initially no table controls are visible
      expect(findButton(container, '+ Table')).toBeTruthy();
      expect(findButton(container, '+ Row')).toBeUndefined();
      expect(findButton(container, 'Delete table')).toBeUndefined();

      // Insert 3x3 table
      act(() => {
        findButton(container, '+ Table')!.click();
      });

      expect(container.querySelectorAll('tr')).toHaveLength(3);
      expect(container.querySelectorAll('tr')[0].children).toHaveLength(3);
      expect(findButton(container, '+ Table')?.disabled).toBe(true);
      expect(findButton(container, '+ Row above')).toBeTruthy();
      expect(findButton(container, '+ Row')).toBeTruthy();
      expect(findButton(container, '− Row')).toBeTruthy();
      expect(findButton(container, '+ Col')).toBeTruthy();
      expect(findButton(container, '− Col')).toBeTruthy();
      expect(findButton(container, 'Header row')).toBeTruthy();
      expect(findButton(container, 'Delete table')).toBeTruthy();

      // Deleting the header row leaves only <td> cells; + Row above + Header row restores <th> header row (TC-4.2)
      expect(container.querySelectorAll('th')).toHaveLength(3);
      act(() => {
        findButton(container, '− Row')!.click();
      });
      expect(container.querySelectorAll('tr')).toHaveLength(2);
      expect(container.querySelectorAll('th')).toHaveLength(0);

      act(() => {
        findButton(container, '+ Row above')!.click();
      });
      expect(container.querySelectorAll('tr')).toHaveLength(3);

      act(() => {
        findButton(container, 'Header row')!.click();
      });
      expect(container.querySelectorAll('th')).toHaveLength(3);

      // Add a row -> 4 rows
      act(() => {
        findButton(container, '+ Row')!.click();
      });
      expect(container.querySelectorAll('tr')).toHaveLength(4);

      // Delete a row -> 3 rows
      act(() => {
        findButton(container, '− Row')!.click();
      });
      expect(container.querySelectorAll('tr')).toHaveLength(3);

      // Add a column -> 4 columns
      act(() => {
        findButton(container, '+ Col')!.click();
      });
      expect(container.querySelectorAll('tr')[0].children).toHaveLength(4);

      // Delete a column -> 3 columns
      act(() => {
        findButton(container, '− Col')!.click();
      });
      expect(container.querySelectorAll('tr')[0].children).toHaveLength(3);

      // Delete table removes it completely and hides contextual controls
      act(() => {
        findButton(container, 'Delete table')!.click();
      });
      expect(container.querySelectorAll('table')).toHaveLength(0);
      expect(findButton(container, '+ Row')).toBeUndefined();
      expect(findButton(container, 'Delete table')).toBeUndefined();
      expect(findButton(container, '+ Table')?.disabled).toBe(false);
      expect(latestJson).toBeTruthy();
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });
});
