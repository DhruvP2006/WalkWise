interface WalkWiseLogoProps {
  size?: number;
  nightMode?: boolean;
}

/**
 * Original WalkWise mark: three rhythmic crosswalk bars forming an abstract "W"
 * with a centered safety-beacon dot — legible from 16px favicon to 512px icon.
 */
export function WalkWiseLogo({ size = 28, nightMode = false }: WalkWiseLogoProps) {
  const bg = nightMode ? '#f4f5f6' : '#141517';
  const stroke = nightMode ? '#0f1114' : '#f7f6f2';
  const beacon = nightMode ? '#146c43' : '#34d399';

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <rect width="64" height="64" rx="16" fill={bg} />
      {/* Asymmetric Swiss crosswalk W path */}
      <path
        d="M15 22L22.5 45L32 29L41.5 45L49 22"
        stroke={stroke}
        strokeWidth="6.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Crossing beacon dot */}
      <circle cx="32" cy="15.5" r="4.8" fill={beacon} />
    </svg>
  );
}
