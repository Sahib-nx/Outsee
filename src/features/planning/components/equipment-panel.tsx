"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Loader2, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import { useOutingWorkspace } from "@/features/outings/components/outing-workspace-context";
import { addEquipmentItemAction, updateEquipmentStatusAction } from "@/features/planning/actions";
import type { EquipmentView, PlanningMemberOption } from "@/features/planning/queries";
import type { EquipmentStatus } from "@/types/database";

export function EquipmentPanel({
  outingId,
  items,
  members,
}: {
  outingId: string;
  items: EquipmentView[];
  members: PlanningMemberOption[];
}) {
  const router = useRouter();
  const workspace = useOutingWorkspace();
  const refresh = React.useCallback(() => {
    if (workspace) {
      void workspace.refreshSection("equipment", { alsoInvalidate: ["overview", "weather"] });
    } else {
      router.refresh();
    }
  }, [workspace, router]);
  const [state, action, isPending] = React.useActionState(addEquipmentItemAction, null);
  React.useEffect(() => {
    if (state?.ok) refresh();
  }, [state, refresh]);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const missingEssentials = items.filter(
    (i) => i.isEssential && !i.assignedTo && i.status === "needed",
  );

  const handleUpdate = async (
    id: string,
    updates: { status?: EquipmentStatus; assignedTo?: string | null },
  ) => {
    setBusyId(id);
    const res = await updateEquipmentStatusAction(id, outingId, updates);
    setBusyId(null);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    toast.success("Equipment updated.");
    refresh();
  };

  return (
    <div className="space-y-5">
      {missingEssentials.length > 0 ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-warm/30 bg-warm-soft px-4 py-3 text-sm"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warm" aria-hidden="true" />
          <p className="text-ink">
            <span className="font-semibold">
              {missingEssentials.length} unassigned essential(s):
            </span>{" "}
            {missingEssentials.map((i) => i.name).join(", ")}
          </p>
        </div>
      ) : null}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Add equipment</CardTitle>
          <CardDescription className="text-xs">
            Track shared gear or personal items, quantities, and who&apos;s bringing what.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form action={action} className="space-y-3">
            <input type="hidden" name="outingId" value={outingId} />
            {state && !state.ok ? <p className="text-xs text-destructive">{state.error}</p> : null}
            <div className="grid gap-3 sm:grid-cols-[1fr_90px_130px]">
              <div className="space-y-1">
                <Label htmlFor="eq-name" className="text-xs">
                  Item
                </Label>
                <Input id="eq-name" name="name" placeholder="3-person tent" required />
              </div>
              <div className="space-y-1">
                <Label htmlFor="eq-qty" className="text-xs">
                  Qty
                </Label>
                <Input
                  id="eq-qty"
                  name="quantity"
                  type="number"
                  min={1}
                  max={999}
                  defaultValue={1}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="eq-scope" className="text-xs">
                  Scope
                </Label>
                <Select id="eq-scope" name="scope" defaultValue="shared">
                  <option value="shared">Shared</option>
                  <option value="personal">Personal</option>
                </Select>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
              <div className="space-y-1">
                <Label htmlFor="eq-assignee" className="text-xs">
                  Brought by (optional)
                </Label>
                <Select id="eq-assignee" name="assignedTo" defaultValue="">
                  <option value="">Unassigned</option>
                  {members.map((m) => (
                    <option key={m.userId} value={m.userId}>
                      {m.displayName}
                    </option>
                  ))}
                </Select>
              </div>
              <label className="flex h-10 cursor-pointer items-center gap-2 text-xs font-medium text-ink">
                <input type="checkbox" name="isEssential" className="h-4 w-4 accent-accent" />
                Mark as essential
              </label>
              <Button type="submit" size="sm" disabled={isPending}>
                {isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Plus className="h-3.5 w-3.5" />
                )}
                Add gear
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {items.length === 0 ? (
        <Card className="p-6 text-center text-sm text-ink-muted">
          No equipment added yet. List shared tents, stoves, cables, or personal gear.
        </Card>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
          {items.map((item) => (
            <li
              key={item.id}
              className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-sm font-medium text-ink">
                    {item.name} × {item.quantity}
                    {item.unit ? ` ${item.unit}` : ""}
                  </span>
                  <Badge variant="outline" className="capitalize">
                    {item.scope}
                  </Badge>
                  {item.isEssential ? <Badge variant="warm">Essential</Badge> : null}
                </div>
                <p className="text-xs text-ink-muted">
                  {item.assigneeName ? `Bringing: ${item.assigneeName}` : "Needs volunteer"}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="w-36">
                  <Select
                    aria-label={`Assignee for ${item.name}`}
                    value={item.assignedTo ?? ""}
                    disabled={busyId === item.id}
                    onChange={(e) =>
                      handleUpdate(item.id, {
                        assignedTo: e.target.value || null,
                        status: e.target.value ? "assigned" : "needed",
                      })
                    }
                    className="h-8 text-xs"
                  >
                    <option value="">Unassigned</option>
                    {members.map((m) => (
                      <option key={m.userId} value={m.userId}>
                        {m.displayName}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="w-28">
                  <Select
                    aria-label={`Status for ${item.name}`}
                    value={item.status}
                    disabled={busyId === item.id}
                    onChange={(e) =>
                      handleUpdate(item.id, { status: e.target.value as EquipmentStatus })
                    }
                    className="h-8 text-xs"
                  >
                    <option value="needed">Needed</option>
                    <option value="assigned">Assigned</option>
                    <option value="packed">Packed</option>
                  </Select>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
