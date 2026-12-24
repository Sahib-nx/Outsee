"use client";

import * as React from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useLinkStatus } from "next/link";

const MAX_PROGRESS_MS = 12_000;

function NavigationProgressInner() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const routeKey = `${pathname}?${searchParams.toString()}`;
  const [pendingFromKey, setPendingFromKey] = React.useState<string | null>(null);
  const timeoutRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  // Derived active state: automatically clears the instant the route changes (zero cascading effect).
  const navigating = pendingFromKey !== null && pendingFromKey === routeKey;

  React.useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as Element | null)?.closest("a");
      if (!anchor) return;
      if (anchor.target && anchor.target !== "_self") return;
      if (anchor.hasAttribute("download")) return;

      const rawHref = anchor.getAttribute("href");
      if (!rawHref || rawHref.startsWith("#") || !rawHref.startsWith("/")) return;

      const targetUrl = new URL(anchor.href, window.location.href);
      if (targetUrl.origin !== window.location.origin) return;
      const currentKey = `${window.location.pathname}?${window.location.search.replace(/^\?/, "")}`;
      const targetKey = `${targetUrl.pathname}?${targetUrl.searchParams.toString()}`;
      if (targetKey === currentKey) return;

      setPendingFromKey(currentKey);
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
      // Never allow an indefinite progress indicator if navigation fails or is aborted.
      timeoutRef.current = setTimeout(() => setPendingFromKey(null), MAX_PROGRESS_MS);
    };

    document.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("click", onClick, true);
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    };
  }, []);

  if (!navigating) return null;

  return (
    <div
      role="progressbar"
      aria-label="Loading page"
      aria-busy="true"
      className="pointer-events-none fixed inset-x-0 top-0 z-50 h-0.5 overflow-hidden bg-accent/15"
    >
      <div className="h-full w-1/2 animate-[outsee-progress_1.1s_ease-in-out_infinite] rounded-full bg-accent" />
    </div>
  );
}

export function NavigationProgressBar() {
  return (
    <React.Suspense fallback={null}>
      <NavigationProgressInner />
    </React.Suspense>
  );
}

/**
 * Fixed-size inline pending dot using Next.js 16 useLinkStatus() — zero CLS.
 */
export function LinkPendingDot() {
  const { pending } = useLinkStatus();
  return (
    <span
      aria-hidden="true"
      className={`ml-auto h-1.5 w-1.5 shrink-0 rounded-full bg-accent transition-opacity duration-100 ${
        pending ? "animate-pulse opacity-100" : "opacity-0"
      }`}
    />
  );
}
