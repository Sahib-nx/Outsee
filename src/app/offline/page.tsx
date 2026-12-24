import Link from "next/link";
import { WifiOff } from "lucide-react";
import { Button } from "@/components/ui/button";

export const metadata = {
  title: "Offline",
};

export default function OfflinePage() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-bg px-4">
      <div className="w-full max-w-md space-y-4 rounded-xl border border-border bg-surface p-6 text-center shadow-card">
        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-warm-soft text-warm">
          <WifiOff className="h-5 w-5" aria-hidden="true" />
        </div>
        <div className="space-y-1">
          <h1 className="text-lg font-semibold text-ink">You&apos;re offline</h1>
          <p className="text-sm text-ink-muted">
            Looks like signal dropped on the trail. Private group and outing data isn&apos;t cached
            in shared storage for security. Reconnect and try again.
          </p>
        </div>
        <div className="flex justify-center pt-1">
          <Button asChild>
            <Link href="/dashboard">Retry</Link>
          </Button>
        </div>
      </div>
    </main>
  );
}
