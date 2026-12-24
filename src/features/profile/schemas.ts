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
export const MAX_AVATAR_SIZE_BYTES = 2 * 1024 * 1024; // 2 MB

export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
