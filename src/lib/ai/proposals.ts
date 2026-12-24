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
    const parsed = aiActionProposalSchema.safeParse(JSON.parse(match[1].trim()));
    if (parsed.success) {
      proposal = parsed.data;
    }
  } catch {
    proposal = null;
  }

  const cleanText = text.replace(match[0], "").trim();
  return { cleanText, proposal };
}
