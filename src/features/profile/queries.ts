import { cache } from "react";
import { isSupabaseConfigured } from "@/lib/env";
import { createClient, getCurrentUser } from "@/lib/supabase/server";

export interface ProfileSummary {
  id: string;
  display_name: string;
  avatar_url: string | null;
  bio: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Request-scoped profile lookup deduplicated via React cache().
 * Ensures layout + page share a single profile fetch.
 */
export const getMyProfile = cache(async (): Promise<ProfileSummary | null> => {
  if (!isSupabaseConfigured()) {
    return null;
  }

  const user = await getCurrentUser();
  if (!user) return null;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("profiles")
    .select("id, display_name, avatar_url, bio, created_at, updated_at")
    .eq("id", user.id)
    .maybeSingle();

  if (error || !data) {
    const fallbackName =
      typeof user.user_metadata?.display_name === "string" &&
      user.user_metadata.display_name.trim().length > 0
        ? user.user_metadata.display_name.trim()
        : user.email?.split("@")[0] || "Explorer";

    return {
      id: user.id,
      display_name: fallbackName,
      avatar_url: null,
      bio: null,
      created_at: user.created_at,
      updated_at: user.created_at,
    };
  }

  return data;
});
