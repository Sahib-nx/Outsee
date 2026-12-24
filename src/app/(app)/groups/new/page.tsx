import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { SetupBanner } from "@/components/layout/setup-banner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CreateGroupForm } from "@/features/groups/components/create-group-form";
import { isSupabaseConfigured } from "@/lib/env";

export const metadata = {
  title: "New group",
};

export default function NewGroupPage() {
  return (
    <div className="mx-auto max-w-xl space-y-5">
      <Link
        href="/groups"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-muted hover:text-ink"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        Back to groups
      </Link>

      {!isSupabaseConfigured() ? <SetupBanner /> : null}

      <Card>
        <CardHeader>
          <CardTitle className="text-xl">Create a group</CardTitle>
          <CardDescription>
            Bring friends, family, or regulars together in one shared home for outings.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <CreateGroupForm />
        </CardContent>
      </Card>
    </div>
  );
}
