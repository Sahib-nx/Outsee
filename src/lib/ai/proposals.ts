import { z } from "zod";

export const aiActionProposalSchema = z.object({
  action_type: z.enum([
    "checklist_item",
    "equipment_item",
    "food_item",
    "task",
    "expense_draft",
    "itinerary_note",
  ]),
  title: z.string().trim().min(2).max(140),
  category: z.string().trim().max(40).optional(),
  quantity: z.coerce.number().int().min(1).max(999).optional(),
  amount: z.coerce.number().positive().max(10_000_000).optional(),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/)
    .optional(),
  payer_name: z.string().trim().min(1).max(80).optional(),
  description: z.string().trim().max(160).optional(),
  missing_fields: z.array(z.enum(["amount", "payer"])).optional(),
});

export type ParsedAiActionProposal = z.infer<typeof aiActionProposalSchema>;

/**
 * Extract an optional validated structured action proposal from an assistant response.
 * Strictly declarative — NEVER executes any database write automatically.
 */
export function parseActionProposal(text: string): {
  cleanText: string;
  proposal: ParsedAiActionProposal | null;
} {
  const match = text.match(/```outsee-action\s*([\s\S]*?)```/i);
  if (!match || !match[1]) {
    return { cleanText: text, proposal: null };
  }

  let proposal: ParsedAiActionProposal | null = null;
  try {
    const raw = JSON.parse(match[1].trim()) as Record<string, unknown>;
    const parsed = aiActionProposalSchema.safeParse(raw);
    if (parsed.success) {
      const data = parsed.data;
      if (data.action_type === "expense_draft") {
        const missing: ("amount" | "payer")[] = [];
        if (data.amount === undefined) missing.push("amount");
        if (!data.payer_name) missing.push("payer");
        proposal = {
          ...data,
          currency: data.currency ?? "INR",
          missing_fields: missing.length > 0 ? missing : undefined,
        };
      } else {
        proposal = data;
      }
    }
  } catch {
    proposal = null;
  }

  const cleanText = text.replace(match[0], "").trim();
  return { cleanText, proposal };
}
