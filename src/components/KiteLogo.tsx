// Original app mark (a rising trend line on an orange tile). Kept inline so it
// never depends on a third-party asset URL.
interface KiteLogoProps {
  className?: string;
  variant?: 'mark' | 'app';
}

function Mark({ className }: { className?: string }) {
 return (
    <svg viewBox="0 0 90 60" role="img" aria-label="Trading Terminal" className={className}>
      <title>Trade</title>
      <polygon fill="#f6461a" points="30 0 0 30 30 60 60 30 90 0 30 0" />
      <polygon fill="#db342c" points="30 60 60 30 90 60 30 60" />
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
