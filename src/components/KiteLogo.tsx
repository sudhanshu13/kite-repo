// Original app mark (a rising trend line on an orange tile). Kept inline so it
// never depends on a third-party asset URL.
interface KiteLogoProps {
  className?: string;
  variant?: 'mark' | 'app';
}

function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" role="img" aria-label="Trading Terminal" className={className}>
      <rect width="32" height="32" rx="7" fill="#FF5722" />
      <polyline
        points="6,22 13,15 18,19 26,10"
        fill="none"
        stroke="#FFFFFF"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function KiteLogo({ className = 'h-5 w-5', variant = 'mark' }: KiteLogoProps) {
  if (variant === 'app') {
    return (
      <div
        className={`inline-flex items-center justify-center rounded-xl bg-white dark:bg-[#202226] border border-[#E6E6E6] dark:border-[#33363D] shadow-sm p-2.5 ${className}`}
      >
        <Mark className="w-full h-full" />
      </div>
    );
  }
  return <Mark className={className} />;
}
