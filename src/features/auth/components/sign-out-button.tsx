"use client";

import * as React from "react";
import { Loader2, LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { signOutAction } from "@/features/auth/actions";

export function SignOutButton() {
  const [isPending, setIsPending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const handleSignOut = async () => {
    if (isPending) return;
    setError(null);
    setIsPending(true);
    try {
      await signOutAction();
      // On success signOutAction performs a server redirect to "/".
    } catch (err) {
      // Next.js redirect() throws a special NEXT_REDIRECT digest — let navigation proceed without showing an error.
      if (
        err &&
        typeof err === "object" &&
        "digest" in err &&
        typeof (err as { digest?: unknown }).digest === "string" &&
        String((err as { digest: string }).digest).startsWith("NEXT_REDIRECT")
      ) {
        return;
      }
      const msg = "Could not sign out right now. Please check your connection and try again.";
      setError(msg);
      toast.error(msg);
      setIsPending(false);
    }
  };

  return (
    <div className="space-y-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={isPending}
        aria-busy={isPending ? true : undefined}
        onClick={() => void handleSignOut()}
      >
        {isPending ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            Signing out…
          </>
        ) : (
          <>
            <LogOut className="h-4 w-4" aria-hidden="true" />
            Sign out
          </>
        )}
      </Button>
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
