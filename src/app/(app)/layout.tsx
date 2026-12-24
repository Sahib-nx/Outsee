import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { getMyProfile } from "@/features/profile/queries";
import { isSupabaseConfigured } from "@/lib/env";
import { getCurrentUser } from "@/lib/supabase/server";

// Authenticated routes must always render dynamically per request so user data is never statically shared.
export const dynamic = "force-dynamic";

export default async function AuthenticatedAppLayout({ children }: { children: React.ReactNode }) {
  if (!isSupabaseConfigured()) {
    return <AppShell userDisplayName="Setup preview">{children}</AppShell>;
  }

  const user = await getCurrentUser();
  if (!user) {
    redirect("/auth/sign-in");
  }

  const profile = await getMyProfile();
  const displayName = profile?.display_name ?? user.email?.split("@")[0] ?? "Explorer";

  return (
    <AppShell userDisplayName={displayName} userAvatarUrl={profile?.avatar_url}>
      {children}
    </AppShell>
  );
}
