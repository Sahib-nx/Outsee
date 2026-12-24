import { z } from "zod";

const optionalHttpUrl = z
  .string()
  .trim()
  .max(500, "Avatar URL is too long")
  .refine((val) => val === "" || /^https?:\/\/.+/i.test(val), {
    message: "Enter a valid http:// or https:// image URL",
  })
  .transform((val) => (val === "" ? null : val));

export const updateProfileSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(2, "Display name must be at least 2 characters")
    .max(80, "Display name must be 80 characters or fewer"),
  bio: z
    .string()
    .trim()
    .max(240, "Bio must be 240 characters or fewer")
    .transform((val) => (val === "" ? null : val)),
  avatarUrl: optionalHttpUrl,
});

export const ALLOWED_AVATAR_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
/** Maximum size of the final optimized file uploaded to the avatars bucket. */
export const MAX_AVATAR_SIZE_BYTES = 2 * 1024 * 1024; // 2 MB
/** Maximum size of the original photo accepted by the client-side optimizer. */
export const MAX_AVATAR_SOURCE_SIZE_BYTES = 20 * 1024 * 1024; // 20 MB
/** Maximum size we aim for after WebP compression. */
export const AVATAR_TARGET_SIZE_BYTES = 200 * 1024; // 200 KB
/** Maximum width/height of the stored avatar. */
export const MAX_AVATAR_DIMENSION = 512;
/** Safety limits for the original source photo before decoding it in the browser. */
export const MAX_AVATAR_SOURCE_DIMENSION = 10_000;
export const MAX_AVATAR_SOURCE_PIXELS = 64_000_000;
export const AVATAR_WEBP_QUALITY_STEPS = [0.85, 0.82, 0.8] as const;

export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
