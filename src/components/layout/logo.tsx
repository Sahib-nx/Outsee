import Image from "next/image";
import { cn } from "@/lib/utils";

interface LogoProps {
  className?: string;
}

/**
 * Displays the supplied Outsee brand lockup exactly as provided in
 * `public/icons/logo.png`. Object-cover trims only the transparent/glow padding
 * around the lockup so the mark and wordmark stay legible at navigation sizes.
 */
export function Logo({ className }: LogoProps) {
  return (
    <Image
      src="/icons/logo.png"
      alt="Outsee"
      width={1536}
      height={1024}
      sizes="(max-width: 639px) 123px, 154px"
      className={cn(
        "h-8 w-[123px] shrink-0 rounded-lg bg-black object-cover sm:h-10 sm:w-[154px]",
        className,
      )}
      style={{ objectPosition: "50% 46%" }}
    />
  );
}
