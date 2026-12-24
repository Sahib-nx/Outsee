"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { toast } from "@/components/ui/toast";
import { useOutingWorkspace } from "@/features/outings/components/outing-workspace-context";
import {
  createTaskAction,
  deleteTaskAction,
  updateTaskStatusAction,
} from "@/features/planning/actions";
import type { PlanningMemberOption, TaskView } from "@/features/planning/queries";
import { formatDate } from "@/lib/utils";
import type { TaskStatus } from "@/types/database";

export function TasksPanel({
  outingId,
  tasks,
  members,
  currentUserId,
  isAdmin,
}: {
  outingId: string;
  tasks: TaskView[];
  members: PlanningMemberOption[];
  currentUserId: string;
  isAdmin: boolean;
}) {
  const router = useRouter();
  const workspace = useOutingWorkspace();
  const refresh = React.useCallback(() => {
    if (workspace) {
      void workspace.refreshSection("tasks", { alsoInvalidate: ["overview"] });
    } else {
      router.refresh();
    }
  }, [workspace, router]);
  const [state, action, isPending] = React.useActionState(createTaskAction, null);
  React.useEffect(() => {
    if (state?.ok) refresh();
  }, [state, refresh]);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [optimisticStatus, setOptimisticStatus] = React.useState<Record<string, TaskStatus>>({});
  const [error, setError] = React.useState<string | null>(null);

  const handleStatus = async (taskId: string, next: TaskStatus) => {
    setError(null);
    setOptimisticStatus((prev) => ({ ...prev, [taskId]: next }));
    setBusyId(taskId);
    const res = await updateTaskStatusAction(taskId, outingId, next);
    setBusyId(null);
    if (!res.ok) {
      setOptimisticStatus((prev) => {
        const copy = { ...prev };
        delete copy[taskId];
        return copy;
      });
      setError(res.error);
      toast.error(res.error);
    } else {
      toast.success(`Task marked as ${next.replace("_", " ")}.`);
      refresh();
    }
  };

  const handleDelete = async (taskId: string) => {
    setError(null);
    setBusyId(taskId);
    const res = await deleteTaskAction(taskId, outingId);
    setBusyId(null);
    if (!res.ok) {
      setError(res.error);
      toast.error(res.error);
    } else {
      toast.success("Task deleted.");
      refresh();
    }
  };

  return (
    <div className="space-y-5">
      {error ? (
        <div
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive-soft px-3 py-2 text-xs text-destructive"
        >
          {error}
        </div>
      ) : null}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Assign a task</CardTitle>
          <CardDescription className="text-xs">
            Delegate bookings, permits, car pickup, or route checks to one or multiple members.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form action={action} className="space-y-3">
            <input type="hidden" name="outingId" value={outingId} />
            {state && !state.ok ? <p className="text-xs text-destructive">{state.error}</p> : null}
            <div className="grid gap-3 sm:grid-cols-[1fr_130px_150px]">
              <div className="space-y-1">
                <Label htmlFor="task-title" className="text-xs">
                  Task
                </Label>
                <Input
                  id="task-title"
                  name="title"
                  placeholder="Book forest entry permits"
                  required
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="task-priority" className="text-xs">
                  Priority
                </Label>
                <Select id="task-priority" name="priority" defaultValue="medium">
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="task-due" className="text-xs">
                  Due date
                </Label>
                <Input id="task-due" name="dueDate" type="date" />
              </div>
            </div>

            {members.length > 0 ? (
              <div className="space-y-1.5">
                <span className="text-xs font-medium text-ink">Assign to</span>
                <div className="flex flex-wrap gap-2">
                  {members.map((m) => (
                    <label
                      key={m.userId}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border bg-surface-muted/60 px-2.5 py-1 text-xs"
                    >
                      <input
                        type="checkbox"
                        name="assigneeIds"
                        value={m.userId}
                        className="h-3.5 w-3.5 accent-accent"
                      />
                      {m.displayName}
                    </label>
                  ))}
                </div>
              </div>
            ) : null}

            <Button type="submit" size="sm" disabled={isPending}>
              {isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Plus className="h-3.5 w-3.5" />
              )}
              Create task
            </Button>
          </form>
        </CardContent>
      </Card>

      {tasks.length === 0 ? (
        <Card className="p-6 text-center text-sm text-ink-muted">No tasks assigned yet.</Card>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
          {tasks.map((task) => {
            const currentStatus = optimisticStatus[task.id] ?? task.status;
            const isAssigned = task.assignees.some((a) => a.userId === currentUserId);
            const canUpdate = isAdmin || task.createdBy === currentUserId || isAssigned;
            const canDelete = isAdmin || task.createdBy === currentUserId;

            return (
              <li
                key={task.id}
                className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`text-sm font-medium ${
                        currentStatus === "completed" ? "text-ink-muted line-through" : "text-ink"
                      }`}
                    >
                      {task.title}
                    </span>
                    <Badge
                      variant={
                        task.priority === "high"
                          ? "destructive"
                          : task.priority === "medium"
                            ? "warm"
                            : "outline"
                      }
                      className="capitalize"
                    >
                      {task.priority}
                    </Badge>
                    {task.dueDate ? (
                      <span className="text-[11px] text-ink-muted">
                        Due {formatDate(task.dueDate)}
                      </span>
                    ) : null}
                  </div>
                  <p className="text-xs text-ink-muted">
                    {task.assignees.length > 0
                      ? `Assigned: ${task.assignees.map((a) => a.displayName).join(", ")}`
                      : "Unassigned"}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <div className="w-32">
                    <Select
                      aria-label={`Status for ${task.title}`}
                      value={currentStatus}
                      disabled={!canUpdate || busyId === task.id}
                      onChange={(e) => handleStatus(task.id, e.target.value as TaskStatus)}
                      className="h-8 text-xs"
                    >
                      <option value="pending">Pending</option>
                      <option value="in_progress">In progress</option>
                      <option value="completed">Completed</option>
                    </Select>
                  </div>
                  {canDelete ? (
                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-8 w-8 text-ink-subtle hover:text-destructive"
                      aria-label={`Delete ${task.title}`}
                      disabled={busyId === task.id}
                      onClick={() => handleDelete(task.id)}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
