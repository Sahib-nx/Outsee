import { LogOut } from "lucide-react";
import { SetupBanner } from "@/components/layout/setup-banner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { signOutAction } from "@/features/auth/actions";
import { ProfileForm } from "@/features/profile/components/profile-form";
import { getMyProfile } from "@/features/profile/queries";
import { isSupabaseConfigured } from "@/lib/env";
import { getCurrentUser } from "@/lib/supabase/server";

export const metadata = {
  title: "Profile",
};

export default async function ProfilePage() {
  const configured = isSupabaseConfigured();
  const [user, profile] = configured
    ? await Promise.all([getCurrentUser(), getMyProfile()])
    : [null, null];

  return (
    <div className="mx-auto max-w-xl space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight text-ink">Profile</h1>
        <p className="text-sm text-ink-muted">Manage how your groups see you on Outsee.</p>
      </header>

      {!configured ? <SetupBanner /> : null}

      {configured && user && profile ? (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Account profile</CardTitle>
              <CardDescription>Changes update across all your groups and outings.</CardDescription>
            </CardHeader>
            <CardContent>
              <ProfileForm
                initialDisplayName={profile.display_name}
                initialBio={profile.bio}
                initialAvatarUrl={profile.avatar_url}
                email={user.email ?? ""}
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Session</CardTitle>
              <CardDescription>Sign out on this device.</CardDescription>
            </CardHeader>
            <CardContent>
              <form action={signOutAction}>
                <Button type="submit" variant="outline" size="sm">
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                  Sign out
                </Button>
              </form>
            </CardContent>
          </Card>
        </>
      ) : null}
    </div>
  );
}
