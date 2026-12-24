"use client";

import * as React from "react";
import Link from "next/link";
import { CheckCircle2, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { signUpAction } from "@/features/auth/actions";

export function SignUpForm() {
  const [state, action, isPending] = React.useActionState(signUpAction, null);

  if (state?.ok && state.data.needsConfirmation) {
    return (
      <div className="space-y-4 rounded-xl border border-accent/25 bg-accent-soft p-5 text-center">
        <CheckCircle2 className="mx-auto h-8 w-8 text-accent" aria-hidden="true" />
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-ink">Check your email</h2>
          <p className="text-sm text-ink-muted">{state.message}</p>
        </div>
        <Button asChild variant="outline" className="w-full">
          <Link href="/auth/sign-in">Back to sign in</Link>
        </Button>
      </div>
    );
  }

  return (
    <form action={action} className="space-y-4" noValidate>
      {state && !state.ok ? (
        <div
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive-soft px-3.5 py-2.5 text-sm text-destructive"
        >
          {state.error}
        </div>
      ) : null}

      <div className="space-y-1.5">
        <Label htmlFor="signup-name">Display name</Label>
        <Input
          id="signup-name"
          name="displayName"
          autoComplete="name"
          placeholder="How friends know you"
          required
          minLength={2}
          maxLength={80}
          aria-invalid={Boolean(state && !state.ok && state.fieldErrors?.displayName)}
        />
        {state && !state.ok && state.fieldErrors?.displayName?.[0] ? (
          <p className="text-xs text-destructive">{state.fieldErrors.displayName[0]}</p>
        ) : null}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="signup-email">Email</Label>
        <Input
          id="signup-email"
          name="email"
          type="email"
          autoComplete="email"
          placeholder="you@example.com"
          required
          aria-invalid={Boolean(state && !state.ok && state.fieldErrors?.email)}
        />
        {state && !state.ok && state.fieldErrors?.email?.[0] ? (
          <p className="text-xs text-destructive">{state.fieldErrors.email[0]}</p>
        ) : null}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="signup-password">Password</Label>
        <Input
          id="signup-password"
          name="password"
          type="password"
          autoComplete="new-password"
          placeholder="At least 8 characters"
          required
          minLength={8}
          aria-invalid={Boolean(state && !state.ok && state.fieldErrors?.password)}
        />
        {state && !state.ok && state.fieldErrors?.password?.[0] ? (
          <p className="text-xs text-destructive">{state.fieldErrors.password[0]}</p>
        ) : null}
      </div>

      <Button type="submit" size="lg" className="w-full" disabled={isPending}>
        {isPending ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            Creating account…
          </>
        ) : (
          "Create account"
        )}
      </Button>

      <p className="text-center text-sm text-ink-muted">
        Already have an account?{" "}
        <Link href="/auth/sign-in" className="font-medium text-accent hover:underline">
          Sign in
        </Link>
      </p>
    </form>
  );
}
