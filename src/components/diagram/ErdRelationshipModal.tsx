import { useEffect, useState, type FormEvent } from 'react';
import {
  CROWFOOT_PRESETS,
  type CanvasErdTable,
  type CrowFootCardinality,
} from '../../lib/diagram/erdShapes';
import { Button, FORM_INPUT_CLASS, Modal } from '../ui';
import CrowFootGlyph from './CrowFootGlyph';

export interface ErdRelationshipModalProps {
  open: boolean;
  tables: CanvasErdTable[];
  openNonce: number;
  onClose: () => void;
  onInsertRelationship: (params: {
    fromTableId: string;
    toTableId: string;
    cardinality: CrowFootCardinality;
    label: string;
  }) => void;
}

export default function ErdRelationshipModal({
  open,
  tables,
  openNonce,
  onClose,
  onInsertRelationship,
}: ErdRelationshipModalProps) {
  const [fromTableId, setFromTableId] = useState('');
  const [toTableId, setToTableId] = useState('');
  const [linkCardinality, setLinkCardinality] = useState<CrowFootCardinality>('one_to_many');
  const [linkLabel, setLinkLabel] = useState('1:N');

  useEffect(() => {
    if (!open) return;
    if (tables.length >= 2) {
      setFromTableId(tables[0].id);
      setToTableId(tables[1].id);
    }
    setLinkCardinality('one_to_many');
    setLinkLabel('1:N');
    // Reset only when modal opens (openNonce increments on each openLinkModal click).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, openNonce]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!fromTableId || !toTableId || fromTableId === toTableId) return;
    onInsertRelationship({
      fromTableId,
      toTableId,
      cardinality: linkCardinality,
      label: linkLabel,
    });
  };

  return (
    <Modal open={open} title="Connect Tables with Crow's Foot Notation" onClose={onClose} maxWidth="max-w-md">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-medium text-slate-700">From Table (Start)</label>
            <select
              value={fromTableId}
              onChange={(e) => setFromTableId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-surface px-2.5 py-2 font-mono text-xs text-slate-800"
            >
              {tables.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700">To Table (End)</label>
            <select
              value={toTableId}
              onChange={(e) => setToTableId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-surface px-2.5 py-2 font-mono text-xs text-slate-800"
            >
              {tables.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700">Cardinality (Crow&apos;s Foot)</label>
          <div className="mt-1.5 grid grid-cols-2 gap-2">
            {CROWFOOT_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  setLinkCardinality(preset.id);
                  if (!linkLabel.trim() || ['1:1', '1:N', '1:0..N', 'M:N'].includes(linkLabel.trim())) {
                    setLinkLabel(preset.defaultText);
                  }
                }}
                className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-left text-xs transition ${
                  linkCardinality === preset.id
                    ? 'border-emerald-700 bg-emerald-50 text-emerald-800 dark:text-emerald-300'
                    : 'border-slate-300 bg-surface text-slate-700 hover:bg-slate-50'
                }`}
              >
                <CrowFootGlyph id={preset.id} />
                <span className="font-medium">{preset.shortLabel}</span>
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-slate-700">Relationship Label (optional)</label>
          <input
            type="text"
            value={linkLabel}
            onChange={(e) => setLinkLabel(e.target.value)}
            placeholder="e.g. 1:N (user_id)"
            className={FORM_INPUT_CLASS}
          />
        </div>

        {fromTableId && fromTableId === toTableId && (
          <p className="text-xs text-rose-700 dark:text-rose-400">Choose two different tables to connect.</p>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={!fromTableId || !toTableId || fromTableId === toTableId}>
            Insert Relationship
          </Button>
        </div>
      </form>
    </Modal>
  );
}
