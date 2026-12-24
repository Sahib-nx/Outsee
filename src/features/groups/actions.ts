"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { dispatchGroupInviteNotification } from "@/features/notifications/server-dispatch";
import {
  createGroupSchema,
  inviteMemberSchema,
  respondInvitationSchema,
  updateGroupSchema,
  updateMemberRoleSchema,
} from "@/features/groups/schemas";
import { formatZodErrors, toSafeErrorMessage } from "@/lib/errors";
import { createClient, getCurrentUser } from "@/lib/supabase/server";
import { isValidUuid } from "@/lib/utils";
import type { ActionResult } from "@/types/result";

export async function createGroupAction(
  _prevState: ActionResult<{ groupId: string }> | null,
  formData: FormData,
): Promise<ActionResult<{ groupId: string }>> {
  const user = await getCurrentUser();
  if (!user) {
    return { ok: false, error: "You must be signed in to create a group." };
  }

  const parsed = createGroupSchema.safeParse({
    name: formData.get("name"),
    emoji: formData.get("emoji") ?? "",
    description: formData.get("description") ?? "",
    visibility: formData.get("visibility") || "private",
  });

  if (!parsed.success) {
    return {
      ok: false,
      error: "Please fix the highlighted fields.",
      fieldErrors: formatZodErrors(parsed.error),
    };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_group_with_owner", {
    p_name: parsed.data.name,
    p_description: parsed.data.description,
    p_visibility: parsed.data.visibility,
  });

  if (error || !data) {
    return {
      ok: false,
      error: toSafeErrorMessage(error, "Could not create group. Please try again."),
    };
  }

  // Persist optional emoji cleanly (backward-compatible if migration 000008 is pending)
  if (parsed.data.emoji) {
    await supabase.from("groups").update({ emoji: parsed.data.emoji }).eq("id", data.id);
  }

  revalidatePath("/groups");
  revalidatePath("/dashboard");
  redirect(`/groups/${data.id}`);
}

export async function updateGroupAction(
  _prevState: ActionResult | null,
  formData: FormData,
): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) {
    return { ok: false, error: "Authentication required." };
  }

  const parsed = updateGroupSchema.safeParse({
    groupId: formData.get("groupId"),
    name: formData.get("name"),
    emoji: formData.get("emoji") ?? "",
    description: formData.get("description") ?? "",
    visibility: formData.get("visibility") || "private",
  });

  if (!parsed.success) {
    return {
      ok: false,
      error: "Please check the group details.",
      fieldErrors: formatZodErrors(parsed.error),
    };
  }

  const supabase = await createClient();
  let updateResult = await supabase
    .from("groups")
    .update({
      name: parsed.data.name,
      emoji: parsed.data.emoji,
      description: parsed.data.description,
      visibility: parsed.data.visibility,
    })
    .eq("id", parsed.data.groupId)
    .select("id")
    .maybeSingle();

  // Backward-compatible fallback if migration 000008 hasn't been applied yet
  if (updateResult.error?.code === "42703" || updateResult.error?.message?.includes("emoji")) {
    updateResult = await supabase
      .from("groups")
      .update({
        name: parsed.data.name,
        description: parsed.data.description,
        visibility: parsed.data.visibility,
      })
      .eq("id", parsed.data.groupId)
      .select("id")
      .maybeSingle();
  }

  const { data: updated, error } = updateResult;

  if (error || !updated) {
    return {
      ok: false,
      error: toSafeErrorMessage(
        error,
        "Could not update group settings. Check that you have admin permissions.",
      ),
    };
  }

  revalidatePath(`/groups/${parsed.data.groupId}`);
  revalidatePath("/groups");
  revalidatePath("/dashboard");

  return { ok: true, data: undefined, message: "Group updated." };
}

