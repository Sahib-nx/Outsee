import Link from "next/link";
import { ArrowLeft, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

export function DeletedRecordState({
  entityType,
  title,
  backHref,
  backLabel,
}: {
  entityType: "group" | "outing";
  title?: string | null;
  backHref: string;
  backLabel: string;
}) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center py-14 text-center">
      <Card className="w-full space-y-4 p-8">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-surface-muted text-ink-muted">
          <Trash2 className="h-5 w-5" aria-hidden="true" />
        </div>
        <div className="space-y-1.5">
          <h1 className="text-xl font-bold text-ink">This {entityType} was deleted</h1>
          <p className="text-sm text-ink-muted">
            {title
              ? `"${title}" was permanently removed by the group owner.`
              : `This ${entityType} was permanently removed by the group owner.`}
          </p>
        </div>
        <Button asChild size="sm" variant="outline" className="mx-auto">
          <Link href={backHref}>
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            {backLabel}
          </Link>
        </Button>
      </Card>
    </div>
  );
}
