import Link from "next/link";
import { Logo } from "@/components/layout/logo";
import { SetupBanner } from "@/components/layout/setup-banner";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { GoogleAuthButton } from "@/features/auth/components/google-auth-button";
import { SignUpForm } from "@/features/auth/components/sign-up-form";
import { isSupabaseConfigured } from "@/lib/env";

export const metadata = {
  title: "Create account",
};

export default function SignUpPage() {
  const configured = isSupabaseConfigured();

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
          <Card>
            <CardHeader>
              <CardTitle className="text-xl">Create your account</CardTitle>
              <CardDescription>
                Start a crew, plan your first outing, and keep everyone in sync.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <GoogleAuthButton disabled={!configured} />
              <div className="relative flex items-center" aria-hidden="true">
                <div className="flex-1 border-t border-border" />
                <span className="px-3 text-xs font-medium text-ink-muted">or</span>
                <div className="flex-1 border-t border-border" />
              </div>
              <SignUpForm />
            </CardContent>
          </Card>
        </div>
      </main>
    </div>
  );
}
