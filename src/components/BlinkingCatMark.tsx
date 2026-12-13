import { useId } from 'react';

export default function BlinkingCatMark({
  className = 'h-14 w-14',
  animated = false,
}: {
  className?: string;
  animated?: boolean;
}) {
  const uid = useId().replace(/:/g, '');
  const bgId = `${uid}-bg`;
  const auraTlId = `${uid}-aura-tl`;
  const auraBrId = `${uid}-aura-br`;
  const rimId = `${uid}-rim`;
  const furId = `${uid}-fur`;
  const earInnerId = `${uid}-ear-inner`;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={`rounded-[25%] ${className}`}
    >
      <defs>
        <linearGradient id={bgId} x1="4" y1="2" x2="60" y2="62" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#052e2b" />
          <stop offset="52%" stopColor="#073b3a" />
          <stop offset="100%" stopColor="#0a2540" />
        </linearGradient>
        <radialGradient
          id={auraTlId}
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
          id={auraBrId}
          cx="0"
          cy="0"
          r="1"
          gradientUnits="userSpaceOnUse"
          gradientTransform="translate(54 54) rotate(-135) scale(34)"
        >
          <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.34" />
          <stop offset="100%" stopColor="#8b5cf6" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={rimId} x1="6" y1="4" x2="58" y2="60" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#bef264" stopOpacity="0.55" />
          <stop offset="50%" stopColor="#34d399" stopOpacity="0.35" />
          <stop offset="100%" stopColor="#22d3ee" stopOpacity="0.5" />
        </linearGradient>
        <linearGradient id={furId} x1="16" y1="14" x2="48" y2="52" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fffbeb" />
          <stop offset="55%" stopColor="#fde68a" />
          <stop offset="100%" stopColor="#fbbf24" />
        </linearGradient>
        <linearGradient id={earInnerId} x1="16" y1="15" x2="24" y2="26" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#fda4af" />
          <stop offset="100%" stopColor="#fb7185" />
        </linearGradient>
      </defs>

      {/* Matching squircle icon tile */}
      <rect x="2" y="2" width="60" height="60" rx="16" fill={`url(#${bgId})`} />
      <rect x="2" y="2" width="60" height="60" rx="16" fill={`url(#${auraTlId})`} />
      <rect x="2" y="2" width="60" height="60" rx="16" fill={`url(#${auraBrId})`} />
      <rect x="2.75" y="2.75" width="58.5" height="58.5" rx="15.25" stroke={`url(#${rimId})`} strokeWidth="1.5" />

      {/* Animated cat portrait */}
      <g className={animated ? 'brand-cat-head' : undefined}>
        {/* Left ear */}
        <path
          d="M15.2 29.5L13.8 14.2C13.6 12.1 15.8 10.9 17.5 12L27.2 19.6Z"
          fill={`url(#${furId})`}
        />
        <path
          d="M17.2 25.4L16.6 16.5L23.5 21.4Z"
          fill={`url(#${earInnerId})`}
          fillOpacity="0.82"
        />

        {/* Right ear (with subtle playful twitch) */}
        <g className={animated ? 'brand-cat-ear' : undefined}>
          <path
            d="M48.8 29.5L50.2 14.2C50.4 12.1 48.2 10.9 46.5 12L36.8 19.6Z"
            fill={`url(#${furId})`}
          />
          <path
            d="M46.8 25.4L47.4 16.5L40.5 21.4Z"
            fill={`url(#${earInnerId})`}
            fillOpacity="0.82"
          />
        </g>

        {/* Plump cat face */}
        <path
          d="M14 34.5C14 24 21.5 18.8 32 18.8C42.5 18.8 50 24 50 34.5C50 44.8 42.5 50.6 32 50.6C21.5 50.6 14 44.8 14 34.5Z"
          fill={`url(#${furId})`}
        />

        {/* Soft forehead tabby stripes */}
        <rect x="30.8" y="19.6" width="2.4" height="5.2" rx="1.2" fill="#d97706" fillOpacity="0.4" />
        <rect
          x="26.4"
          y="20.4"
          width="2.1"
          height="4"
          rx="1.05"
          transform="rotate(-11 27.4 22.4)"
          fill="#d97706"
          fillOpacity="0.34"
        />
        <rect
          x="35.5"
          y="20.4"
          width="2.1"
          height="4"
          rx="1.05"
          transform="rotate(11 36.5 22.4)"
          fill="#d97706"
          fillOpacity="0.34"
        />

        {/* Rosy cheeks */}
        <ellipse cx="19" cy="38.8" rx="3.1" ry="1.7" fill="#fb7185" fillOpacity="0.38" />
        <ellipse cx="45" cy="38.8" rx="3.1" ry="1.7" fill="#fb7185" fillOpacity="0.38" />

        {/* Left blinking eye */}
        <g className={animated ? 'brand-cat-eye' : undefined}>
          <ellipse cx="23.5" cy="33.8" rx="3.4" ry="4.2" fill="#0f172a" />
          <circle cx="22.3" cy="32.2" r="1.35" fill="#ffffff" />
          <circle cx="24.6" cy="35.2" r="0.6" fill="#ffffff" fillOpacity="0.8" />
        </g>

        {/* Right blinking eye */}
        <g className={animated ? 'brand-cat-eye' : undefined}>
          <ellipse cx="40.5" cy="33.8" rx="3.4" ry="4.2" fill="#0f172a" />
          <circle cx="39.3" cy="32.2" r="1.35" fill="#ffffff" />
          <circle cx="41.6" cy="35.2" r="0.6" fill="#ffffff" fillOpacity="0.8" />
        </g>

        {/* Cute nose & mouth */}
        <path d="M29.8 37.1Q32 36.1 34.2 37.1Q32 39.7 29.8 37.1Z" fill="#fb7185" />
        <path
          d="M28.2 40.6Q30.1 42.6 32 40.4Q33.9 42.6 35.8 40.6"
          stroke="#0f172a"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Whiskers */}
        <path
          d="M16.5 36.8L9.6 35.4M16.5 39.8L9.8 41.4M47.5 36.8L54.4 35.4M47.5 39.8L54.2 41.4"
          stroke="#fef3c7"
          strokeOpacity="0.8"
          strokeWidth="1.4"
          strokeLinecap="round"
        />
      </g>

      {/* Subtle ambient accents echoing BrandMark */}
      <path
        d="M52.5 46.5L53.3 49L55.8 49.8L53.3 50.6L52.5 53.1L51.7 50.6L49.2 49.8L51.7 49L52.5 46.5Z"
        fill="#d9f99d"
        className={animated ? 'brand-sparkle' : undefined}
      />
      <circle cx="11.8" cy="50.5" r="1.8" fill="#67e8f9" fillOpacity="0.85" />
    </svg>
  );
}
