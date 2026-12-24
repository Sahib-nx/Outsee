"use server";

import { revalidatePath } from "next/cache";
import {
  ALLOWED_AVATAR_MIME_TYPES,
  MAX_AVATAR_SIZE_BYTES,
  updateProfileSchema,
} from "@/features/profile/schemas";
import { formatZodErrors, toSafeErrorMessage } from "@/lib/errors";
import { createClient, getCurrentUser } from "@/lib/supabase/server";
import type { ActionResult } from "@/types/result";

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
  let avatarUrl = parsed.data.avatarUrl;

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

    const extension =
      avatarFile.type === "image/png" ? "png" : avatarFile.type === "image/webp" ? "webp" : "jpg";
    const filePath = `${user.id}/avatar-${Date.now()}.${extension}`;

    const { error: uploadError } = await supabase.storage
      .from("avatars")
      .upload(filePath, avatarFile, {
        contentType: avatarFile.type,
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

    const { data: publicUrlData } = supabase.storage.from("avatars").getPublicUrl(filePath);
    avatarUrl = publicUrlData.publicUrl;
  }

  const { error } = await supabase.from("profiles").upsert(
    {
      id: user.id,
      display_name: parsed.data.displayName,
      bio: parsed.data.bio,
      avatar_url: avatarUrl,
    },
    { onConflict: "id" },
  );

  if (error) {
    return {
      ok: false,
      error: toSafeErrorMessage(error, "Could not save your profile. Please try again."),
    };
  }

  revalidatePath("/profile");
  revalidatePath("/dashboard");
  revalidatePath("/groups", "layout");

  return {
    ok: true,
    data: { displayName: parsed.data.displayName, avatarUrl },
    message: "Profile updated.",
  };
}
