import type { CrowFootCardinality } from '../../lib/diagram/erdShapes';

export default function CrowFootGlyph({ id }: { id: CrowFootCardinality }) {
  return (
    <svg width="34" height="14" viewBox="0 0 34 14" fill="none" aria-hidden="true" className="shrink-0">
      <line x1="2" y1="7" x2="32" y2="7" stroke="currentColor" strokeWidth="1.5" />
      {/* Left end */}
      {id === 'many_to_many' ? (
        <>
          <line x1="2" y1="3" x2="9" y2="7" stroke="currentColor" strokeWidth="1.5" />
          <line x1="2" y1="11" x2="9" y2="7" stroke="currentColor" strokeWidth="1.5" />
        </>
      ) : (
        <line x1="6" y1="3" x2="6" y2="11" stroke="currentColor" strokeWidth="1.5" />
      )}
      {/* Right end */}
      {id === 'one_to_one' && <line x1="28" y1="3" x2="28" y2="11" stroke="currentColor" strokeWidth="1.5" />}
      {id === 'one_to_many' && (
        <>
          <line x1="24" y1="3" x2="24" y2="11" stroke="currentColor" strokeWidth="1.5" />
          <line x1="32" y1="3" x2="25" y2="7" stroke="currentColor" strokeWidth="1.5" />
          <line x1="32" y1="11" x2="25" y2="7" stroke="currentColor" strokeWidth="1.5" />
        </>
      )}
      {id === 'zero_or_many' && (
        <>
          <circle cx="22.5" cy="7" r="2.2" fill="var(--color-surface)" stroke="currentColor" strokeWidth="1.4" />
          <line x1="32" y1="3" x2="25" y2="7" stroke="currentColor" strokeWidth="1.5" />
          <line x1="32" y1="11" x2="25" y2="7" stroke="currentColor" strokeWidth="1.5" />
        </>
      )}
      {id === 'many_to_many' && (
        <>
          <line x1="32" y1="3" x2="25" y2="7" stroke="currentColor" strokeWidth="1.5" />
          <line x1="32" y1="11" x2="25" y2="7" stroke="currentColor" strokeWidth="1.5" />
        </>
      )}
    </svg>
  );
}
