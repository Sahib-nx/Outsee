"use server";

import { revalidatePath } from "next/cache";
import { validateAvatarUploadBytes } from "@/features/profile/avatar-image";
import {
  ALLOWED_AVATAR_MIME_TYPES,
  MAX_AVATAR_SIZE_BYTES,
  updateProfileSchema,
} from "@/features/profile/schemas";
import { formatZodErrors, toSafeErrorMessage } from "@/lib/errors";
import { createClient, getCurrentUser } from "@/lib/supabase/server";
import type { ActionResult } from "@/types/result";

function extractOwnedAvatarPath(url: string | null | undefined, userId: string): string | null {
  if (!url) return null;
  const marker = "/storage/v1/object/public/avatars/";
  const idx = url.indexOf(marker);
  if (idx < 0) return null;
  const path = url.slice(idx + marker.length).split("?")[0] ?? "";
  return path.startsWith(`${userId}/`) ? path : null;
}

export async function updateProfileAction(
  _prevState: ActionResult<{ displayName: string; avatarUrl: string | null }> | null,
  formData: FormData,
): Promise<ActionResult<{ displayName: string; avatarUrl: string | null }>> {
  const user = await getCurrentUser();
  if (!user) {
    return { ok: false, error: "You must be signed in to update your profile." };
  }

  const parsed = updateProfileSchema.safeParse({
    displayName: formData.get("displayName"),
    bio: formData.get("bio") ?? "",
    avatarUrl: formData.get("avatarUrl") ?? "",
  });

  if (!parsed.success) {
    return {
      ok: false,
      error: "Please fix the highlighted fields.",
      fieldErrors: formatZodErrors(parsed.error),
    };
  }

  const supabase = await createClient();
  const { data: existingProfile } = await supabase
    .from("profiles")
    .select("avatar_url")
    .eq("id", user.id)
    .maybeSingle();

  let avatarUrl = parsed.data.avatarUrl;
  let uploadedPath: string | null = null;

  const avatarFile = formData.get("avatarFile");
  if (avatarFile instanceof File && avatarFile.size > 0) {
    if (
      !ALLOWED_AVATAR_MIME_TYPES.includes(
        avatarFile.type as (typeof ALLOWED_AVATAR_MIME_TYPES)[number],
      )
    ) {
      return {
        ok: false,
        error: "Avatar image must be a JPG, PNG, or WebP file.",
      };
    }

    if (avatarFile.size > MAX_AVATAR_SIZE_BYTES) {
      return {
        ok: false,
        error: "Avatar image must be 2 MB or smaller.",
      };
    }

    const avatarBytes = new Uint8Array(await avatarFile.arrayBuffer());
    const validation = validateAvatarUploadBytes(avatarBytes, avatarFile.type);
    if (!validation.ok) {
      return { ok: false, error: validation.error };
    }

    const extension =
      validation.format === "jpeg" ? "jpg" : validation.format === "png" ? "png" : "webp";
    const filePath = `${user.id}/avatar-${Date.now()}.${extension}`;

    const { error: uploadError } = await supabase.storage
      .from("avatars")
      .upload(filePath, avatarBytes, {
        contentType: validation.mime,
        cacheControl: "31536000",
        upsert: true,
      });

    if (uploadError) {
      return {
        ok: false,
        error: toSafeErrorMessage(
          uploadError,
          "Could not upload avatar. Verify the avatars storage bucket migration is applied.",
        ),
      };
    }

    uploadedPath = filePath;
    const { data: publicUrlData } = supabase.storage.from("avatars").getPublicUrl(filePath);
    avatarUrl = publicUrlData.publicUrl;
  }

  const { data: savedProfile, error } = await supabase
    .from("profiles")
    .upsert(
      {
        id: user.id,
        display_name: parsed.data.displayName,
        bio: parsed.data.bio,
        avatar_url: avatarUrl,
      },
      { onConflict: "id" },
    )
    .select("id, avatar_url")
    .single();

  if (error || !savedProfile) {
    // Clean up newly uploaded file if DB persistence failed
    if (uploadedPath) {
      await supabase.storage
        .from("avatars")
        .remove([uploadedPath])
        .catch(() => undefined);
    }
    return {
      ok: false,
      error: toSafeErrorMessage(error, "Could not save your profile. Please try again."),
    };
  }

  // Safely clean up obsolete avatar file owned by this user after new URL is persisted
  const previousPath = extractOwnedAvatarPath(existingProfile?.avatar_url, user.id);
  if (previousPath && previousPath !== uploadedPath && avatarUrl !== existingProfile?.avatar_url) {
    await supabase.storage
      .from("avatars")
      .remove([previousPath])
      .catch(() => undefined);
  }

  // Revalidate entire authenticated layout so sidebar, header, group members & chat show the new avatar
  revalidatePath("/", "layout");
  revalidatePath("/profile");
  revalidatePath("/dashboard");
  revalidatePath("/groups", "layout");
  revalidatePath("/outings", "layout");

  return {
    ok: true,
    data: { displayName: parsed.data.displayName, avatarUrl: savedProfile.avatar_url },
    message: uploadedPath ? "Profile and avatar updated." : "Profile updated.",
  };
}
