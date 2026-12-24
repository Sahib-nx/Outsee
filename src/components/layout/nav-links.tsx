"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell, Compass, Home, Sparkles, User, Users } from "lucide-react";
import { LinkPendingDot } from "@/components/layout/navigation-progress";
import { cn } from "@/lib/utils";

const NAV_ITEMS = [
  { href: "/dashboard", label: "Home", icon: Home },
  { href: "/groups", label: "Groups", icon: Users },
  { href: "/outings", label: "Outings", icon: Compass },
  { href: "/assistant", label: "AI", icon: Sparkles },
  { href: "/notifications", label: "Alerts", icon: Bell },
  { href: "/profile", label: "Profile", icon: User },
] as const;

const MOBILE_NAV_ITEMS = NAV_ITEMS.filter((item) => item.href !== "/profile");

function isRouteActive(pathname: string, href: string): boolean {
  if (href === "/dashboard") {
    return pathname === "/dashboard";
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

function usePendingNavHref(pathname: string) {
  const [pending, setPending] = React.useState<{ from: string; href: string } | null>(null);
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  // Derived: clears immediately once pathname transitions away from `from`.
  const pendingHref = pending && pending.from === pathname ? pending.href : null;

  React.useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const markPending = (href: string) => {
    if (pathname === href) return;
    setPending({ from: pathname, href });
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setPending(null), 10_000);
  };

  return { pendingHref, markPending };
}

export function SidebarNavLinks() {
  const pathname = usePathname();
  const { pendingHref, markPending } = usePendingNavHref(pathname);

  return (
    <nav aria-label="Main navigation" className="flex flex-col gap-1">
      {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
        const active = isRouteActive(pathname, href);
        const isPending = pendingHref === href;
        return (
          <Link
            key={href}
            href={href}
            prefetch
            onClick={() => markPending(href)}
            aria-current={active ? "page" : undefined}
            aria-busy={isPending ? true : undefined}
            data-pending={isPending ? "true" : undefined}
            className={cn(
              "flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors duration-100 active:scale-[0.98]",
              active || isPending
                ? "bg-accent-soft text-accent"
                : "text-ink-muted hover:bg-surface-muted hover:text-ink",
              isPending && "opacity-85",
            )}
          >
            <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
            <span>{label}</span>
            <LinkPendingDot />
          </Link>
        );
      })}
    </nav>
  );
}

export function MobileBottomNav() {
  const pathname = usePathname();
  const { pendingHref, markPending } = usePendingNavHref(pathname);

  return (
    <nav
      aria-label="Mobile navigation"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface/95 pb-safe backdrop-blur-sm md:hidden"
    >
      <div className="mx-auto grid max-w-lg grid-cols-5 px-1 pt-1.5 pb-1">
        {MOBILE_NAV_ITEMS.map(({ href, label, icon: Icon }) => {
          const active = isRouteActive(pathname, href);
          const isPending = pendingHref === href;
          return (
            <Link
              key={href}
              href={href}
              prefetch
              onClick={() => markPending(href)}
              aria-current={active ? "page" : undefined}
              aria-busy={isPending ? true : undefined}
              data-pending={isPending ? "true" : undefined}
              className={cn(
                "flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-lg text-[11px] font-medium transition-colors duration-100 active:scale-[0.96]",
                active || isPending ? "text-accent" : "text-ink-muted",
              )}
            >
              <span
                className={cn(
                  "flex h-7 w-12 items-center justify-center rounded-full transition-colors duration-100",
                  active || isPending ? "bg-accent-soft" : "bg-transparent",
                  isPending && "animate-pulse",
                )}
              >
                <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
              </span>
              <span>{label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
