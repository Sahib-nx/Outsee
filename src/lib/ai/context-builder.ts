import { formatMinorCurrency } from "@/features/expenses/calculations";
import { getOutingExpensesData } from "@/features/expenses/queries";
import {
  getGroupMemberOptions,
  getOutingChecklists,
  getOutingEquipment,
  getOutingFoodItems,
  getOutingTasks,
} from "@/features/planning/queries";
import { createClient } from "@/lib/supabase/server";
import { isValidUuid } from "@/lib/utils";

/**
 * Builds a bounded, permission-checked context snippet strictly under the
 * requesting user's RLS session. Never dumps full tables or unauthorized records.
 */
export async function buildScopedOutingContext(params: {
  outingId?: string | null;
  conversationId?: string | null;
}): Promise<string> {
  const supabase = await createClient();
  const sections: string[] = [];

  if (params.outingId && isValidUuid(params.outingId)) {
    const { data: outing } = await supabase
      .from("outings")
      .select(
        "id, group_id, title, activity_type, status, proposed_date, end_date, destination_name",
      )
      .eq("id", params.outingId)
      .maybeSingle();

    if (outing) {
      sections.push(
        `Outing: ${outing.title} (${outing.activity_type}, status: ${outing.status}, date: ${outing.proposed_date ?? "TBD"}${outing.destination_name ? `, destination: ${outing.destination_name}` : ""})`,
      );

      const members = await getGroupMemberOptions(outing.group_id);
      const memberName = (id: string) =>
        members.find((m) => m.userId === id)?.displayName ?? "Member";

      const [checklists, equipment, food, tasks, expensesData] = await Promise.all([
        getOutingChecklists(outing.id),
        getOutingEquipment(outing.id),
        getOutingFoodItems(outing.id),
        getOutingTasks(outing.id),
        getOutingExpensesData(
          outing.id,
          members.map((m) => m.userId),
        ),
      ]);

      const checkTotal = checklists.reduce((s, c) => s + c.items.length, 0);
      const checkDone = checklists.reduce(
        (s, c) => s + c.items.filter((i) => i.isCompleted).length,
        0,
      );
      if (checkTotal > 0) sections.push(`Checklists: ${checkDone}/${checkTotal} done.`);

      const missingEq = equipment
        .filter((e) => e.isEssential && !e.assignedTo)
        .slice(0, 8)
        .map((e) => e.name);
      if (equipment.length > 0) {
        sections.push(
          `Equipment: ${equipment.length} items${missingEq.length ? `; unassigned essentials: ${missingEq.join(", ")}` : ""}.`,
        );
      }

      if (food.length > 0) {
        const bought = food.filter((f) => f.isPurchased).length;
        sections.push(`Food/Supplies: ${bought}/${food.length} purchased.`);
      }

      const openTasks = tasks
        .filter((t) => t.status !== "completed")
        .slice(0, 8)
        .map((t) => `${t.title} (${t.status})`);
      if (tasks.length > 0) {
        sections.push(
          `Tasks: ${tasks.length - openTasks.length}/${tasks.length} completed${openTasks.length ? `; open: ${openTasks.join("; ")}` : ""}.`,
        );
      }

      if (expensesData.expenses.length > 0) {
        const cur = expensesData.currencyCode;
        const balances = expensesData.summary.perMember
          .map(
            (m) =>
              `${memberName(m.userId)}: paid ${formatMinorCurrency(m.paidMinor, cur)}, share ${formatMinorCurrency(m.shareMinor, cur)}, net ${formatMinorCurrency(m.balanceMinor, cur)}`,
          )
          .slice(0, 10)
          .join(" | ");
        const settlements = expensesData.summary.suggestedSettlements
          .slice(0, 6)
          .map(
            (s) =>
              `${memberName(s.fromUserId)} pays ${memberName(s.toUserId)} ${formatMinorCurrency(s.amountMinor, cur)}`,
          )
          .join("; ");
        sections.push(
          `Deterministic Budget (use ONLY these figures): Total ${formatMinorCurrency(expensesData.summary.totalExpensesMinor, cur)}. Balances: ${balances}.${settlements ? ` Suggested settlements: ${settlements}.` : ""}`,
        );
      }
    }
  }

  if (params.conversationId && isValidUuid(params.conversationId)) {
    const { data: recentMsgs } = await supabase
      .from("messages")
      .select("body, kind, created_at, profiles!messages_sender_id_fkey(display_name)")
      .eq("conversation_id", params.conversationId)
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(15);

    if (recentMsgs && recentMsgs.length > 0) {
      const lines = [...recentMsgs].reverse().map((m) => {
        const name =
          (m.profiles as unknown as { display_name: string } | null)?.display_name ?? "Member";
        const content = m.body ? m.body.slice(0, 220) : `[${m.kind}]`;
        return `${name}: ${content}`;
      });
      sections.push("Recent chat messages:", ...lines);
    }
  }

  return sections.join("\n").slice(0, 4500);
}
