"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { signInSchema, signUpSchema } from "@/features/auth/schemas";
import { getAppUrl, isSupabaseConfigured } from "@/lib/env";
import { formatZodErrors, toSafeErrorMessage } from "@/lib/errors";
import { createClient } from "@/lib/supabase/server";
import { sanitizeNextPath } from "@/lib/utils";
import type { ActionResult } from "@/types/result";

export async function signInAction(
  _prevState: ActionResult<{ redirectTo: string }> | null,
  formData: FormData,
): Promise<ActionResult<{ redirectTo: string }>> {
  if (!isSupabaseConfigured()) {
    return {
      ok: false,
      error: "Supabase is not configured yet. Add your environment variables in .env.local.",
    };
  }

  const parsed = signInSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
    next: formData.get("next") || undefined,
  });

  if (!parsed.success) {
    return {
      ok: false,
      error: "Please check your sign-in details.",
      fieldErrors: formatZodErrors(parsed.error),
    };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  });

  if (error) {
    return {
      ok: false,
      error: toSafeErrorMessage(error, "Could not sign in. Please verify your credentials."),
    };
  }

  revalidatePath("/", "layout");
  redirect(sanitizeNextPath(parsed.data.next, "/dashboard"));
}

export async function signUpAction(
  _prevState: ActionResult<{ needsConfirmation: boolean }> | null,
  formData: FormData,
): Promise<ActionResult<{ needsConfirmation: boolean }>> {
  if (!isSupabaseConfigured()) {
    return {
      ok: false,
      error: "Supabase is not configured yet. Add your environment variables in .env.local.",
    };
  }

  const parsed = signUpSchema.safeParse({
    displayName: formData.get("displayName"),
    email: formData.get("email"),
    password: formData.get("password"),
  });

  if (!parsed.success) {
    return {
      ok: false,
      error: "Please fix the highlighted fields.",
      fieldErrors: formatZodErrors(parsed.error),
    };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      data: {
        display_name: parsed.data.displayName,
      },
      emailRedirectTo: `${getAppUrl()}/auth/callback?next=/dashboard`,
    },
  });

  if (error) {
    return {
      ok: false,
      error: toSafeErrorMessage(error, "Could not create your account. Please try again."),
    };
  }

  // If email confirmation is disabled on the Supabase project, session is immediate.
  if (data.session) {
    revalidatePath("/", "layout");
    redirect("/dashboard");
  }

  return {
    ok: true,
    data: { needsConfirmation: true },
    message: "Account created! Check your email inbox to verify your address before signing in.",
  };
}

export async function signOutAction(): Promise<void> {
  if (isSupabaseConfigured()) {
    const supabase = await createClient();
    await supabase.auth.signOut();
  }
  revalidatePath("/", "layout");
  redirect("/");
}
