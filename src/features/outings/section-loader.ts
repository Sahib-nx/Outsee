import { getGroupAiSettings } from "@/features/ai/queries";
import { getOrCreateOutingConversationAction } from "@/features/chat/actions";
import { getConversationBundle } from "@/features/chat/queries";
import { getOutingExpensesWithMembers } from "@/features/expenses/queries";
import { getDismissedInsightKeys, getOutingStops } from "@/features/intelligence/queries";
import { fetchOutingWeather } from "@/features/intelligence/weather";
import type { OutingDetail } from "@/features/outings/queries";
import {
  derivePlanningSummary,
  type OutingSectionCacheData,
} from "@/features/outings/section-types";
import type { OutingTabId } from "@/features/outings/tabs";
import {
  getGroupMemberOptions,
  getOutingChecklists,
  getOutingEquipment,
  getOutingFoodItems,
  getOutingPlanningSummary,
  getOutingTasks,
} from "@/features/planning/queries";
import { getMyProfile } from "@/features/profile/queries";

export type OutingSectionRequest = OutingTabId | "bundle";

/**
 * Shared server-side loader for both initial SSR rendering (`page.tsx`) and
 * lightweight client tab fetches (`/api/outings/[outingId]/section`).
 * Always runs inside an authenticated, membership-verified outing context.
 */
export async function loadOutingSectionData(
  outing: Pick<
    OutingDetail,
    "id" | "groupId" | "destinationLat" | "destinationLng" | "proposedDate"
  >,
  section: OutingSectionRequest,
): Promise<OutingSectionCacheData> {
  if (section === "bundle") {
    // Load ALL lightweight DB planning sections in one single parallel batch.
    // Deliberately excludes Open-Meteo (slow external API), Chat (created on demand), and Leaflet.
    const [checklists, equipment, foodItems, tasks, expensesBundle, stops, dismissedKeys] =
      await Promise.all([
        getOutingChecklists(outing.id),
        getOutingEquipment(outing.id),
        getOutingFoodItems(outing.id),
        getOutingTasks(outing.id),
        getOutingExpensesWithMembers(outing.id, outing.groupId),
        getOutingStops(outing.id),
        getDismissedInsightKeys(outing.id),
      ]);

    const summary = derivePlanningSummary({
      checklists,
      equipment,
      foodItems,
      tasks,
      expensesData: expensesBundle.expensesData,
    });

    return {
      summary,
      members: expensesBundle.members,
      checklists,
      equipment,
      foodItems,
      tasks,
      expensesData: expensesBundle.expensesData,
      stops,
      dismissedKeys,
    };
  }

  switch (section) {
    case "overview":
      return { summary: await getOutingPlanningSummary(outing.id) };

    case "checklists":
      return { checklists: await getOutingChecklists(outing.id) };

    case "equipment": {
      const [equipment, members] = await Promise.all([
        getOutingEquipment(outing.id),
        getGroupMemberOptions(outing.groupId),
      ]);
      return { equipment, members };
    }

    case "food": {
      const [foodItems, members] = await Promise.all([
        getOutingFoodItems(outing.id),
        getGroupMemberOptions(outing.groupId),
      ]);
      return { foodItems, members };
    }

    case "tasks": {
      const [tasks, members] = await Promise.all([
        getOutingTasks(outing.id),
        getGroupMemberOptions(outing.groupId),
      ]);
      return { tasks, members };
    }

    case "expenses": {
      const { members, expensesData } = await getOutingExpensesWithMembers(
        outing.id,
        outing.groupId,
      );
      return { members, expensesData };
    }

    case "map":
      return { stops: await getOutingStops(outing.id) };

    case "weather": {
      const [weatherData, checklists, equipment, dismissedKeys] = await Promise.all([
        outing.destinationLat != null && outing.destinationLng != null
          ? fetchOutingWeather({
              latitude: outing.destinationLat,
              longitude: outing.destinationLng,
              proposedDate: outing.proposedDate,
            })
          : Promise.resolve(null),
        getOutingChecklists(outing.id),
        getOutingEquipment(outing.id),
        getDismissedInsightKeys(outing.id),
      ]);
      return { weatherData, checklists, equipment, dismissedKeys };
    }

    case "chat": {
      const [convRes, profile, groupAi] = await Promise.all([
        getOrCreateOutingConversationAction(outing.id),
        getMyProfile(),
        getGroupAiSettings(outing.groupId),
      ]);
      const chatData = convRes.ok ? await getConversationBundle(convRes.data.conversationId) : null;
      return {
        chat: {
          chatData,
          currentUserName: profile?.display_name ?? "Member",
          aiEnabledInChat: groupAi?.enabledInChat ?? true,
        },
      };
    }
  }
}
