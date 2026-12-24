import { z, type ZodError } from "zod";

interface ErrorWithCode {
  code?: string;
  message?: string;
  status?: number;
}

const KNOWN_ERROR_MESSAGES: Record<string, string> = {
  "42501": "You do not have permission to perform this action.",
  "23505": "A record with those details already exists.",
  "23503": "The referenced record could not be found.",
  "22P02": "Invalid identifier or value provided.",
  P0002: "The requested record was not found.",
  PGRST116: "The requested record was not found.",
  invalid_credentials: "Invalid email or password. Please try again.",
  email_not_confirmed: "Please confirm your email address before signing in.",
  user_already_exists: "An account with that email address already exists.",
  weak_password: "Please choose a stronger password (at least 8 characters).",
  over_email_send_rate_limit: "Too many email requests. Please wait a moment and try again.",
};

const SAFE_BUSINESS_MESSAGES = [
  "Transfer ownership to another member before leaving this group",
  "A group must have at least one owner",
  "Only group owners and admins can invite members",
  "Only group owners can change member roles",
  "Invitation has already been handled",
  "Invitation has expired",
  "Invitation not found",
  "You are not a member of this group",
  "Invitations may only grant admin or member roles",
  "Group name must be between 2 and 80 characters",
  "Enter a valid email address",
  "Only the group owner can split the total.",
  "Total or members changed. Ask the group owner to split again before settling.",
  "Only the member who added this expense can edit it.",
  "Only self-paid expenses can be edited here.",
  "Total changed. Split the latest total.",
  "Add at least one expense before splitting.",
  "Shares must add up exactly to the total.",
  "Receipt path must belong to this outing.",
  "Both payer and recipient must be current members of this outing.",
];

/**
 * Convert database, auth, or runtime errors into safe, user-facing messages
 * without leaking internal stack traces, SQL, or credentials.
 */
export function toSafeErrorMessage(
  error: unknown,
  fallback = "Something went wrong. Please try again.",
): string {
  if (!error) return fallback;

  if (typeof error === "object") {
    const err = error as ErrorWithCode;

    if (err.code && KNOWN_ERROR_MESSAGES[err.code]) {
      return KNOWN_ERROR_MESSAGES[err.code]!;
    }

    if (err.message) {
      for (const safe of SAFE_BUSINESS_MESSAGES) {
        if (err.message.includes(safe)) {
          return safe;
        }
      }

      if (err.message.toLowerCase().includes("fetch failed")) {
        return "Could not reach the server. Check your connection and try again.";
      }
      if (err.message.toLowerCase().includes("timeout")) {
        return "The request took too long. Please try again.";
      }
    }
  }

  return fallback;
}

export function formatZodErrors(error: ZodError): Record<string, string[]> {
  const flattened = z.flattenError(error).fieldErrors;
  const result: Record<string, string[]> = {};
  for (const [key, value] of Object.entries(flattened)) {
    if (Array.isArray(value) && value.length > 0) {
      result[key] = value.map(String);
    }
  }
  return result;
}
