import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowLeft,
  Backpack,
  Calendar,
  CheckSquare,
  ClipboardList,
  CloudSun,
  MapPin,
  MessageSquare,
  Users,
  Utensils,
  Wallet,
} from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getGroupAiSettings } from "@/features/ai/queries";
import { getOrCreateOutingConversationAction } from "@/features/chat/actions";
import { ChatRoom } from "@/features/chat/components/chat-room";
import { getConversationBundle } from "@/features/chat/queries";
import { formatMinorCurrency } from "@/features/expenses/calculations";
import { ExpensesPanel } from "@/features/expenses/components/expenses-panel";
import { getOutingExpensesData } from "@/features/expenses/queries";
import { MapTravelPanel } from "@/features/intelligence/components/map-travel-panel";
import { WeatherInsightsPanel } from "@/features/intelligence/components/weather-insights-panel";
import { generatePreparationInsights } from "@/features/intelligence/insights";
import { getDismissedInsightKeys, getOutingStops } from "@/features/intelligence/queries";
import { fetchOutingWeather } from "@/features/intelligence/weather";
import { getMyProfile } from "@/features/profile/queries";
import { isGroupAdmin } from "@/features/groups/permissions";
import { ActivityBadge, OutingStatusBadge } from "@/features/outings/components/activity-badge";
import { OutingForm } from "@/features/outings/components/outing-form";
import {
  OutingRsvpControls,
  OutingStatusActions,
} from "@/features/outings/components/outing-status-actions";
import { canEditOuting } from "@/features/outings/permissions";
import { getOutingDetail } from "@/features/outings/queries";
import { ChecklistsPanel } from "@/features/planning/components/checklists-panel";
import { EquipmentPanel } from "@/features/planning/components/equipment-panel";
import { FoodPanel } from "@/features/planning/components/food-panel";
import { TasksPanel } from "@/features/planning/components/tasks-panel";
import {
  getGroupMemberOptions,
  getOutingChecklists,
  getOutingEquipment,
  getOutingFoodItems,
  getOutingPlanningSummary,
  getOutingTasks,
} from "@/features/planning/queries";
import { getCurrentUser } from "@/lib/supabase/server";
import { cn, formatDateRange } from "@/lib/utils";

export const metadata = {
  title: "Outing",
};

const TABS = [
  { id: "overview", label: "Overview", icon: Users },
  { id: "map", label: "Map & Travel", icon: MapPin },
  { id: "weather", label: "Weather & Prep", icon: CloudSun },
  { id: "checklists", label: "Checklists", icon: CheckSquare },
  { id: "equipment", label: "Equipment", icon: Backpack },
  { id: "food", label: "Food", icon: Utensils },
  { id: "tasks", label: "Tasks", icon: ClipboardList },
  { id: "expenses", label: "Expenses", icon: Wallet },
  { id: "chat", label: "Chat", icon: MessageSquare },
] as const;

type OutingTab = (typeof TABS)[number]["id"];

function parseTab(raw: string | undefined): OutingTab {
  if (raw && TABS.some((t) => t.id === raw)) return raw as OutingTab;
  return "overview";
}

