import { useEffect, useMemo, useRef } from 'react';
import { EditorContent, useEditor, useEditorState, type JSONContent } from '@tiptap/react';
import { createTiptapExtensions } from '../lib/tiptapExtensions';

export interface RichTextEditorProps {
  value: JSONContent | null;
  disabled?: boolean;
  placeholder?: string;
  onChange: (payload: { json: JSONContent; html: string; plain: string }) => void;
}

export default function RichTextEditor({ value, disabled, onChange }: RichTextEditorProps) {
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const extensions = useMemo(() => createTiptapExtensions(), []);

  const editor = useEditor({
    extensions,
    content: value ?? { type: 'doc', content: [{ type: 'paragraph' }] },
    editable: !disabled,
    onUpdate({ editor: ed }) {
      onChangeRef.current({
        json: ed.getJSON(),
        html: ed.getHTML(),
        plain: ed.getText(),
      });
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
          disabled={disabled}
          aria-pressed={active?.table ?? false}
          onClick={() => !disabled && editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}
          className={btn(active?.table ?? false)}
        >
          + Table
        </button>
      </div>
      <div className="prose prose-sm max-w-none prose-slate p-3.5 dark:prose-invert prose-pre:bg-code-bg prose-pre:text-code-fg">
        <EditorContent editor={editor} />
      </div>
    </div>
  );
}
