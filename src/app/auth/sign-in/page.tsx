import Link from "next/link";
import { Logo } from "@/components/layout/logo";
import { SetupBanner } from "@/components/layout/setup-banner";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { GoogleAuthButton } from "@/features/auth/components/google-auth-button";
import { SignInForm } from "@/features/auth/components/sign-in-form";
import { isSupabaseConfigured } from "@/lib/env";
import { sanitizeNextPath } from "@/lib/utils";

export const metadata = {
  title: "Sign in",
};

const ERROR_MESSAGES: Record<string, string> = {
  oauth_cancelled:
    "Google sign-in was cancelled. You can try again or use your email and password.",
  auth_callback_failed:
    "That sign-in or confirmation link could not be verified or has expired. Please try again.",
};

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>;
}) {
  const params = await searchParams;
  const configured = isSupabaseConfigured();
  const nextPath = params.next ? sanitizeNextPath(params.next) : undefined;
  const bannerMessage = params.error ? ERROR_MESSAGES[params.error] : undefined;

  return (
    <div className="flex min-h-dvh flex-col bg-bg">
      <header className="flex h-16 items-center justify-between px-4 md:px-8">
        <Link href="/">
          <Logo />
        </Link>
        <ThemeToggle />
      </header>

      <main className="flex flex-1 items-center justify-center px-4 pb-12">
        <div className="w-full max-w-md">
          {!configured ? <SetupBanner /> : null}
          {bannerMessage ? (
            <div
              role="alert"
              className="mb-4 rounded-lg border border-destructive/30 bg-destructive-soft px-3.5 py-2.5 text-sm text-destructive"
            >
              {bannerMessage}
            </div>
          ) : null}

          <Card>
            <CardHeader>
              <CardTitle className="text-xl">Welcome back</CardTitle>
              <CardDescription>Sign in to see your groups and upcoming outings.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <GoogleAuthButton nextPath={nextPath} disabled={!configured} />
              <div className="relative flex items-center" aria-hidden="true">
                <div className="flex-1 border-t border-border" />
                <span className="px-3 text-xs font-medium text-ink-muted">or</span>
                <div className="flex-1 border-t border-border" />
              </div>
              <SignInForm nextPath={nextPath} />
            </CardContent>
          </Card>
        </div>
      </main>
    </div>
  );
}
