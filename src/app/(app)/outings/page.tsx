import Link from "next/link";
import { CalendarPlus, Compass } from "lucide-react";
import { SetupBanner } from "@/components/layout/setup-banner";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { OutingCard } from "@/features/outings/components/outing-card";
import { getMyOutings } from "@/features/outings/queries";
import { isSupabaseConfigured } from "@/lib/env";

export const metadata = {
  title: "Outings",
};

export default async function OutingsPage() {
  const configured = isSupabaseConfigured();
  const outings = configured ? await getMyOutings({ includeArchived: true, limit: 50 }) : [];

  const active = outings.filter((o) => o.status === "planned" || o.status === "confirmed");
  const past = outings.filter(
    (o) => o.status === "completed" || o.status === "cancelled" || o.status === "archived",
  );

  return (
    <div className="space-y-6">
      {!configured ? <SetupBanner /> : null}

      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-ink">Outings</h1>
          <p className="text-sm text-ink-muted">
            Every trek, picnic, campout, and trip across your groups.
          </p>
        </div>

        <Button asChild size="sm">
          <Link href="/outings/new" prefetch>
            <CalendarPlus className="h-4 w-4" aria-hidden="true" />
            New outing
          </Link>
        </Button>
      </header>

      {outings.length === 0 ? (
        <EmptyState
          icon={Compass}
          title="No outings planned yet"
          description="Pick one of your groups and create your first adventure."
          action={
            <Button asChild size="sm">
              <Link href="/outings/new">Create an outing</Link>
            </Button>
          }
        />
      ) : (
        <div className="space-y-8">
          <section aria-labelledby="active-outings-heading" className="space-y-3">
            <h2 id="active-outings-heading" className="text-sm font-semibold text-ink">
              Active &amp; upcoming ({active.length})
            </h2>
            {active.length === 0 ? (
              <p className="text-sm text-ink-muted">No active outings right now.</p>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {active.map((outing) => (
                  <OutingCard key={outing.id} outing={outing} />
                ))}
              </div>
            )}
          </section>

          {past.length > 0 ? (
            <section aria-labelledby="past-outings-heading" className="space-y-3">
              <h2 id="past-outings-heading" className="text-sm font-semibold text-ink-muted">
                Past, cancelled &amp; archived ({past.length})
              </h2>
              <div className="grid gap-3 sm:grid-cols-2">
                {past.map((outing) => (
                  <OutingCard key={outing.id} outing={outing} />
                ))}
              </div>
            </section>
          ) : null}
        </div>
      )}
    </div>
  );
}
