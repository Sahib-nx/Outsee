import { cn, getInitials } from "@/lib/utils";

interface AvatarProps {
  src?: string | null;
  name: string;
  size?: "sm" | "md" | "lg";
  eager?: boolean;
  className?: string;
}

const SIZE_CLASSES = {
  sm: "h-8 w-8 text-xs",
  md: "h-10 w-10 text-sm",
  lg: "h-16 w-16 text-lg",
};

const SIZE_PX = {
  sm: 32,
  md: 40,
  lg: 64,
};

export function Avatar({ src, name, size = "md", eager = false, className }: AvatarProps) {
  // Allow HTTPS/HTTP remote avatars and local blob: object URLs for immediate upload previews.
  const safeSrc = src && (/^https?:\/\//i.test(src) || /^blob:/i.test(src)) ? src : null;
  const px = SIZE_PX[size];

  return (
    <span
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-accent-soft font-semibold text-accent select-none",
        SIZE_CLASSES[size],
        className,
      )}
      aria-label={name}
    >
      {safeSrc ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={safeSrc}
          alt={name}
          width={px}
          height={px}
          loading={eager ? "eager" : "lazy"}
          decoding="async"
          referrerPolicy="no-referrer"
          className="h-full w-full object-cover"
        />
      ) : (
        <span aria-hidden="true">{getInitials(name)}</span>
      )}
    </span>
  );
}
