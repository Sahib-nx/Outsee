import type { MessageActionType } from "@/types/database";

export interface ActionSuggestion {
  actionType: MessageActionType;
  label: string;
  suggestedTitle: string;
  detectedAmount?: string;
}

/**
 * Pure deterministic message-to-action suggestion engine (zero AI calls).
 * Suggests a likely outing action; user must ALWAYS confirm explicitly.
 * Never creates financial transactions automatically.
 */
export function suggestActionFromMessage(
  rawText: string | null | undefined,
): ActionSuggestion | null {
  if (!rawText) return null;
  const text = rawText.trim();
  if (text.length < 4) return null;
  const lower = text.toLowerCase();

  // Expense draft detection (e.g., "I paid ₹500 for snacks" / "spent 1200 on fuel")
  const amountMatch = text.match(/(?:₹|rs\.?|inr|\$)\s*(\d+(?:\.\d{1,2})?)/i);
  if (amountMatch || /\b(paid|spent|expense|bill|booked for|split)\b/i.test(lower)) {
    return {
      actionType: "expense_draft",
      label: "Draft expense",
      suggestedTitle: text.slice(0, 100),
      detectedAmount: amountMatch?.[1],
    };
  }

  // Equipment detection ("I'll bring the tent", "packing stove")
  if (
    /\b(i['’]?ll bring|bring the|bringing|tent|sleeping bag|stove|lantern|power bank|rope|mat)\b/i.test(
      lower,
    )
  ) {
    return {
      actionType: "equipment_item",
      label: "Add equipment",
      suggestedTitle: text
        .replace(/^(i['’]?ll bring( the)?|bringing( the)?)\s+/i, "")
        .slice(0, 100),
    };
  }

  // Food / supplies detection
  if (/\b(water|snacks|food|breakfast|lunch|dinner|drinks|tea|coffee|ors|ice)\b/i.test(lower)) {
    return {
      actionType: "food_item",
      label: "Add food / supply",
      suggestedTitle: text.slice(0, 100),
    };
  }

  // Checklist detection
  if (
    /\b(first[- ]?aid|kit|id proof|permit|raincoat|poncho|headlamp|sunscreen|don['’]?t forget|remember to pack)\b/i.test(
      lower,
    )
  ) {
    return {
      actionType: "checklist_item",
      label: "Add checklist item",
      suggestedTitle: text.slice(0, 100),
    };
  }

  // Schedule / task detection
  if (
    /\b(meet at|start at|leave at|\d{1,2}\s*(?:am|pm)|call|book|confirm|buy|check|pickup|pick up)\b/i.test(
      lower,
    )
  ) {
    return {
      actionType: "task",
      label: "Create task",
      suggestedTitle: text.slice(0, 100),
    };
  }

  return null;
}
