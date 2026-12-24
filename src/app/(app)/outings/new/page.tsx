import Link from "next/link";
import { ArrowLeft, Users } from "lucide-react";
import { SetupBanner } from "@/components/layout/setup-banner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { getUserGroups } from "@/features/groups/queries";
import { OutingForm } from "@/features/outings/components/outing-form";
import { isSupabaseConfigured } from "@/lib/env";

export const metadata = {
  title: "New outing",
};

export default async function NewOutingPage({
  searchParams,
}: {
  searchParams: Promise<{ groupId?: string }>;
}) {
  const params = await searchParams;
  const configured = isSupabaseConfigured();
  const groups = configured ? await getUserGroups(50) : [];

  return (
    <div className="mx-auto max-w-xl space-y-5">
      <Link
        href="/outings"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-muted hover:text-ink"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        Back to outings
      </Link>

      {!configured ? <SetupBanner /> : null}

      {configured && groups.length === 0 ? (
        <EmptyState
          icon={Users}
          title="Create a group first"
          description="Every outing belongs to a group so your crew can join, coordinate, and share plans."
          action={
            <Button asChild size="sm">
              <Link href="/groups/new">Create a group</Link>
            </Button>
          }
        />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle className="text-xl">Plan an outing</CardTitle>
            <CardDescription>
              Keep it simple now — maps, polls, checklists, and expense splitting will plug right in
              as future modules.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <OutingForm
              mode="create"
              groups={groups.map((g) => ({ id: g.id, name: g.name }))}
              defaultGroupId={params.groupId}
              cancelHref="/outings"
            />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
