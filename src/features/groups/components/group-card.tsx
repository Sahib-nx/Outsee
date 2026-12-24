import Link from "next/link";
import { ChevronRight, Globe, Lock } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import type { UserGroupSummary } from "@/features/groups/queries";

const ROLE_LABELS = {
  owner: "Owner",
  admin: "Admin",
  member: "Member",
} as const;

export function GroupCard({ group }: { group: UserGroupSummary }) {
  return (
    <Link
      href={`/groups/${group.id}`}
      prefetch
      className="group block rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2"
    >
      <Card className="flex h-full flex-col justify-between p-4 transition-[border-color,box-shadow] duration-150 hover:border-border-strong hover:shadow-elevated">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="truncate text-base font-semibold text-ink group-hover:text-accent">
              {group.emoji ? (
                <span className="mr-1.5" aria-hidden="true">
                  {group.emoji}
                </span>
              ) : null}
              {group.name}
            </h3>
            {group.description ? (
              <p className="mt-1 line-clamp-2 text-sm text-ink-muted">{group.description}</p>
            ) : (
              <p className="mt-1 text-sm text-ink-subtle">No description added yet.</p>
            )}
          </div>
          <ChevronRight
            className="mt-0.5 h-4 w-4 shrink-0 text-ink-subtle transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-accent"
            aria-hidden="true"
          />
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Badge variant={group.role === "owner" ? "accent" : "default"}>
            {ROLE_LABELS[group.role]}
          </Badge>
          <Badge variant="outline">
            {group.visibility === "public" ? (
              <>
                <Globe className="h-3 w-3" aria-hidden="true" />
                Public
              </>
            ) : (
              <>
                <Lock className="h-3 w-3" aria-hidden="true" />
                Private
              </>
            )}
          </Badge>
        </div>
      </Card>
    </Link>
  );
}
