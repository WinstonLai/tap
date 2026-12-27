import { memo, useEffect, useId, useMemo, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { renderMarkdownHtml } from '../lib/richtext/markdown';
import type { AssessmentStatus } from '../lib/types';

export const FORM_LABEL_CLASS = 'block text-sm font-medium text-slate-700';
export const FORM_INPUT_CLASS =
  'mt-1 w-full rounded-lg border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-800';

export function Button({
  variant = 'primary',
  size = 'md',
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
  size?: 'sm' | 'md';
}) {
  const base =
    'inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition focus:outline-none focus:ring-2 focus:ring-emerald-500/50 disabled:cursor-not-allowed disabled:opacity-50';
  const sizes = {
    sm: 'px-2.5 py-1.5 text-xs',
    md: 'px-3.5 py-2 text-sm',
  }[size];
  const variants = {
    primary: 'bg-emerald-700 text-white hover:bg-emerald-800 shadow-sm',
    secondary: 'border border-slate-300 bg-surface text-slate-700 hover:bg-slate-100',
    danger: 'bg-rose-700 text-white hover:bg-rose-800 shadow-sm',
    ghost: 'text-slate-600 hover:bg-slate-100 hover:text-slate-800',
  }[variant];
  return <button className={`${base} ${sizes} ${variants} ${className}`} {...props} />;
}

export function Badge({
  tone = 'slate',
  children,
}: {
  tone?: 'slate' | 'emerald' | 'amber' | 'rose' | 'indigo' | 'sky';
  children: ReactNode;
}) {
  const tones = {
    slate: 'bg-slate-100 text-slate-700 border-slate-200',
    emerald: 'bg-emerald-50 text-emerald-800 dark:text-emerald-300 border-emerald-200',
    amber: 'bg-amber-50 text-amber-800 dark:text-amber-300 border-amber-200',
    rose: 'bg-rose-50 text-rose-800 dark:text-rose-300 border-rose-200',
    indigo: 'bg-indigo-50 text-indigo-800 dark:text-indigo-300 border-indigo-200',
    sky: 'bg-sky-50 text-sky-800 dark:text-sky-300 border-sky-200',
  }[tone];
  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${tones}`}>
      {children}
    </span>
  );
}

export function Alert({
  tone = 'rose',
  children,
}: {
  tone?: 'rose' | 'amber' | 'emerald' | 'sky';
  children: ReactNode;
}) {
  const tones = {
    rose: 'border-rose-200 bg-rose-50 text-rose-800 dark:text-rose-300',
    amber: 'border-amber-200 bg-amber-50 text-amber-900 dark:text-amber-300',
    emerald: 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:text-emerald-300',
    sky: 'border-sky-200 bg-sky-50 text-sky-900 dark:text-sky-300',
  }[tone];
  return <div className={`rounded-lg border px-3.5 py-2.5 text-sm ${tones}`}>{children}</div>;
}

export function Spinner({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="flex items-center gap-2.5 py-6 text-sm text-slate-500">
      <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-emerald-600" />
      <span>{label}</span>
    </div>
  );
}

// Track open modal stack so Escape only closes the top-most open modal.
const openModalStack: symbol[] = [];

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !el.hasAttribute('disabled') && el.getAttribute('aria-hidden') !== 'true',
  );
}

export function Modal({
  open,
  title,
  onClose,
  children,
  maxWidth = 'max-w-lg',
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  maxWidth?: string;
}) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;

    const modalToken = Symbol('modal');
    openModalStack.push(modalToken);
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const dialog = dialogRef.current;
    if (dialog) {
      const preferred =
        dialog.querySelector<HTMLElement>('[data-autofocus]') ?? getFocusableElements(dialog)[0] ?? dialog;
      preferred.focus();
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (openModalStack[openModalStack.length - 1] !== modalToken) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
        return;
      }
      if (e.key === 'Tab' && dialog) {
        const focusables = getFocusableElements(dialog);
        if (focusables.length === 0) {
          e.preventDefault();
          dialog.focus();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;
        if (e.shiftKey) {
          if (!active || active === first || !dialog.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else if (!active || active === last || !dialog.contains(active)) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      const idx = openModalStack.lastIndexOf(modalToken);
      if (idx >= 0) openModalStack.splice(idx, 1);
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected && typeof prev.focus === 'function') {
        prev.focus();
      }
    };
  }, [open]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px]">
      <div
        ref={dialogRef}
        tabIndex={-1}
        className={`max-h-[90vh] w-full ${maxWidth} overflow-y-auto rounded-xl border border-slate-200 bg-surface-raised p-6 shadow-xl focus:outline-none`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="mb-4 flex items-center justify-between gap-4">
          <h2 id={titleId} className="text-lg font-semibold text-slate-800">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md px-2 py-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
            aria-label="Close modal"
          >
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function ConfirmModal({
  open,
  title,
  message,
  children,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  confirmVariant = 'primary',
  busy = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message?: string;
  children?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  confirmVariant?: 'primary' | 'secondary' | 'danger';
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal open={open} title={title} onClose={() => !busy && onCancel()} maxWidth="max-w-md">
      <div className="space-y-4">
        {message && <p className="text-sm text-slate-600">{message}</p>}
        {children}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button type="button" variant={confirmVariant} onClick={onConfirm} disabled={busy} data-autofocus="">
            {busy ? 'Working…' : confirmLabel}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export function assessmentStatusTone(status: AssessmentStatus): 'emerald' | 'amber' | 'slate' {
  return status === 'published' ? 'emerald' : status === 'draft' ? 'amber' : 'slate';
}

export const Markdown = /*#__PURE__*/ memo(function Markdown({ md, className = '' }: { md: string; className?: string }) {
  const html = useMemo(() => ({ __html: renderMarkdownHtml(md) }), [md]);
  return (
    <div
      className={`prose prose-sm max-w-none prose-slate dark:prose-invert prose-pre:bg-code-bg prose-pre:text-code-fg ${className}`}
      dangerouslySetInnerHTML={html}
    />
  );
});
