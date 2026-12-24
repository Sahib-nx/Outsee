"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { CheckSquare, Loader2, Plus, Sparkles, Square, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import { useOutingWorkspace } from "@/features/outings/components/outing-workspace-context";
import {
  addChecklistItemAction,
  createChecklistAction,
  deleteChecklistItemAction,
  toggleChecklistItemAction,
} from "@/features/planning/actions";
import type { ChecklistView } from "@/features/planning/queries";
import { CHECKLIST_CATEGORIES, CHECKLIST_TEMPLATES } from "@/features/planning/templates";
import type { OutingActivityType } from "@/types/database";

export function ChecklistsPanel({
  outingId,
  activityType,
  checklists,
}: {
  outingId: string;
  activityType: OutingActivityType;
  checklists: ChecklistView[];
}) {
  const router = useRouter();
  const workspace = useOutingWorkspace();
  const refresh = React.useCallback(() => {
    if (workspace) {
      void workspace.refreshSection("checklists", { alsoInvalidate: ["overview", "weather"] });
    } else {
      router.refresh();
    }
  }, [workspace, router]);
  const [createState, createAction, isCreating] = React.useActionState(createChecklistAction, null);
  const [itemState, addItemAction, isAddingItem] = React.useActionState(
    addChecklistItemAction,
    null,
  );
  React.useEffect(() => {
    if (createState?.ok) refresh();
  }, [createState, refresh]);
  React.useEffect(() => {
    if (itemState?.ok) refresh();
  }, [itemState, refresh]);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [optimisticDone, setOptimisticDone] = React.useState<Record<string, boolean>>({});
  const [inlineError, setInlineError] = React.useState<string | null>(null);
  const suggested = CHECKLIST_TEMPLATES[activityType];

  const handleToggle = async (itemId: string, next: boolean) => {
    setInlineError(null);
    setOptimisticDone((prev) => ({ ...prev, [itemId]: next }));
    setBusyId(itemId);
    const res = await toggleChecklistItemAction(itemId, outingId, next);
    setBusyId(null);
    if (!res.ok) {
      // Roll back optimistic state on server failure
      setOptimisticDone((prev) => {
        const copy = { ...prev };
        delete copy[itemId];
        return copy;
      });
      setInlineError(res.error);
      toast.error(res.error);
      return;
    }
    refresh();
  };

  const handleDelete = async (itemId: string) => {
    setInlineError(null);
    setBusyId(itemId);
    const res = await deleteChecklistItemAction(itemId, outingId);
    setBusyId(null);
    if (!res.ok) {
      setInlineError(res.error);
      toast.error(res.error);
    } else {
      toast.success("Checklist item deleted.");
      refresh();
    }
  };

  return (
    <div className="space-y-5">
      {inlineError ? (
        <div
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive-soft px-3 py-2 text-xs text-destructive"
        >
          {inlineError}
        </div>
      ) : null}

      {/* Create checklist or apply template */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-sm">
            <Sparkles className="h-4 w-4 text-accent" aria-hidden="true" />
            Add checklist
          </CardTitle>
          <CardDescription className="text-xs">
            Start blank or pre-fill from the {suggested.title} template.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form action={createAction} className="space-y-3">
            <input type="hidden" name="outingId" value={outingId} />
            {createState && !createState.ok ? (
              <p className="text-xs text-destructive">{createState.error}</p>
            ) : null}
            <div className="grid gap-3 sm:grid-cols-[1fr_190px]">
              <div className="space-y-1">
                <Label htmlFor="checklist-title" className="text-xs">
                  Title
                </Label>
                <Input
                  id="checklist-title"
                  name="title"
                  defaultValue={checklists.length === 0 ? suggested.title : ""}
                  placeholder="Pack list"
                  required
                  minLength={2}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="checklist-template" className="text-xs">
                  Template
                </Label>
                <Select id="checklist-template" name="useTemplate" defaultValue={activityType}>
                  <option value="none">Blank checklist</option>
                  <option value="trekking">Trekking</option>
                  <option value="camping">Camping</option>
                  <option value="picnic">Picnic</option>
                  <option value="road_trip">Road trip</option>
                  <option value="cycling">Cycling</option>
                  <option value="other">General</option>
                </Select>
              </div>
            </div>
            <Button type="submit" size="sm" disabled={isCreating}>
              {isCreating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Plus className="h-3.5 w-3.5" />
              )}
              Create checklist
            </Button>
          </form>
        </CardContent>
      </Card>

      {checklists.length === 0 ? (
        <Card className="p-6 text-center text-sm text-ink-muted">
          No checklists yet. Create one above to start tracking preparation together.
        </Card>
      ) : (
        checklists.map((list) => {
          const total = list.items.length;
          const done = list.items.filter((i) => optimisticDone[i.id] ?? i.isCompleted).length;
          const pct = total > 0 ? Math.round((done / total) * 100) : 0;

          return (
            <Card key={list.id}>
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="text-base">{list.title}</CardTitle>
                  <Badge variant={pct === 100 && total > 0 ? "accent" : "default"}>
                    {done}/{total} done ({pct}%)
                  </Badge>
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
                  <div
                    className="h-full rounded-full bg-accent transition-[width] duration-200"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </CardHeader>

              <CardContent className="space-y-4">
                {list.items.length === 0 ? (
                  <p className="text-xs text-ink-muted">No items yet. Add the first one below.</p>
                ) : (
                  <ul className="divide-y divide-border">
                    {list.items.map((item) => {
                      const checked = optimisticDone[item.id] ?? item.isCompleted;
                      return (
                        <li
                          key={item.id}
                          className="flex items-center justify-between gap-3 py-2.5"
                        >
                          <button
                            type="button"
                            disabled={busyId === item.id}
                            aria-pressed={checked}
                            onClick={() => handleToggle(item.id, !checked)}
                            className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
                          >
                            {checked ? (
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
                            <span className="min-w-0">
                              <span
                                className={`block text-sm ${
                                  checked ? "text-ink-muted line-through" : "text-ink"
                                }`}
                              >
                                {item.label}
                              </span>
                              <span className="flex flex-wrap items-center gap-1.5 text-[11px] text-ink-muted">
                                <span className="capitalize">{item.category}</span>
                                {checked && item.completedByName ? (
                                  <span>· done by {item.completedByName}</span>
                                ) : null}
                              </span>
                            </span>
                          </button>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-8 w-8 text-ink-subtle hover:text-destructive"
                            aria-label={`Delete ${item.label}`}
                            disabled={busyId === item.id}
                            onClick={() => handleDelete(item.id)}
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </Button>
                        </li>
                      );
                    })}
                  </ul>
                )}

                <form
                  action={addItemAction}
                  className="grid gap-2 border-t border-border pt-3 sm:grid-cols-[1fr_130px_auto]"
                >
                  <input type="hidden" name="checklistId" value={list.id} />
                  <input type="hidden" name="outingId" value={outingId} />
                  <Input name="label" placeholder="Add checklist item…" required />
                  <Select name="category" defaultValue="essentials">
                    {CHECKLIST_CATEGORIES.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </Select>
                  <Button type="submit" size="md" variant="outline" disabled={isAddingItem}>
                    Add
                  </Button>
                </form>
                {itemState && !itemState.ok ? (
                  <p className="text-xs text-destructive">{itemState.error}</p>
                ) : null}
              </CardContent>
            </Card>
          );
        })
      )}
    </div>
  );
}
