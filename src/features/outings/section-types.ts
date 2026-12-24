import type { OutingExpensesData } from "@/features/expenses/queries";
import type { OutingStopView } from "@/features/intelligence/queries";
import type { OutingWeatherResult } from "@/features/intelligence/weather";
import type { ConversationBundle } from "@/features/chat/queries";
import type {
  ChecklistView,
  EquipmentView,
  FoodItemView,
  PlanningMemberOption,
  PlanningSummaryCounts,
  TaskView,
} from "@/features/planning/queries";

export interface OutingChatPayload {
  chatData: ConversationBundle | null;
  currentUserName: string;
  aiEnabledInChat: boolean;
}

export interface OutingWeatherPayload {
  weatherData: OutingWeatherResult | null;
  dismissedKeys: string[];
}

export interface OutingSectionCacheData {
  summary?: PlanningSummaryCounts;
  members?: PlanningMemberOption[];
  checklists?: ChecklistView[];
  equipment?: EquipmentView[];
  foodItems?: FoodItemView[];
  tasks?: TaskView[];
  expensesData?: OutingExpensesData;
  stops?: OutingStopView[];
  dismissedKeys?: string[];
  weatherData?: OutingWeatherResult | null;
  chat?: OutingChatPayload;
}

export function derivePlanningSummary(parts: {
  checklists: ChecklistView[];
  equipment: EquipmentView[];
  foodItems: FoodItemView[];
  tasks: TaskView[];
  expensesData: OutingExpensesData;
}): PlanningSummaryCounts {
  const checklistItems = parts.checklists.flatMap((c) => c.items);
  return {
    checklistTotal: checklistItems.length,
    checklistDone: checklistItems.filter((i) => i.isCompleted).length,
    equipmentTotal: parts.equipment.length,
    equipmentPacked: parts.equipment.filter((i) => i.status === "packed").length,
    equipmentMissingEssential: parts.equipment.filter(
      (i) => i.isEssential && !i.assignedTo && i.status === "needed",
    ).length,
    foodTotal: parts.foodItems.length,
    foodDone: parts.foodItems.filter((i) => i.isPurchased).length,
    tasksTotal: parts.tasks.length,
    tasksDone: parts.tasks.filter((i) => i.status === "completed").length,
    totalExpensesMinor: parts.expensesData.summary.totalExpensesMinor,
    currencyCode: parts.expensesData.currencyCode,
  };
}
