import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { getPublicEnv, isSupabaseConfigured } from "@/lib/env";
import { isValidUuid } from "@/lib/utils";
import type { Database } from "@/types/database";

const PROTECTED_PREFIXES = [
  "/dashboard",
  "/groups",
  "/outings",
  "/assistant",
  "/settings",
  "/notifications",
  "/profile",
];
const AUTH_PAGES = ["/auth/sign-in", "/auth/sign-up"];

export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request });

  // Allow local preview and build inspection when Supabase credentials are not yet set.
  if (!isSupabaseConfigured()) {
    return response;
  }

  const env = getPublicEnv();
  const supabase = createServerClient<Database>(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const pathname = request.nextUrl.pathname;
  const isProtected = PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
  const isAuthPage = AUTH_PAGES.includes(pathname);

  if (isProtected && !user) {
    const signInUrl = request.nextUrl.clone();
    signInUrl.pathname = "/auth/sign-in";
    signInUrl.searchParams.set("next", pathname);
    return NextResponse.redirect(signInUrl);
  }

  if (isAuthPage && user) {
    const dashboardUrl = request.nextUrl.clone();
    dashboardUrl.pathname = "/dashboard";
    dashboardUrl.search = "";
    return NextResponse.redirect(dashboardUrl);
  }

  // Enforce a genuine HTTP 404 (before Next.js parent loading.tsx starts streaming HTTP 200)
  // for nonexistent or unauthorized outing pages without leaking private outing existence.
  if (user) {
    const outingMatch = /^\/outings\/([^/]+)$/.exec(pathname);
    const segment = outingMatch?.[1];
    if (segment && segment !== "new") {
      let shouldReturn404 = !isValidUuid(segment);
      if (!shouldReturn404) {
        const { data: accessibleOuting, error: outingCheckError } = await supabase
          .from("outings")
          .select("id")
          .eq("id", segment)
          .maybeSingle();
        if (!outingCheckError && !accessibleOuting) {
          shouldReturn404 = true;
        }
      }
      if (shouldReturn404) {
        const notFoundUrl = request.nextUrl.clone();
        notFoundUrl.pathname = "/__outsee_not_found__";
        notFoundUrl.search = "";
        const rewriteRes = NextResponse.rewrite(notFoundUrl, { status: 404 });
        response.cookies.getAll().forEach((c) => rewriteRes.cookies.set(c));
        return rewriteRes;
      }
    }
  }

  return response;
}
