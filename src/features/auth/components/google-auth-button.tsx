"use client";

import * as React from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { isSupabaseConfigured } from "@/lib/env";
import { createClient } from "@/lib/supabase/client";
import { cn, sanitizeNextPath } from "@/lib/utils";

function GoogleIcon() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
      />
    </svg>
  );
}

export function GoogleAuthButton({
  nextPath,
  disabled = false,
  className,
  wrapperClassName,
}: {
  nextPath?: string;
  disabled?: boolean;
  className?: string;
  wrapperClassName?: string;
}) {
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const handleGoogleSignIn = async () => {
    if (pending) return;
    setError(null);

    if (!isSupabaseConfigured()) {
      const msg = "Configure Supabase environment variables before using Google sign-in.";
      setError(msg);
      toast.error(msg);
      return;
    }

    setPending(true);
    try {
      const supabase = createClient();
      const safeNext = sanitizeNextPath(nextPath, "/dashboard");
      const redirectTo = `${window.location.origin}/auth/callback?next=${encodeURIComponent(safeNext)}`;

      const { error: oauthError } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo,
          queryParams: {
            access_type: "offline",
            prompt: "select_account",
          },
        },
      });

      if (oauthError) {
        const msg = oauthError.message || "Could not start Google sign-in. Please try again.";
        setError(msg);
        toast.error(msg);
        setPending(false);
      }
      // On success, the browser redirects to Google OAuth consent screen.
    } catch {
      const msg = "Network error while starting Google sign-in. Check your connection and retry.";
      setError(msg);
      toast.error(msg);
      setPending(false);
    }
  };

  return (
    <div className={cn("space-y-2", wrapperClassName)}>
      <Button
        type="button"
        variant="outline"
        size="lg"
        className={cn("w-full", className)}
        disabled={disabled || pending}
        aria-busy={pending ? true : undefined}
        onClick={() => void handleGoogleSignIn()}
      >
        {pending ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            Connecting to Google…
          </>
        ) : (
          <>
            <GoogleIcon />
            Continue with Google
          </>
        )}
      </Button>
      {error ? (
        <p role="alert" className="text-center text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
