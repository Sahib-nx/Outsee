import { NextResponse } from "next/server";
import { isSupabaseConfigured } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";
import { sanitizeNextPath } from "@/lib/utils";

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const providerError = searchParams.get("error");
  const next = sanitizeNextPath(searchParams.get("next"), "/dashboard");

  // User cancelled or denied consent on the OAuth provider screen
  if (providerError) {
    const errorCode =
      providerError === "access_denied" ? "oauth_cancelled" : "auth_callback_failed";
    return NextResponse.redirect(`${origin}/auth/sign-in?error=${errorCode}`);
  }

  if (code && isSupabaseConfigured()) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      return NextResponse.redirect(`${origin}${next}`);
    }
  }

  return NextResponse.redirect(`${origin}/auth/sign-in?error=auth_callback_failed`);
}
