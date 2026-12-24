"use client";

import { useEffect } from "react";
import Link from "next/link";
import { AlertCircle, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // Log only digest/message in development; never expose internals to UI
    if (process.env.NODE_ENV === "development") {
      console.error("Outsee route error:", error.message, error.digest);
    }
  }, [error]);

  return (
    <div className="flex min-h-dvh items-center justify-center bg-bg px-4">
      <div className="w-full max-w-md space-y-4 rounded-xl border border-border bg-surface p-6 text-center shadow-card">
        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-destructive-soft text-destructive">
          <AlertCircle className="h-5 w-5" aria-hidden="true" />
        </div>
        <div className="space-y-1">
          <h1 className="text-lg font-semibold text-ink">Something took a wrong trail</h1>
          <p className="text-sm text-ink-muted">
            We hit an unexpected problem loading this page. Try refreshing or head back home.
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-2 pt-1">
          <Button onClick={reset}>
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            Try again
          </Button>
          <Button asChild variant="outline">
            <Link href="/">Go home</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
