import type { ExpenseCategory, MessageActionType } from "@/types/database";

export interface ExpenseDraftDetails {
  description: string;
  amount: string | null;
  currencyCode: string;
  category: ExpenseCategory;
  /** "sender" when message says "I paid/bought/spent", raw name when "<Name> paid", null when ambiguous (e.g. "We spent"). */
  payerHint: "sender" | string | null;
  missingFields: ("amount" | "payer")[];
}

export interface ActionSuggestion {
  actionType: MessageActionType;
  label: string;
  suggestedTitle: string;
  detectedAmount?: string;
  expenseDraft?: ExpenseDraftDetails;
}

function inferExpenseCategory(lower: string): ExpenseCategory {
  if (
    /\b(food|snack|snacks|lunch|dinner|breakfast|meal|meals|tea|coffee|water|drinks?|grocer|ration)\b/.test(
      lower,
    )
  ) {
    return "food";
  }
  if (
    /\b(fuel|petrol|diesel|gas|cab|taxi|uber|ola|bus|train|flight|transport|toll|parking|jeep|auto|car)\b/.test(
      lower,
    )
  ) {
    return "transport";
  }
  if (
    /\b(tent|gear|equipment|sleeping bag|stove|lantern|rope|mat|shoes|boots|torch|headlamp)\b/.test(
      lower,
    )
  ) {
    return "gear";
  }
  if (
    /\b(hotel|stay|homestay|hostel|camp|campsite|room|lodge|villa|airbnb|booking)\b/.test(lower)
  ) {
    return "stay";
  }
  if (/\b(permit|permits|entry|ticket|tickets|fee|fees|pass)\b/.test(lower)) {
    return "permits";
  }
  if (/\b(guide|rafting|kayak|activity|activities|tour|safari|zip)\b/.test(lower)) {
    return "activities";
  }
  return "other";
}

function extractExpenseDescription(text: string): string {
  // Pattern 1: "I/We/<Name> bought/paid/spent <item> for ₹500"
  const boughtFor = text.match(
    /\b(?:bought|purchased|got|ordered)\s+(?:the\s+|some\s+)?(.+?)\s+for\s+(?:₹|rs\.?|inr|\$)?\s*\d/i,
  );
  if (boughtFor?.[1]) {
    const clean = boughtFor[1].replace(/[.!?]+$/, "").trim();
    if (clean.length >= 2) return clean.charAt(0).toUpperCase() + clean.slice(1, 120);
  }

  // Pattern 2: "paid ₹1,200 for <item>" / "spent ₹350 on <item>"
  const forOrOn = text.match(/\b(?:for|on)\s+(?:the\s+)?([^.!?]{2,100})/i);
  if (forOrOn?.[1]) {
    const clean = forOrOn[1]
      .replace(/(?:₹|rs\.?|inr|\$)\s*\d[\d,]*(?:\.\d{1,2})?/gi, "")
      .replace(/[.!?]+$/, "")
      .trim();
    if (clean.length >= 2) return clean.charAt(0).toUpperCase() + clean.slice(1, 120);
  }

  // Fallback: strip leading payer/verb phrase & amount
  const fallback = text
    .replace(/^[a-z][a-z\s]{0,20}\b(?:paid|spent|bought|purchased)\b/i, "")
    .replace(/(?:₹|rs\.?|inr|\$)\s*\d[\d,]*(?:\.\d{1,2})?/gi, "")
    .replace(/\b(?:for|on)\b/gi, " ")
    .replace(/\s{2,}/g, " ")
    .replace(/[.!?,]+$/, "")
    .trim();
  if (fallback.length >= 2) {
    return fallback.charAt(0).toUpperCase() + fallback.slice(1, 120);
  }
  return text.slice(0, 100);
}

/**
 * Pure deterministic message-to-action suggestion engine (zero AI calls).
 * Suggests a likely outing action; user must ALWAYS confirm explicitly.
 * Never invents missing expense amounts or payers, and never creates transactions automatically.
 */
export function suggestActionFromMessage(
  rawText: string | null | undefined,
): ActionSuggestion | null {
  if (!rawText) return null;
  const text = rawText.trim();
  if (text.length < 4) return null;
  const lower = text.toLowerCase();

  // Expense draft detection — handles comma-separated amounts ("₹1,200", "Rs. 2,000.50")
  const currencyMatch = text.match(/(?:₹|rs\.?|inr|\$)\s*(\d[\d,]*(?:\.\d{1,2})?)/i);
  const verbAmountMatch =
    !currencyMatch &&
    /\b(?:paid|spent|bought|bill|cost)\b/i.test(lower) &&
    text.match(/\b(?:paid|spent|for|cost|bill)\s+(\d[\d,]*(?:\.\d{1,2})?)\b/i);
  const hasExpenseVerb = /\b(paid|spent|bought|expense|bill|booked for|split)\b/i.test(lower);

  if (currencyMatch || verbAmountMatch || hasExpenseVerb) {
    const rawNum = (currencyMatch?.[1] ?? (verbAmountMatch ? verbAmountMatch[1] : null))?.replace(
      /,/g,
      "",
    );
    const parsedNum = rawNum ? Number(rawNum) : NaN;
    const validAmount = Number.isFinite(parsedNum) && parsedNum > 0 ? rawNum! : null;

    // Payer hint — NEVER invent a payer when ambiguous ("We spent ₹2,000 on transport")
    let payerHint: "sender" | string | null = null;
    if (/^\s*i(?:'m|'ve)?\s+(?:paid|spent|bought|purchased|covered)\b/i.test(text)) {
      payerHint = "sender";
    } else if (/^\s*we\s+(?:paid|spent|bought|purchased)\b/i.test(text)) {
      payerHint = null;
    } else {
      const namedPayer = text.match(
        /^\s*([A-Z][a-zA-Z]{1,24})\s+(?:paid|spent|bought|purchased|covered)\b/,
      );
      if (namedPayer?.[1] && !/^(I|We|Someone|Anyone|Everyone|They|He|She)$/i.test(namedPayer[1])) {
        payerHint = namedPayer[1];
      }
    }

    const missingFields: ("amount" | "payer")[] = [];
    if (!validAmount) missingFields.push("amount");
    if (!payerHint) missingFields.push("payer");

    const description = extractExpenseDescription(text);
    const category = inferExpenseCategory(lower);
    const currencyCode = text.includes("$") ? "USD" : "INR";

    return {
      actionType: "expense_draft",
      label: "Draft expense",
      suggestedTitle: description,
      detectedAmount: validAmount ?? undefined,
      expenseDraft: {
        description,
        amount: validAmount,
        currencyCode,
        category,
        payerHint,
        missingFields,
      },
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
