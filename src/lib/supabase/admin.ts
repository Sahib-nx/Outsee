import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";

let adminClient: ReturnType<typeof createClient<Database>> | undefined;

/**
 * Strictly server-only Supabase client authenticated with SUPABASE_SECRET_KEY.
 * Restricted solely to internal system tasks that cannot execute under an end-user RLS session
 * (creating recipient notifications and dispatching Web Push deliveries).
 * NEVER import this module into Client Components or expose it to the browser.
 */
export function getServerAdminClient() {
  if (typeof window !== "undefined") {
    throw new Error("Server admin client cannot be used in browser code.");
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secretKey = process.env.SUPABASE_SECRET_KEY;

  if (!url || !secretKey) {
    return null;
  }

  if (!adminClient) {
    adminClient = createClient<Database>(url, secretKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
  }

  return adminClient;
}
