import { useEffect } from 'react';
import { EditorContent, useEditor, type JSONContent } from '@tiptap/react';
import { createTiptapExtensions } from '../lib/tiptapExtensions';

export interface RichTextEditorProps {
  value: JSONContent | null;
  disabled?: boolean;
  placeholder?: string;
  onChange: (payload: { json: JSONContent; html: string; plain: string }) => void;
}

export default function RichTextEditor({ value, disabled, onChange }: RichTextEditorProps) {
  const editor = useEditor({
    extensions: createTiptapExtensions(),
    content: value ?? { type: 'doc', content: [{ type: 'paragraph' }] },
    editable: !disabled,
    onUpdate({ editor: ed }) {
      onChange({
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

  if (!editor) return null;

  const btn = (active: boolean) =>
    `rounded px-2 py-1 text-xs font-medium ${
      active
        ? 'bg-emerald-700 text-white'
        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-800'
    }`;

  return (
    <div className="tiptap-editor overflow-hidden rounded-lg border border-slate-300 bg-surface">
      <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 bg-slate-50 px-2 py-1.5">
        <button type="button" onClick={() => editor.chain().focus().toggleBold().run()} className={btn(editor.isActive('bold'))}>
          Bold
        </button>
        <button type="button" onClick={() => editor.chain().focus().toggleItalic().run()} className={btn(editor.isActive('italic'))}>
          Italic
        </button>
        <button type="button" onClick={() => editor.chain().focus().toggleCode().run()} className={btn(editor.isActive('code'))}>
          Code
        </button>
        <button type="button" onClick={() => editor.chain().focus().toggleCodeBlock().run()} className={btn(editor.isActive('codeBlock'))}>
          Code block
        </button>
        <button type="button" onClick={() => editor.chain().focus().toggleBulletList().run()} className={btn(editor.isActive('bulletList'))}>
          • List
        </button>
        <button type="button" onClick={() => editor.chain().focus().toggleOrderedList().run()} className={btn(editor.isActive('orderedList'))}>
          1. List
        </button>
        <button type="button" onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()} className={btn(editor.isActive('heading', { level: 3 }))}>
          H3
        </button>
        <button
          type="button"
          onClick={() => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}
          className={btn(editor.isActive('table'))}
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