export async function inviteMemberAction(
  _prevState: ActionResult<{ status: string }> | null,
  formData: FormData,
): Promise<ActionResult<{ status: string }>> {
  const user = await getCurrentUser();
  if (!user) {
    return { ok: false, error: "Authentication required." };
  }

  const parsed = inviteMemberSchema.safeParse({
    groupId: formData.get("groupId"),
    email: formData.get("email"),
    role: formData.get("role") || "member",
    message: formData.get("message") ?? "",
  });

  if (!parsed.success) {
    return {
      ok: false,
      error: "Please check the invitation details.",
      fieldErrors: formatZodErrors(parsed.error),
    };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("invite_user_by_email", {
    p_group_id: parsed.data.groupId,
    p_email: parsed.data.email,
    p_role: parsed.data.role,
    p_message: parsed.data.message,
  });

  if (error || !data) {
    return {
      ok: false,
      error: toSafeErrorMessage(error, "Could not send invitation."),
    };
  }

  if (data.status === "processed") {
    after(async () => {
      await dispatchGroupInviteNotification({
        groupId: parsed.data.groupId,
        invitedEmail: parsed.data.email,
        inviterId: user.id,
        note: parsed.data.message,
      }).catch(() => undefined);
    });
  }

  revalidatePath(`/groups/${parsed.data.groupId}`);

  return {
    ok: true,
    data: { status: data.status },
    message: data.message,
  };
}

export async function respondToInvitationAction(
  invitationId: string,
  accept: boolean,
): Promise<ActionResult<{ groupId: string; status: string }>> {
  const user = await getCurrentUser();
  if (!user) {
    return { ok: false, error: "Authentication required." };
  }

  const parsed = respondInvitationSchema.safeParse({ invitationId, accept });
  if (!parsed.success) {
    return { ok: false, error: "Invalid invitation request." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("respond_to_group_invitation", {
    p_invitation_id: parsed.data.invitationId,
    p_accept: parsed.data.accept,
  });

  if (error || !data) {
    return {
      ok: false,
      error: toSafeErrorMessage(error, "Could not respond to this invitation."),
    };
  }

  // Mark any matching group_invite notification as read once the recipient responds
  await supabase
    .from("notifications")
    .update({ is_read: true, read_at: new Date().toISOString() })
    .eq("user_id", user.id)
    .eq("type", "group_invite")
    .eq("entity_id", parsed.data.invitationId);

  revalidatePath("/notifications");
  revalidatePath("/groups");
  revalidatePath("/dashboard");
  if (accept && data.group_id) {
    revalidatePath(`/groups/${data.group_id}`);
  }

  return {
    ok: true,
    data: { groupId: data.group_id, status: data.status },
    message: accept ? "You joined the group." : "Invitation declined.",
  };
}

export async function revokeInvitationAction(
  invitationId: string,
  groupId: string,
): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isValidUuid(invitationId) || !isValidUuid(groupId)) {
    return { ok: false, error: "Invalid request." };
  }

  const supabase = await createClient();
  const { data: revoked, error } = await supabase
    .from("group_invitations")
    .update({ status: "revoked", responded_at: new Date().toISOString() })
    .eq("id", invitationId)
    .eq("group_id", groupId)
    .select("id")
    .maybeSingle();

  if (error || !revoked) {
    return {
      ok: false,
      error: toSafeErrorMessage(error, "Could not revoke invitation or it was already handled."),
    };
  }

  revalidatePath(`/groups/${groupId}`);
  return { ok: true, data: undefined, message: "Invitation revoked." };
}

export async function updateMemberRoleAction(
  groupId: string,
  targetUserId: string,
  role: "owner" | "admin" | "member",
): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) {
    return { ok: false, error: "Authentication required." };
  }

  const parsed = updateMemberRoleSchema.safeParse({ groupId, targetUserId, role });
  if (!parsed.success) {
    return { ok: false, error: "Invalid role update request." };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("update_group_member_role", {
    p_group_id: parsed.data.groupId,
    p_target_user_id: parsed.data.targetUserId,
    p_new_role: parsed.data.role,
  });

  if (error) {
    return { ok: false, error: toSafeErrorMessage(error, "Could not update member role.") };
  }

  revalidatePath(`/groups/${parsed.data.groupId}`);
  return { ok: true, data: undefined, message: "Member role updated." };
}

export async function leaveGroupAction(groupId: string): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isValidUuid(groupId)) {
    return { ok: false, error: "Invalid group request." };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("leave_group", {
    p_group_id: groupId,
  });

  if (error) {
    return { ok: false, error: toSafeErrorMessage(error, "Could not leave group.") };
  }

  revalidatePath("/groups");
  revalidatePath("/dashboard");
  revalidatePath("/outings");
  redirect("/groups");
}
