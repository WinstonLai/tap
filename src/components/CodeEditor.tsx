import CodeMirror from '@uiw/react-codemirror';
import { sql } from '@codemirror/lang-sql';
import { python } from '@codemirror/lang-python';
import { EditorView } from '@codemirror/view';
import type { CodeLanguage } from '../lib/types';
import { getTheme } from '../lib/theme';

export interface CodeEditorProps {
  value: string;
  language: CodeLanguage;
  disabled?: boolean;
  onChange: (code: string) => void;
  onLanguageChange: (lang: CodeLanguage) => void;
}

export default function CodeEditor({
  value,
  language,
  disabled,
  onChange,
  onLanguageChange,
}: CodeEditorProps) {
  const theme = getTheme();

  return (
    <div className="overflow-hidden rounded-lg border border-slate-300 bg-surface">
      <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3 py-1.5">
        <span className="text-xs font-medium text-slate-500">Code editor</span>
        <div className="flex items-center gap-1">
          {(['sql', 'pyspark'] as const).map((lang) => (
            <button
              key={lang}
              type="button"
              disabled={disabled}
              onClick={() => onLanguageChange(lang)}
              className={`rounded px-2.5 py-1 text-xs font-medium transition ${
                language === lang
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-600 hover:bg-slate-200'
              }`}
            >
              {lang === 'sql' ? 'SQL' : 'PySpark'}
            </button>
          ))}
        </div>
      </div>
      <CodeMirror
        value={value}
        height="320px"
        theme={theme === 'dark' ? 'dark' : 'light'}
        editable={!disabled}
        extensions={[language === 'sql' ? sql() : python(), EditorView.lineWrapping]}
        onChange={(v) => onChange(v)}
      />
    </div>
  );
}
