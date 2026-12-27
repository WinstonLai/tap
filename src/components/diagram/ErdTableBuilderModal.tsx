import { useEffect, useState, type FormEvent } from 'react';
import {
  defaultColumnsForKind,
  parseColumnsText,
  type ErdColumn,
  type ErdKeyKind,
  type ErdTableKind,
  type ErdTableSpec,
} from '../../lib/diagram/erdShapes';
import { Button, FORM_INPUT_CLASS, Modal } from '../ui';

function defaultTableNameForKind(kind: ErdTableKind): string {
  return kind === 'fact' ? 'fact_daily_activity' : kind === 'dimension' ? 'dim_user' : 'users';
}

export interface ErdTableBuilderModalProps {
  open: boolean;
  initialKind: ErdTableKind;
  openNonce: number;
  onClose: () => void;
  onInsertTable: (spec: ErdTableSpec) => void;
}

export default function ErdTableBuilderModal({
  open,
  initialKind,
  openNonce,
  onClose,
  onInsertTable,
}: ErdTableBuilderModalProps) {
  const [tableKind, setTableKind] = useState<ErdTableKind>(initialKind);
  const [tableName, setTableName] = useState(() => defaultTableNameForKind(initialKind));
  const [columns, setColumns] = useState<ErdColumn[]>(() => defaultColumnsForKind(initialKind));
  const [bulkMode, setBulkMode] = useState(false);
  const [bulkText, setBulkText] = useState('');

  useEffect(() => {
    if (!open) return;
    setTableKind(initialKind);
    setTableName(defaultTableNameForKind(initialKind));
    setColumns(defaultColumnsForKind(initialKind));
    setBulkMode(false);
    setBulkText('');
  }, [open, initialKind, openNonce]);

  const switchTableKind = (kind: ErdTableKind) => {
    setTableKind(kind);
    if (!tableName.trim() || ['users', 'fact_daily_activity', 'dim_user'].includes(tableName.trim())) {
      setTableName(defaultTableNameForKind(kind));
    }
  };

  const toggleBulkMode = () => {
    if (!bulkMode) {
      setBulkText(
        columns
          .filter((c) => c.name.trim())
          .map((c) => [c.key, c.name, c.type].filter(Boolean).join(' '))
          .join('\n'),
      );
      setBulkMode(true);
    } else {
      const parsed = parseColumnsText(bulkText);
      if (parsed.length) setColumns(parsed);
      setBulkMode(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const finalCols = bulkMode ? parseColumnsText(bulkText) : columns.filter((c) => c.name.trim().length > 0);
    onInsertTable({
      name: tableName.trim() || 'new_table',
      kind: tableKind,
      columns: finalCols,
    });
  };

  return (
    <Modal open={open} title="Add ERD / Star Schema Table" onClose={onClose} maxWidth="max-w-xl">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-medium text-slate-700">Table Role</label>
            <select
              value={tableKind}
              onChange={(e) => switchTableKind(e.target.value as ErdTableKind)}
              className={FORM_INPUT_CLASS}
            >
              <option value="entity">Entity Table (Operational ERD)</option>
              <option value="fact">Fact Table (Star Schema)</option>
              <option value="dimension">Dimension Table (Star Schema)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700">Table Name</label>
            <input
              type="text"
              required
              value={tableName}
              onChange={(e) => setTableName(e.target.value)}
              placeholder="e.g. users, fact_daily_activity, dim_user"
              className={`${FORM_INPUT_CLASS} font-mono`}
            />
          </div>
        </div>

        <div>
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-medium text-slate-700">Columns (PK / FK / Attributes)</span>
            <button
              type="button"
              onClick={toggleBulkMode}
              className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline"
            >
              {bulkMode ? 'Switch to row editor' : 'Quick paste (one per line)'}
            </button>
          </div>

          {bulkMode ? (
            <div className="space-y-1.5">
              <textarea
                rows={6}
                value={bulkText}
                onChange={(e) => setBulkText(e.target.value)}
                placeholder={'PK user_id VARCHAR\nFK device_id VARCHAR\nstep_count INT\nactivity_date DATE'}
                className="w-full rounded-lg border border-slate-300 bg-surface p-2.5 font-mono text-xs text-slate-800"
              />
              <p className="text-xs text-slate-500">
                Format: optional <code>PK</code> / <code>FK</code> / <code>PK, FK</code>, column name, and optional data
                type.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {columns.map((col, idx) => (
                <div key={idx} className="grid grid-cols-[92px_1fr_110px_32px] gap-1.5">
                  <select
                    aria-label={`Key for column ${idx + 1}`}
                    value={col.key ?? ''}
                    onChange={(e) =>
                      setColumns((prev) =>
                        prev.map((c, i) => (i === idx ? { ...c, key: e.target.value as ErdKeyKind } : c)),
                      )
                    }
                    className="rounded-md border border-slate-300 bg-surface px-2 py-1.5 font-mono text-xs text-slate-800"
                  >
                    <option value="">—</option>
                    <option value="PK">PK</option>
                    <option value="FK">FK</option>
                    <option value="PK, FK">PK, FK</option>
                  </select>
                  <input
                    type="text"
                    value={col.name}
                    onChange={(e) =>
                      setColumns((prev) => prev.map((c, i) => (i === idx ? { ...c, name: e.target.value } : c)))
                    }
                    placeholder="column_name"
                    className="rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 font-mono text-xs text-slate-800"
                  />
                  <input
                    type="text"
                    value={col.type ?? ''}
                    onChange={(e) =>
                      setColumns((prev) => prev.map((c, i) => (i === idx ? { ...c, type: e.target.value } : c)))
                    }
                    placeholder="VARCHAR"
                    className="rounded-md border border-slate-300 bg-surface px-2.5 py-1.5 font-mono text-xs text-slate-800"
                  />
                  <button
                    type="button"
                    aria-label="Remove column"
                    onClick={() => setColumns((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev))}
                    className="rounded-md border border-slate-200 text-xs text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                  >
                    ✕
                  </button>
                </div>
              ))}
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => setColumns((prev) => [...prev, { key: '', name: '', type: 'VARCHAR' }])}
              >
                + Add column
              </Button>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit">Insert Table onto Canvas</Button>
        </div>
      </form>
    </Modal>
  );
}
