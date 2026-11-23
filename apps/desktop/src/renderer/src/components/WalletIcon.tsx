const BRAND_COLORS: Record<string, string> = {
  vodafone: "#0E3A80",
  etisalat: "#C42426",
  orange: "#F07C1A",
  we: "#0B52B5",
  instapay: "#00468D",
  fawry: "#0B5ABD",
  other: "#64748B",
};

/** Circular badge: a colored dot with the brand's initial or abbreviation (no logos). */
export function WalletIcon({
  brand,
  size = 28,
  className = "",
}: {
  brand: string | null | undefined;
  size?: number;
  className?: string;
}) {
  const code = BRAND_COLORS[brand ?? "other"] ?? BRAND_COLORS.other;
  const letter = (brand ?? "other").slice(0, 1).toUpperCase();
  return (
    <span
      aria-hidden="true"
      className={`grid shrink-0 place-items-center rounded-full font-bold leading-none text-white shadow-sm ${className}`}
      style={{
        backgroundColor: code,
        width: size,
        height: size,
        fontSize: Math.round(size / 3.2),
      }}
    >
      {letter}
    </span>
  );
}
