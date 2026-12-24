"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Ban, Loader2, MoreHorizontal, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import {
  deleteGroupAction,
  deleteOutingAction,
  getGroupDeletePreviewAction,
  getOutingDeletePreviewAction,
  type GroupDeletePreview,
  type OutingDeletePreview,
} from "@/features/deletion/actions";
import { formatMinorCurrency } from "@/features/expenses/calculations";
import { changeOutingStatusAction } from "@/features/outings/actions";

interface DeleteEntityMenuProps {
  entityType: "outing" | "group";
  entityId: string;
  entityName: string;
  isOwner: boolean;
}

export function DeleteEntityMenu({
  entityType,
  entityId,
  entityName,
  isOwner,
}: DeleteEntityMenuProps) {
  const router = useRouter();
  const [menuOpen, setMenuOpen] = React.useState(false);
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [loadingPreview, setLoadingPreview] = React.useState(false);
  const [previewError, setPreviewError] = React.useState<string | null>(null);
  const [outingPreview, setOutingPreview] = React.useState<OutingDeletePreview | null>(null);
  const [groupPreview, setGroupPreview] = React.useState<GroupDeletePreview | null>(null);
  const [typedName, setTypedName] = React.useState("");
  const [deleting, setDeleting] = React.useState(false);
  const [cancelling, setCancelling] = React.useState(false);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);

  // Close menu on outside click / Escape
  React.useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  // Strictly hidden from non-owners
  if (!isOwner) return null;

  // Lazy-load deletion preview ONLY when owner opens the confirmation dialog
  const openConfirmation = async () => {
    setMenuOpen(false);
    setConfirmOpen(true);
    setActionError(null);
    setPreviewError(null);
    setTypedName("");
    setOutingPreview(null);
    setGroupPreview(null);
    setLoadingPreview(true);

    try {
      if (entityType === "outing") {
        const res = await getOutingDeletePreviewAction(entityId);
        if (!res.ok) setPreviewError(res.error);
        else setOutingPreview(res.data);
      } else {
        const res = await getGroupDeletePreviewAction(entityId);
        if (!res.ok) setPreviewError(res.error);
        else setGroupPreview(res.data);
      }
    } catch {
      setPreviewError("Could not load deletion details. Please try again.");
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleCancelOutingInstead = async () => {
    if (cancelling || entityType !== "outing") return;
    setActionError(null);
    setCancelling(true);
    const res = await changeOutingStatusAction(entityId, "cancelled");
    setCancelling(false);
    if (!res.ok) {
      setActionError(res.error);
      toast.error(res.error);
      return;
    }
    toast.success("Outing marked as cancelled.");
    setConfirmOpen(false);
    router.refresh();
  };

  const handleConfirmDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (deleting) return;
    setActionError(null);
    setDeleting(true);

    const res =
      entityType === "outing"
        ? await deleteOutingAction(entityId)
        : await deleteGroupAction(entityId, typedName);

    if (!res.ok) {
      setDeleting(false);
      setActionError(res.error);
      toast.error(res.error);
      return;
    }

    toast.success(res.message ?? `${entityType === "group" ? "Group" : "Outing"} deleted.`);
    setConfirmOpen(false);
    router.push(res.data.redirectHref);
    router.refresh();
  };

  const unpaidMinor =
    entityType === "outing" ? (outingPreview?.unpaidMinor ?? 0) : (groupPreview?.unpaidMinor ?? 0);
  const currencyCode =
    entityType === "outing"
      ? (outingPreview?.currencyCode ?? "INR")
      : (groupPreview?.currencyCode ?? "INR");
  const canConfirm =
    !loadingPreview &&
    !previewError &&
    !deleting &&
    (entityType === "outing" || typedName.trim() === entityName.trim());

  return (
    <div ref={menuRef} className="relative">
      <Button
        type="button"
        size="icon"
        variant="ghost"
        aria-label={`More options for ${entityName}`}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onClick={() => setMenuOpen((v) => !v)}
        className="h-8 w-8"
      >
        <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
      </Button>

      {menuOpen ? (
        <div
          role="menu"
          className="absolute right-0 z-40 mt-1.5 min-w-[170px] rounded-lg border border-border bg-surface p-1 shadow-elevated"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => void openConfirmation()}
            className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-xs font-medium text-destructive transition-colors hover:bg-destructive-soft"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            Delete {entityType}
          </button>
        </div>
      ) : null}

      <Dialog open={confirmOpen} onOpenChange={(o) => !deleting && setConfirmOpen(o)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-destructive">
              Delete {entityType} &ldquo;{entityName}&rdquo;?
            </DialogTitle>
            <DialogDescription>
              This permanently removes{" "}
              {entityType === "group"
                ? "this group, all of its outings, splits, AI summaries, chats, and uploaded files."
                : "this outing, its expenses, splits, AI summary, chat, and uploaded files."}{" "}
              This cannot be undone.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleConfirmDelete} className="mt-4 space-y-4">
            {loadingPreview ? (
              <div className="space-y-2" role="status" aria-label="Loading deletion summary">
                <Skeleton className="h-4 w-2/3 rounded" />
                <Skeleton className="h-16 w-full rounded-lg" />
              </div>
            ) : previewError ? (
              <p
                role="alert"
                className="rounded-lg bg-destructive-soft px-3 py-2 text-xs text-destructive"
              >
                {previewError}
              </p>
            ) : (
              <>
                {unpaidMinor > 0 ? (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-lg border border-warm/40 bg-warm-soft px-3 py-2.5 text-xs text-ink"
                  >
                    <AlertTriangle
                      className="mt-0.5 h-4 w-4 shrink-0 text-warm"
                      aria-hidden="true"
                    />
                    <div>
                      <p className="font-semibold">Unpaid balances detected</p>
                      <p className="mt-0.5 text-ink-muted">
                        Around{" "}
                        <span className="font-semibold text-ink">
                          {formatMinorCurrency(unpaidMinor, currencyCode)}
                        </span>{" "}
                        is still unsettled. Deleting removes those records permanently.
                      </p>
                    </div>
                  </div>
                ) : null}

                {entityType === "outing" && outingPreview ? (
                  <ul className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-lg bg-surface-muted/60 px-3 py-2.5 text-xs text-ink-muted">
                    <li>Expenses: {outingPreview.expenseCount}</li>
                    <li>Settlements: {outingPreview.settlementCount}</li>
                    <li>Split saved: {outingPreview.hasSplit ? "Yes" : "No"}</li>
                    <li>AI summary: {outingPreview.hasAiSummary ? "Yes" : "No"}</li>
                    <li>Checklists: {outingPreview.checklistCount}</li>
                    <li>Equipment: {outingPreview.equipmentCount}</li>
                    <li>Food items: {outingPreview.foodCount}</li>
                    <li>Tasks: {outingPreview.taskCount}</li>
                    <li>Map stops: {outingPreview.stopCount}</li>
                    <li>Chat messages: {outingPreview.messageCount}</li>
                    <li>Uploaded files: {outingPreview.fileCount}</li>
                  </ul>
                ) : null}

                {entityType === "group" && groupPreview ? (
                  <ul className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-lg bg-surface-muted/60 px-3 py-2.5 text-xs text-ink-muted">
                    <li>Outings: {groupPreview.outingCount}</li>
                    <li>Members: {groupPreview.memberCount}</li>
                    <li>Expenses: {groupPreview.expenseCount}</li>
                    <li>Saved splits: {groupPreview.splitCount}</li>
                    <li>AI summaries: {groupPreview.summaryCount}</li>
                    <li>Chat messages: {groupPreview.messageCount}</li>
                    <li>Uploaded files: {groupPreview.fileCount}</li>
                  </ul>
                ) : null}

                {entityType === "outing" && outingPreview?.canCancelInstead ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2.5 text-xs">
                    <span className="text-ink-muted">Want to keep records and balances?</span>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={cancelling || deleting}
                      onClick={() => void handleCancelOutingInstead()}
                    >
                      {cancelling ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      Cancel outing instead
                    </Button>
                  </div>
                ) : null}

                {entityType === "group" ? (
                  <div className="space-y-1.5">
                    <Label htmlFor="confirm-group-name" className="text-xs">
                      Type <span className="font-semibold text-ink">{entityName}</span> to confirm
                    </Label>
                    <Input
                      id="confirm-group-name"
                      value={typedName}
                      onChange={(e) => setTypedName(e.target.value)}
                      placeholder={entityName}
                      autoComplete="off"
                      required
                    />
                  </div>
                ) : null}
              </>
            )}

            {actionError ? (
              <p
                role="alert"
                className="rounded-lg bg-destructive-soft px-3 py-2 text-xs text-destructive"
              >
                {actionError}
              </p>
            ) : null}

            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={deleting}
                onClick={() => setConfirmOpen(false)}
              >
                Keep {entityType}
              </Button>
              <Button type="submit" variant="destructive" size="sm" disabled={!canConfirm}>
                {deleting ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    Deleting…
                  </>
                ) : (
                  `Delete ${entityType}`
                )}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
