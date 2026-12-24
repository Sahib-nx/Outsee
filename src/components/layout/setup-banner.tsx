import { AlertTriangle } from "lucide-react";

export function SetupBanner() {
  return (
    <div
      role="status"
      className="mb-5 flex items-start gap-3 rounded-xl border border-warm/30 bg-warm-soft px-4 py-3 text-sm text-ink"
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warm" aria-hidden="true" />
      <div className="space-y-1">
        <p className="font-semibold">Supabase environment variables are not configured</p>
        <p className="text-ink-muted">
          Copy <code className="rounded bg-surface px-1 py-0.5 text-xs">.env.example</code> to{" "}
          <code className="rounded bg-surface px-1 py-0.5 text-xs">.env.local</code>, add your{" "}
          <code className="rounded bg-surface px-1 py-0.5 text-xs">NEXT_PUBLIC_SUPABASE_URL</code>{" "}
          and{" "}
          <code className="rounded bg-surface px-1 py-0.5 text-xs">
            NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
          </code>
          , and apply the migrations in{" "}
          <code className="rounded bg-surface px-1 py-0.5 text-xs">supabase/migrations/</code>.
        </p>
      </div>
    </div>
  );
}
