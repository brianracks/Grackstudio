export function SourceLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 1200 240" className={className} aria-hidden="true">
      <text
        x="0"
        y="160"
        fontFamily="Source Sans 3, sans-serif"
        fontWeight="800"
        fontSize="140"
        fill="#0c1014"
        letterSpacing="-2"
      >
        SOURCE
      </text>
      <text
        x="620"
        y="160"
        fontFamily="Source Sans 3, sans-serif"
        fontWeight="800"
        fontSize="180"
        fill="#2563eb"
      >
        4
      </text>
      <text
        x="350"
        y="210"
        fontFamily="Source Sans 3, sans-serif"
        fontWeight="700"
        fontSize="42"
        fill="#0c1014"
        letterSpacing="12"
      >
        INDUSTRIES
      </text>
      <line x1="0" y1="175" x2="1150" y2="175" stroke="#0c1014" strokeWidth="8" />
    </svg>
  );
}
