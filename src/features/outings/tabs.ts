export const OUTING_TAB_IDS = [
  "overview",
  "chat",
  "map",
  "weather",
  "checklists",
  "equipment",
  "food",
  "tasks",
  "expenses",
] as const;

export type OutingTabId = (typeof OUTING_TAB_IDS)[number];

export function parseOutingTab(raw: string | undefined): OutingTabId {
  if (raw && (OUTING_TAB_IDS as readonly string[]).includes(raw)) {
    return raw as OutingTabId;
  }
  return "overview";
}
