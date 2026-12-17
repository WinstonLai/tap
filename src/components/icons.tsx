export function MaximizeIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      <path d="M15 3h6v6" />
      <path d="M9 21H3v-6" />
      <path d="M21 3l-7 7" />
      <path d="M3 21l7-7" />
    </svg>
  );
}

export function MinimizeIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      <path d="M4 14h6v6" />
      <path d="M20 10h-6V4" />
      <path d="M14 10l7-7" />
      <path d="M3 21l7-7" />
    </svg>
  );
}

export function ClockIcon() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      <circle cx="12" cy="12" r="10" />
      <polyline points="12 6 12 12 16 14" />
    </svg>
  );
}

export function SquircleTileDefs({ uid }: { uid: string }) {
  return (
    <>
      <linearGradient id={`${uid}-bg`} x1="4" y1="2" x2="60" y2="62" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#052e2b" />
        <stop offset="52%" stopColor="#073b3a" />
        <stop offset="100%" stopColor="#0a2540" />
      </linearGradient>
      <radialGradient
        id={`${uid}-aura-tl`}
        cx="0"
        cy="0"
        r="1"
        gradientUnits="userSpaceOnUse"
        gradientTransform="translate(14 12) rotate(45) scale(36)"
      >
        <stop offset="0%" stopColor="#a3e635" stopOpacity="0.34" />
        <stop offset="100%" stopColor="#34d399" stopOpacity="0" />
      </radialGradient>
      <radialGradient
        id={`${uid}-aura-br`}
        cx="0"
        cy="0"
        r="1"
        gradientUnits="userSpaceOnUse"
        gradientTransform="translate(54 54) rotate(-135) scale(34)"
      >
        <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.34" />
        <stop offset="100%" stopColor="#8b5cf6" stopOpacity="0" />
      </radialGradient>
      <linearGradient id={`${uid}-rim`} x1="6" y1="4" x2="58" y2="60" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#bef264" stopOpacity="0.55" />
        <stop offset="50%" stopColor="#34d399" stopOpacity="0.35" />
        <stop offset="100%" stopColor="#22d3ee" stopOpacity="0.5" />
      </linearGradient>
    </>
  );
}

export function SquircleTileRects({ uid }: { uid: string }) {
  return (
    <>
      <rect x="2" y="2" width="60" height="60" rx="16" fill={`url(#${uid}-bg)`} />
      <rect x="2" y="2" width="60" height="60" rx="16" fill={`url(#${uid}-aura-tl)`} />
      <rect x="2" y="2" width="60" height="60" rx="16" fill={`url(#${uid}-aura-br)`} />
      <rect x="2.75" y="2.75" width="58.5" height="58.5" rx="15.25" stroke={`url(#${uid}-rim)`} strokeWidth="1.5" />
    </>
  );
}
