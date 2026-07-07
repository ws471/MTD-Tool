/** Ported from mtd-tool-logo-v3.svg (companion file, canonical mark). */
export function Logo({ size = 34 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" fill="none" aria-label="MTD Tool logo">
      <path d="M20 20 L20 6 A14 14 0 0 1 34 20 Z" fill="#EB5A28" />
      <circle cx="20" cy="20" r="14" stroke="#211F1B" strokeWidth="1.8" />
      <path
        d="M20 20 L20 6 M20 20 L34 20 M20 20 L20 34 M20 20 L6 20"
        stroke="#211F1B"
        strokeWidth="1.8"
      />
    </svg>
  );
}
