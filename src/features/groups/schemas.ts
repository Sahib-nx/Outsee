import { z } from "zod";

export const createGroupSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Group name must be at least 2 characters")
    .max(80, "Group name must be 80 characters or fewer"),
  emoji: z
    .string()
    .trim()
    .max(16, "Choose a single emoji")
    .optional()
    .transform((val) => (!val ? null : val)),
  description: z
    .string()
    .trim()
    .max(500, "Description must be 500 characters or fewer")
    .transform((val) => (val === "" ? null : val)),
  visibility: z.enum(["private", "public"]).default("private"),
});

export const updateGroupSchema = createGroupSchema.extend({
  groupId: z.string().uuid("Invalid group ID"),
});

export const inviteMemberSchema = z.object({
  groupId: z.string().uuid("Invalid group ID"),
  email: z.string().trim().email("Enter a valid email address").max(254),
  role: z.enum(["member", "admin"]).default("member"),
  message: z
    .string()
    .trim()
    .max(280, "Note must be 280 characters or fewer")
    .transform((val) => (val === "" ? null : val)),
});

export const respondInvitationSchema = z.object({
  invitationId: z.string().uuid("Invalid invitation ID"),
  accept: z.boolean(),
});

export const updateMemberRoleSchema = z.object({
  groupId: z.string().uuid("Invalid group ID"),
  targetUserId: z.string().uuid("Invalid user ID"),
  role: z.enum(["owner", "admin", "member"]),
});

export type CreateGroupInput = z.infer<typeof createGroupSchema>;
export type InviteMemberInput = z.infer<typeof inviteMemberSchema>;
