import { memo, useEffect, useMemo, useRef } from 'react';
import { EditorContent, useEditor, useEditorState, type JSONContent } from '@tiptap/react';
import { createTiptapExtensions } from '../lib/tiptapExtensions';

export interface RichTextEditorProps {
  value: JSONContent | null;
  disabled?: boolean;
  placeholder?: string;
  onChange: (payload: { json: JSONContent }) => void;
}

function RichTextEditor({ value, disabled, onChange }: RichTextEditorProps) {
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const extensions = useMemo(() => createTiptapExtensions(), []);

  const editor = useEditor({
    extensions,
    content: value ?? { type: 'doc', content: [{ type: 'paragraph' }] },
    editable: !disabled,
    onUpdate({ editor: ed }) {
      onChangeRef.current({ json: ed.getJSON() });
    },
  });

  useEffect(() => {
    if (!editor) return;
    editor.setEditable(!disabled);
  }, [editor, disabled]);

  const active = useEditorState({
    editor,
    selector: (ctx) => ({
      bold: ctx.editor?.isActive('bold') ?? false,
      italic: ctx.editor?.isActive('italic') ?? false,
      code: ctx.editor?.isActive('code') ?? false,
      codeBlock: ctx.editor?.isActive('codeBlock') ?? false,
      bulletList: ctx.editor?.isActive('bulletList') ?? false,
      orderedList: ctx.editor?.isActive('orderedList') ?? false,
      heading3: ctx.editor?.isActive('heading', { level: 3 }) ?? false,
      table: ctx.editor?.isActive('table') ?? false,
      tableHeader: ctx.editor?.isActive('tableHeader') ?? false,
    }),
  });

  if (!editor) return null;

  const btn = (isActive: boolean) =>
    `rounded px-2 py-1 text-xs font-medium disabled:opacity-40 ${
      isActive
        ? 'bg-emerald-700 text-white'
        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-800'
    }`;

  return (
    <div className="tiptap-editor overflow-hidden rounded-lg border border-slate-300 bg-surface">
      <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 bg-slate-50 px-2 py-1.5">
        <button
          type="button"
          disabled={disabled}
          aria-pressed={active?.bold ?? false}
          onClick={() => !disabled && editor.chain().focus().toggleBold().run()}
          className={btn(active?.bold ?? false)}
        >
          Bold
        </button>
        <button
          type="button"
          disabled={disabled}
          aria-pressed={active?.italic ?? false}
          onClick={() => !disabled && editor.chain().focus().toggleItalic().run()}
          className={btn(active?.italic ?? false)}
        >
          Italic
        </button>
        <button
          type="button"
          disabled={disabled}
          aria-pressed={active?.code ?? false}
          onClick={() => !disabled && editor.chain().focus().toggleCode().run()}
          className={btn(active?.code ?? false)}
        >
          Code
        </button>
        <button
          type="button"
          disabled={disabled}
          aria-pressed={active?.codeBlock ?? false}
          onClick={() => !disabled && editor.chain().focus().toggleCodeBlock().run()}
          className={btn(active?.codeBlock ?? false)}
        >
          Code block
        </button>
        <button
          type="button"
          disabled={disabled}
          aria-pressed={active?.bulletList ?? false}
          onClick={() => !disabled && editor.chain().focus().toggleBulletList().run()}
          className={btn(active?.bulletList ?? false)}
        >
          • List
        </button>
        <button
          type="button"
          disabled={disabled}
          aria-pressed={active?.orderedList ?? false}
          onClick={() => !disabled && editor.chain().focus().toggleOrderedList().run()}
          className={btn(active?.orderedList ?? false)}
        >
          1. List
        </button>
        <button
          type="button"
          disabled={disabled}
          aria-pressed={active?.heading3 ?? false}
          onClick={() => !disabled && editor.chain().focus().toggleHeading({ level: 3 }).run()}
          className={btn(active?.heading3 ?? false)}
        >
          H3
        </button>
        <button
          type="button"
          disabled={disabled || (active?.table ?? false)}
          aria-pressed={active?.table ?? false}
          title={active?.table ? 'Cursor is already inside a table' : 'Insert a 3×3 table'}
          onClick={() => !disabled && editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}
          className={btn(active?.table ?? false)}
        >
          + Table
        </button>
        {active?.table && (
          <>
            <span className="mx-0.5 h-4 w-px bg-slate-300" aria-hidden="true" />
            <button
              type="button"
              disabled={disabled}
              title="Insert row above"
              onClick={() => !disabled && editor.chain().focus().addRowBefore().run()}
              className={btn(false)}
            >
              + Row above
            </button>
            <button
              type="button"
              disabled={disabled}
              title="Insert row below"
              onClick={() => !disabled && editor.chain().focus().addRowAfter().run()}
              className={btn(false)}
            >
              + Row
            </button>
            <button
              type="button"
              disabled={disabled}
              title="Delete current row"
              onClick={() => !disabled && editor.chain().focus().deleteRow().run()}
              className={btn(false)}
            >
              − Row
            </button>
            <button
              type="button"
              disabled={disabled}
              title="Insert column right"
              onClick={() => !disabled && editor.chain().focus().addColumnAfter().run()}
              className={btn(false)}
            >
              + Col
            </button>
            <button
              type="button"
              disabled={disabled}
              title="Delete current column"
              onClick={() => !disabled && editor.chain().focus().deleteColumn().run()}
              className={btn(false)}
            >
              − Col
            </button>
            <button
              type="button"
              disabled={disabled}
              aria-pressed={active?.tableHeader ?? false}
              title="Toggle header row styling"
              onClick={() => !disabled && editor.chain().focus().toggleHeaderRow().run()}
              className={btn(active?.tableHeader ?? false)}
            >
              Header row
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => !disabled && editor.chain().focus().deleteTable().run()}
              className="rounded px-2 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-40 dark:text-rose-300"
            >
              Delete table
            </button>
          </>
        )}
      </div>
      <div className="prose prose-sm max-w-none prose-slate p-3.5 dark:prose-invert prose-pre:bg-code-bg prose-pre:text-code-fg">
        <EditorContent editor={editor} />
      </div>
    </div>
  );
}

export default memo(RichTextEditor);
