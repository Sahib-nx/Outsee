import { isSupabaseConfigured } from "@/lib/env";
import { createClient, getCurrentUser } from "@/lib/supabase/server";
import { isValidUuid } from "@/lib/utils";

export interface DeletedRecordInfo {
  entityType: "group" | "outing";
  entityId: string;
  groupId: string | null;
  title: string | null;
  deletedAt: string;
}

/**
 * Returns deletion tombstone strictly if the authenticated caller was a member
 * (enforced by RLS `auth.uid() = any(member_ids)`). Non-members receive null → HTTP 404.
 */
export async function getDeletedRecordForCaller(
  entityType: "group" | "outing",
  entityId: string,
): Promise<DeletedRecordInfo | null> {
  if (!isSupabaseConfigured() || !isValidUuid(entityId)) return null;
  const user = await getCurrentUser();
  if (!user) return null;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("deleted_records")
    .select("entity_type, entity_id, group_id, title, deleted_at")
    .eq("entity_type", entityType)
    .eq("entity_id", entityId)
    .maybeSingle();

  // Gracefully ignore missing table before migration 000012 is applied
  if (error || !data) return null;

  return {
    entityType: data.entity_type,
    entityId: data.entity_id,
    groupId: data.group_id,
    title: data.title,
    deletedAt: data.deleted_at,
  };
}