export default async function OutingDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ outingId: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const [{ outingId }, query] = await Promise.all([params, searchParams]);
  const activeTab = parseTab(query.tab);

  const [user, outing] = await Promise.all([getCurrentUser(), getOutingDetail(outingId)]);
  if (!user || !outing) {
    notFound();
  }

  const editable = canEditOuting(user.id, outing.createdBy, outing.myGroupRole);
  const admin = isGroupAdmin(outing.myGroupRole) || outing.createdBy === user.id;

  // Fetch strictly the active tab's data (keeps navigation fast and payloads minimal)
  const [
    summary,
    members,
    checklists,
    equipment,
    foodItems,
    tasks,
    expensesData,
    chatData,
    profile,
    groupAi,
    stops,
    weatherData,
    dismissedKeys,
  ] = await Promise.all([
    activeTab === "overview" ? getOutingPlanningSummary(outing.id) : Promise.resolve(null),
    activeTab !== "overview" &&
    activeTab !== "checklists" &&
    activeTab !== "chat" &&
    activeTab !== "map" &&
    activeTab !== "weather"
      ? getGroupMemberOptions(outing.groupId)
      : Promise.resolve([]),
    activeTab === "checklists" || activeTab === "weather"
      ? getOutingChecklists(outing.id)
      : Promise.resolve([]),
    activeTab === "equipment" || activeTab === "weather"
      ? getOutingEquipment(outing.id)
      : Promise.resolve([]),
    activeTab === "food" ? getOutingFoodItems(outing.id) : Promise.resolve([]),
    activeTab === "tasks" ? getOutingTasks(outing.id) : Promise.resolve([]),
    activeTab === "expenses"
      ? getGroupMemberOptions(outing.groupId).then((opts) =>
          getOutingExpensesData(
            outing.id,
            opts.map((m) => m.userId),
          ),
        )
      : Promise.resolve(null),
    activeTab === "chat"
      ? getOrCreateOutingConversationAction(outing.id).then((res) =>
          res.ok ? getConversationBundle(res.data.conversationId) : null,
        )
      : Promise.resolve(null),
    activeTab === "chat" ? getMyProfile() : Promise.resolve(null),
    activeTab === "chat" ? getGroupAiSettings(outing.groupId) : Promise.resolve(null),
    activeTab === "map" ? getOutingStops(outing.id) : Promise.resolve([]),
    activeTab === "weather" && outing.destinationLat != null && outing.destinationLng != null
      ? fetchOutingWeather({
          latitude: outing.destinationLat,
          longitude: outing.destinationLng,
          proposedDate: outing.proposedDate,
        })
      : Promise.resolve(null),
    activeTab === "weather" ? getDismissedInsightKeys(outing.id) : Promise.resolve([]),
  ]);

  const prepInsights =
    activeTab === "weather"
      ? generatePreparationInsights({
          activityType: outing.activityType,
          weatherDay: weatherData?.outingDay ?? null,
          existingChecklistLabels: checklists.flatMap((c) => c.items.map((i) => i.label)),
          existingEquipmentNames: equipment.map((e) => e.name),
          missingEssentialCount: equipment.filter(
            (e) => e.isEssential && !e.assignedTo && e.status === "needed",
          ).length,
          dismissedKeys: new Set(dismissedKeys),
        })
      : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm font-medium text-ink-muted">
        <Link href="/outings" className="inline-flex items-center gap-1.5 hover:text-ink">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Outings
        </Link>
        <span aria-hidden="true" className="text-border-strong">
          /
        </span>
        <Link href={`/groups/${outing.groupId}`} className="hover:text-accent">
          {outing.groupName}
        </Link>
      </div>

      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <ActivityBadge activityType={outing.activityType} />
          <OutingStatusBadge status={outing.status} />
        </div>

        <h1 className="text-2xl font-bold tracking-tight text-ink sm:text-3xl">{outing.title}</h1>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-sm text-ink-muted">
          <span className="inline-flex items-center gap-1.5">
            <Calendar className="h-4 w-4 text-ink-subtle" aria-hidden="true" />
            {formatDateRange(outing.proposedDate, outing.endDate)}
          </span>
          {outing.destinationName ? (
            <span className="inline-flex items-center gap-1.5">
              <MapPin className="h-4 w-4 text-ink-subtle" aria-hidden="true" />
              {outing.destinationName}
            </span>
          ) : null}
          <Link
            href={`/groups/${outing.groupId}`}
            className="inline-flex items-center gap-1.5 hover:text-accent"
          >
            <Users className="h-4 w-4 text-ink-subtle" aria-hidden="true" />
            {outing.groupName}
          </Link>
        </div>

        {outing.description ? (
          <p className="max-w-2xl whitespace-pre-line text-sm leading-relaxed text-ink-muted">
            {outing.description}
          </p>
        ) : null}
      </header>

      {/* URL-driven lightweight planning hub tabs */}
      <nav
        aria-label="Outing planning sections"
        className="-mx-4 flex gap-1 overflow-x-auto border-b border-border px-4 md:mx-0 md:px-0"
      >
        {TABS.map(({ id, label, icon: Icon }) => {
          const active = activeTab === id;
          return (
            <Link
              key={id}
              href={id === "overview" ? `/outings/${outing.id}` : `/outings/${outing.id}?tab=${id}`}
              prefetch
              aria-current={active ? "page" : undefined}
              className={cn(
                "inline-flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm font-medium transition-colors duration-100",
                active
                  ? "border-accent text-accent"
                  : "border-transparent text-ink-muted hover:text-ink",
              )}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              <span>{label}</span>
            </Link>
          );
        })}
      </nav>

      {/* Active tab content */}
      {activeTab === "overview" && summary ? (
        <div className="space-y-6">
          {/* Planning summary strip */}
          <section
            aria-label="Preparation progress"
            className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5"
          >
            <Link href={`/outings/${outing.id}?tab=checklists`} className="block">
              <Card className="h-full p-4 transition-colors hover:border-border-strong">
                <p className="text-xs text-ink-muted">Checklists</p>
                <p className="mt-1 text-lg font-bold text-ink">
                  {summary.checklistDone}/{summary.checklistTotal}
                </p>
              </Card>
            </Link>
            <Link href={`/outings/${outing.id}?tab=equipment`} className="block">
              <Card className="h-full p-4 transition-colors hover:border-border-strong">
                <p className="text-xs text-ink-muted">Equipment packed</p>
                <p className="mt-1 text-lg font-bold text-ink">
                  {summary.equipmentPacked}/{summary.equipmentTotal}
                </p>
                {summary.equipmentMissingEssential > 0 ? (
                  <p className="text-[11px] font-medium text-warm">
                    {summary.equipmentMissingEssential} essential unassigned
                  </p>
                ) : null}
              </Card>
            </Link>
            <Link href={`/outings/${outing.id}?tab=food`} className="block">
              <Card className="h-full p-4 transition-colors hover:border-border-strong">
                <p className="text-xs text-ink-muted">Food &amp; supplies</p>
                <p className="mt-1 text-lg font-bold text-ink">
                  {summary.foodDone}/{summary.foodTotal}
                </p>
              </Card>
            </Link>
            <Link href={`/outings/${outing.id}?tab=tasks`} className="block">
              <Card className="h-full p-4 transition-colors hover:border-border-strong">
                <p className="text-xs text-ink-muted">Tasks done</p>
                <p className="mt-1 text-lg font-bold text-ink">
                  {summary.tasksDone}/{summary.tasksTotal}
                </p>
              </Card>
            </Link>
            <Link href={`/outings/${outing.id}?tab=expenses`} className="block">
              <Card className="h-full p-4 transition-colors hover:border-border-strong">
                <p className="text-xs text-ink-muted">Total expenses</p>
                <p className="mt-1 text-lg font-bold text-accent">
                  {formatMinorCurrency(summary.totalExpensesMinor, summary.currencyCode)}
                </p>
              </Card>
            </Link>
          </section>

          <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
            <div className="space-y-5">
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">Your attendance</CardTitle>
                  <CardDescription className="text-xs">
                    Let the crew know if you&apos;re in.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <OutingRsvpControls outingId={outing.id} currentRsvp={outing.myRsvp} />
                </CardContent>
              </Card>

              {editable ? (
                <>
                  <Card>
                    <CardHeader className="pb-2">
                      <CardTitle className="text-sm">Outing status</CardTitle>
                      <CardDescription className="text-xs">
                        Confirm, cancel, or archive this outing for the group.
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      <OutingStatusActions outingId={outing.id} status={outing.status} />
                    </CardContent>
                  </Card>

                  <Card>
                    <CardHeader>
                      <CardTitle className="text-sm">Edit outing details</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <OutingForm
                        mode="edit"
                        outing={{
                          id: outing.id,
                          title: outing.title,
                          description: outing.description,
                          activityType: outing.activityType,
                          proposedDate: outing.proposedDate,
                          endDate: outing.endDate,
                          destinationName: outing.destinationName,
                        }}
                        cancelHref={`/groups/${outing.groupId}`}
                      />
                    </CardContent>
                  </Card>
                </>
              ) : null}
            </div>

            <section aria-labelledby="participants-heading" className="space-y-3">
              <h2 id="participants-heading" className="text-base font-semibold text-ink">
                Participants ({outing.participants.length})
              </h2>

              {outing.participants.length === 0 ? (
                <Card className="p-5 text-sm text-ink-muted">
                  No responses yet. Set your RSVP to kick things off.
                </Card>
              ) : (
                <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
                  {outing.participants.map((person) => (
                    <li
                      key={person.id}
                      className="flex items-center justify-between gap-3 px-4 py-3"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <Avatar src={person.avatarUrl} name={person.displayName} size="sm" />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-ink">
                            {person.displayName}
                          </p>
                          <p className="text-xs text-ink-muted capitalize">{person.role}</p>
                        </div>
                      </div>
                      <Badge
                        variant={
                          person.rsvpStatus === "going"
                            ? "accent"
                            : person.rsvpStatus === "maybe"
                              ? "warm"
                              : "outline"
                        }
                      >
                        {person.rsvpStatus === "going"
                          ? "Going"
                          : person.rsvpStatus === "maybe"
                            ? "Maybe"
                            : "Declined"}
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      ) : null}

      {activeTab === "map" ? (
        <MapTravelPanel
          outingId={outing.id}
          destinationName={outing.destinationName}
          destinationLat={outing.destinationLat ?? null}
          destinationLng={outing.destinationLng ?? null}
          stops={stops}
          canEditDestination={editable}
          currentUserId={user.id}
          isAdmin={admin}
        />
      ) : null}

      {activeTab === "weather" ? (
        <WeatherInsightsPanel
          outingId={outing.id}
          hasCoordinates={outing.destinationLat != null && outing.destinationLng != null}
          latitude={outing.destinationLat ?? null}
          longitude={outing.destinationLng ?? null}
          proposedDate={outing.proposedDate}
          initialWeather={weatherData}
          insights={prepInsights}
          dismissedCount={dismissedKeys.length}
        />
      ) : null}

      {activeTab === "checklists" ? (
        <ChecklistsPanel
          outingId={outing.id}
          activityType={outing.activityType}
          checklists={checklists}
        />
      ) : null}

      {activeTab === "equipment" ? (
        <EquipmentPanel outingId={outing.id} items={equipment} members={members} />
      ) : null}

      {activeTab === "food" ? (
        <FoodPanel outingId={outing.id} items={foodItems} members={members} />
      ) : null}

      {activeTab === "tasks" ? (
        <TasksPanel
          outingId={outing.id}
          tasks={tasks}
          members={members}
          currentUserId={user.id}
          isAdmin={admin}
        />
      ) : null}

      {activeTab === "expenses" && expensesData ? (
        <ExpensesPanel
          outingId={outing.id}
          data={expensesData}
          members={members}
          currentUserId={user.id}
          isAdmin={admin}
        />
      ) : null}

      {activeTab === "chat" ? (
        chatData ? (
          <ChatRoom
            initial={chatData}
            currentUserId={user.id}
            currentUserName={profile?.display_name ?? "Member"}
            outingId={outing.id}
            aiEnabledInChat={groupAi?.enabledInChat ?? true}
          />
        ) : (
          <Card className="p-6 text-center text-sm text-ink-muted">
            Chat is not available right now. Verify Phase 4 migrations have been applied.
          </Card>
        )
      ) : null}
    </div>
  );
}
