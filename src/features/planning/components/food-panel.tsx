"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { CheckSquare, Loader2, Plus, Square } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import { useOutingWorkspace } from "@/features/outings/components/outing-workspace-context";
import { addFoodItemAction, toggleFoodPurchasedAction } from "@/features/planning/actions";
import type { FoodItemView, PlanningMemberOption } from "@/features/planning/queries";

export function FoodPanel({
  outingId,
  items,
  members,
}: {
  outingId: string;
  items: FoodItemView[];
  members: PlanningMemberOption[];
}) {
  const router = useRouter();
  const workspace = useOutingWorkspace();
  const refresh = React.useCallback(() => {
    if (workspace) {
      void workspace.refreshSection("food", { alsoInvalidate: ["overview"] });
    } else {
      router.refresh();
    }
  }, [workspace, router]);
  const [state, action, isPending] = React.useActionState(addFoodItemAction, null);
  React.useEffect(() => {
    if (state?.ok) refresh();
  }, [state, refresh]);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [optimisticPurchased, setOptimisticPurchased] = React.useState<Record<string, boolean>>({});

  const handleToggle = async (id: string, next: boolean) => {
    setOptimisticPurchased((prev) => ({ ...prev, [id]: next }));
    setBusyId(id);
    const res = await toggleFoodPurchasedAction(id, outingId, next);
    setBusyId(null);
    if (!res.ok) {
      setOptimisticPurchased((prev) => {
        const copy = { ...prev };
        delete copy[id];
        return copy;
      });
      toast.error(res.error);
      return;
    }
    toast.success(next ? "Marked as purchased." : "Marked as needed.");
    refresh();
  };

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Add food or supply item</CardTitle>
          <CardDescription className="text-xs">
            Coordinate meals, snacks, quantities, and dietary notes without duplicate shopping.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form action={action} className="space-y-3">
            <input type="hidden" name="outingId" value={outingId} />
            {state && !state.ok ? <p className="text-xs text-destructive">{state.error}</p> : null}
            <div className="grid gap-3 sm:grid-cols-[1fr_130px_130px]">
              <div className="space-y-1">
                <Label htmlFor="food-name" className="text-xs">
                  Item
                </Label>
                <Input id="food-name" name="name" placeholder="ORS packets / sandwiches" required />
              </div>
              <div className="space-y-1">
                <Label htmlFor="food-cat" className="text-xs">
                  Category
                </Label>
                <Select id="food-cat" name="category" defaultValue="snacks">
                  <option value="breakfast">Breakfast</option>
                  <option value="lunch">Lunch</option>
                  <option value="dinner">Dinner</option>
                  <option value="snacks">Snacks</option>
                  <option value="drinks">Drinks</option>
                  <option value="supplies">Supplies</option>
                  <option value="other">Other</option>
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="food-qty" className="text-xs">
                  Quantity
                </Label>
                <Input id="food-qty" name="quantityLabel" placeholder="4 packs" />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
              <div className="space-y-1">
                <Label htmlFor="food-diet" className="text-xs">
                  Dietary note (optional)
                </Label>
                <Input id="food-diet" name="dietaryNotes" placeholder="Veg / nut-free / no dairy" />
              </div>
              <div className="space-y-1">
                <Label htmlFor="food-assignee" className="text-xs">
                  Assigned to
                </Label>
                <Select id="food-assignee" name="assignedTo" defaultValue="">
                  <option value="">Unassigned</option>
                  {members.map((m) => (
                    <option key={m.userId} value={m.userId}>
                      {m.displayName}
                    </option>
                  ))}
                </Select>
              </div>
              <Button type="submit" size="sm" disabled={isPending}>
                {isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Plus className="h-3.5 w-3.5" />
                )}
                Add item
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {items.length === 0 ? (
        <Card className="p-6 text-center text-sm text-ink-muted">
          No food or supplies listed yet.
        </Card>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
          {items.map((item) => {
            const isPurchased = optimisticPurchased[item.id] ?? item.isPurchased;
            return (
              <li key={item.id} className="flex items-start justify-between gap-3 px-4 py-3">
                <button
                  type="button"
                  disabled={busyId === item.id}
                  onClick={() => handleToggle(item.id, !isPurchased)}
                  className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
                >
                  {isPurchased ? (
                    <CheckSquare
                      className="mt-0.5 h-4 w-4 shrink-0 text-accent"
                      aria-hidden="true"
                    />
                  ) : (
                    <Square
                      className="mt-0.5 h-4 w-4 shrink-0 text-ink-subtle"
                      aria-hidden="true"
                    />
                  )}
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`text-sm font-medium ${
                          isPurchased ? "text-ink-muted line-through" : "text-ink"
                        }`}
                      >
                        {item.name}
                      </span>
                      {item.quantityLabel ? (
                        <Badge variant="outline">{item.quantityLabel}</Badge>
                      ) : null}
                      <Badge variant="default" className="capitalize">
                        {item.category}
                      </Badge>
                    </div>
                    <p className="text-xs text-ink-muted">
                      {item.assigneeName ? `Owner: ${item.assigneeName}` : "Unassigned"}
                      {item.dietaryNotes ? ` · ${item.dietaryNotes}` : ""}
                      {isPurchased && item.purchasedByName
                        ? ` · packed by ${item.purchasedByName}`
                        : ""}
                    </p>
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
