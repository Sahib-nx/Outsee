import { notFound } from "next/navigation";
import { DeletedRecordState } from "@/components/layout/deleted-record-state";
import { getDeletedRecordForCaller } from "@/features/deletion/queries";
import { isGroupAdmin } from "@/features/groups/permissions";
import { OutingWorkspace } from "@/features/outings/components/outing-workspace";
import { canEditOuting } from "@/features/outings/permissions";
import { getOutingDetail } from "@/features/outings/queries";
import { loadOutingSectionData } from "@/features/outings/section-loader";
import { parseOutingTab } from "@/features/outings/tabs";
import { getCurrentUser } from "@/lib/supabase/server";

export const metadata = {
  title: "Outing",
};

export default async function OutingDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ outingId: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const [{ outingId }, query] = await Promise.all([params, searchParams]);
  const activeTab = parseOutingTab(query.tab);

  const [user, outing] = await Promise.all([getCurrentUser(), getOutingDetail(outingId)]);
  if (!user) {
    notFound();
  }
  if (!outing) {
    const tombstone = await getDeletedRecordForCaller("outing", outingId);
    if (tombstone) {
      return (
        <DeletedRecordState
          entityType="outing"
          title={tombstone.title}
          backHref={tombstone.groupId ? `/groups/${tombstone.groupId}` : "/outings"}
          backLabel={tombstone.groupId ? "Back to group" : "Back to outings"}
        />
      );
    }
    notFound();
  }

  const editable = canEditOuting(user.id, outing.createdBy, outing.myGroupRole);
  const admin = isGroupAdmin(outing.myGroupRole) || outing.createdBy === user.id;

  // Render strictly the requested initial tab during SSR for fastest first paint.
  // Remaining lightweight DB sections prefetch in a single parallel background bundle.
  const initialData = await loadOutingSectionData(outing, activeTab);

  return (
    <OutingWorkspace
      outing={outing}
      currentUserId={user.id}
      editable={editable}
      admin={admin}
      initialTab={activeTab}
      initialData={initialData}
    />
  );
}
