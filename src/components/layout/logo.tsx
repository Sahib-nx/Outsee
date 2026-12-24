import { cn } from "@/lib/utils";

interface LogoProps {
  className?: string;
  showWordmark?: boolean;
}

export function Logo({ className, showWordmark = true }: LogoProps) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <svg
        width="30"
        height="30"
        viewBox="0 0 128 128"
        fill="none"
        aria-hidden="true"
        className="shrink-0 rounded-lg"
      >
        <rect width="128" height="128" rx="28" fill="#1f5c45" />
        <circle cx="82" cy="40" r="11" fill="#e08e52" />
        <path d="M62 91L85 55L108 91H62Z" fill="#d6e5dd" />
        <path d="M22 91L54 39L87 91H22Z" fill="#f7f6f2" />
        <path d="M47 91C47 80 54 74 60 72" stroke="#1f5c45" strokeWidth="5" strokeLinecap="round" />
      </svg>
      {showWordmark ? (
        <span className="text-[17px] font-bold tracking-tight text-ink">Outsee</span>
      ) : null}
    </span>
  );
}
