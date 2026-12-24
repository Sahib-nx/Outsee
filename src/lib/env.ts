import { z } from "zod";

const publicEnvSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.string().url("NEXT_PUBLIC_SUPABASE_URL must be a valid URL"),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z
    .string()
    .min(20, "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY must be a valid publishable key"),
  NEXT_PUBLIC_APP_URL: z.string().url().optional(),
});

export type PublicEnv = z.infer<typeof publicEnvSchema>;

function readPublicEnvInput() {
  return {
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL || undefined,
  };
}

/**
 * Check whether Supabase public credentials are configured without throwing.
 * Useful so builds and unconfigured local previews render helpful guidance
 * instead of crashing with opaque errors.
 */
export function isSupabaseConfigured(): boolean {
  return publicEnvSchema.safeParse(readPublicEnvInput()).success;
}

/**
 * Validate and return public runtime configuration.
 * Throws a clear, non-secret error message if required variables are missing.
 */
export function getPublicEnv(): PublicEnv {
  const parsed = publicEnvSchema.safeParse(readPublicEnvInput());

  if (!parsed.success) {
    const missing = parsed.error.issues.map((issue) => issue.path.join(".")).join(", ");
    throw new Error(
      `Missing or invalid environment variables (${missing}). Copy .env.example to .env.local and configure your Supabase project.`,
    );
  }

  return parsed.data;
}

export function getAppUrl(): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL;
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      // Fallback below
    }
  }
  return "http://localhost:3000";
}
