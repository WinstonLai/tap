import { useEffect, useLayoutEffect, useRef, useState } from 'react';

export interface MenuItem {
  label: string;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
}

/** Position-fixed row popover menu so scrolling tables never clip it; supports Escape and Arrow keyboard navigation. */
export default function ActionMenu({ items }: { items: MenuItem[] }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    if (!open || !btnRef.current || !menuRef.current) return;
    const btnRect = btnRef.current.getBoundingClientRect();
    const menuRect = menuRef.current.getBoundingClientRect();
    const menuW = menuRect.width || 180;
    const menuH = menuRect.height || 220;
    const top = Math.max(12, Math.min(window.innerHeight - menuH - 12, btnRect.bottom + 6));
    const left = Math.max(12, Math.min(window.innerWidth - menuW - 12, btnRect.right - menuW));
    setPos({ top, left });
  }, [open, items.length]);

  useEffect(() => {
    if (!open) return;
    const getButtons = () =>
      Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:not(:disabled)') ?? []);
    // Focus first enabled item when opening
    getButtons()[0]?.focus();

    const close = () => setOpen(false);
    const onDown = (e: MouseEvent) => {
      if (menuRef.current?.contains(e.target as Node) || btnRef.current?.contains(e.target as Node)) return;
      close();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
        btnRef.current?.focus();
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
        const buttons = getButtons();
        if (!buttons.length) return;
        e.preventDefault();
        const curIdx = buttons.indexOf(document.activeElement as HTMLButtonElement);
        let nextIdx = 0;
        if (e.key === 'ArrowDown') nextIdx = curIdx >= 0 ? (curIdx + 1) % buttons.length : 0;
        else if (e.key === 'ArrowUp') nextIdx = curIdx >= 0 ? (curIdx - 1 + buttons.length) % buttons.length : buttons.length - 1;
        else if (e.key === 'End') nextIdx = buttons.length - 1;
        buttons[nextIdx]?.focus();
      }
    };
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const toggle = () => {
    if (!open && btnRef.current) {
      const rect = btnRef.current.getBoundingClientRect();
      setPos({
        top: Math.max(12, Math.min(window.innerHeight - 220, rect.bottom + 6)),
        left: Math.max(12, rect.right - 180),
      });
    }
    setOpen((v) => !v);
  };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={toggle}
        aria-label="More actions"
        aria-haspopup="menu"
        aria-expanded={open}
        className="rounded-lg border border-slate-200 bg-surface px-2.5 py-1.5 text-sm text-slate-600 hover:bg-slate-100"
      >
        ⋯
      </button>
      {open && (
        <div
          ref={menuRef}
          role="menu"
          style={{ top: pos.top, left: pos.left }}
          className="fixed z-50 w-44 rounded-lg border border-slate-200 bg-surface-raised py-1 shadow-lg"
        >
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => {
                setOpen(false);
                item.onClick();
              }}
              className={`block w-full px-3.5 py-2 text-left text-sm disabled:opacity-40 ${
                item.danger
                  ? 'text-rose-700 dark:text-rose-400 hover:bg-rose-50'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </>
  );
}
