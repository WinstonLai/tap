import { useId } from 'react';

export default function BrandMark({
  className = 'h-8 w-8',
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
  const heartId = `${uid}-heart`;
  const leafId = `${uid}-leaf`;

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
        <linearGradient id={heartId} x1="15" y1="18" x2="48" y2="51" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#34d399" />
          <stop offset="52%" stopColor="#10b981" />
          <stop offset="100%" stopColor="#06b6d4" />
        </linearGradient>
        <linearGradient id={leafId} x1="31" y1="18" x2="43" y2="9" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#4ade80" />
          <stop offset="100%" stopColor="#bef264" />
        </linearGradient>
      </defs>

      {/* Squircle icon tile */}
      <rect x="2" y="2" width="60" height="60" rx="16" fill={`url(#${bgId})`} />
      <rect x="2" y="2" width="60" height="60" rx="16" fill={`url(#${auraTlId})`} />
      <rect x="2" y="2" width="60" height="60" rx="16" fill={`url(#${auraBrId})`} />
      <rect x="2.75" y="2.75" width="58.5" height="58.5" rx="15.25" stroke={`url(#${rimId})`} strokeWidth="1.5" />

      {/* Fresh sprout leaf */}
      <path
        d="M31.2 18.6C31.1 12.2 36.2 8.2 43.2 9.2C42.2 15.6 37.5 19.3 31.2 18.6Z"
        fill={`url(#${leafId})`}
      />
      <path
        d="M32.6 17.3C35.2 14.8 37.8 12.8 40.7 11.2"
        stroke="#052e2b"
        strokeOpacity="0.45"
        strokeWidth="1.2"
        strokeLinecap="round"
      />

      {/* Vitality heart */}
      <path
        d="M31 51.5C31 51.5 13 40.5 13 27.6C13 21.3 18 16.6 23.8 16.6C27.2 16.6 29.7 18.3 31 20.6C32.3 18.3 34.8 16.6 38.2 16.6C44 16.6 49 21.3 49 27.6C49 40.5 31 51.5 31 51.5Z"
        fill={`url(#${heartId})`}
      />

      {/* Soft glossy lobe highlight */}
      <path
        d="M17.4 25.8C17.8 22.3 20.3 20 23.4 19.8"
        stroke="#ffffff"
        strokeOpacity="0.4"
        strokeWidth="2"
        strokeLinecap="round"
      />

      {/* Active heartbeat pulse line */}
      <path
        d="M16.5 33H22.8L26 26.2L30.3 39.4L34.3 29.6L37.4 33H45.5"
        stroke="#ffffff"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Gen-Z 4-point sparkle */}
      <path
        d="M50.5 10.2L51.7 13.8L55.3 15L51.7 16.2L50.5 19.8L49.3 16.2L45.7 15L49.3 13.8L50.5 10.2Z"
        fill="#d9f99d"
        className={animated ? 'brand-sparkle' : undefined}
      />
      <circle cx="14.5" cy="48.5" r="2" fill="#67e8f9" fillOpacity="0.85" />
    </svg>
  );
}
