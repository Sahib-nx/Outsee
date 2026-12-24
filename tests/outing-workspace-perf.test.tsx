import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

const { mockGetCurrentUser, mockGetOutingDetail, mockLoadOutingSectionData } = vi.hoisted(() => ({
  mockGetCurrentUser: vi.fn(),
  mockGetOutingDetail: vi.fn(),
  mockLoadOutingSectionData: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/outings/11111111-1111-4111-8111-111111111111",
}));

vi.mock("@/lib/supabase/server", () => ({
  getCurrentUser: mockGetCurrentUser,
}));

vi.mock("@/features/outings/queries", () => ({
  getOutingDetail: mockGetOutingDetail,
}));

vi.mock("@/features/outings/section-loader", () => ({
  loadOutingSectionData: mockLoadOutingSectionData,
}));

vi.mock("@/features/planning/components/checklists-panel", () => ({
  ChecklistsPanel: ({ checklists }: { checklists: { title: string }[] }) => (
    <div>
      <span>Checklists Loaded: {checklists.map((c) => c.title).join(",")}</span>
      <input aria-label="Checklist draft input" defaultValue="" />
    </div>
  ),
}));
vi.mock("@/features/planning/components/equipment-panel", () => ({
  EquipmentPanel: ({ items }: { items: { name: string }[] }) => (
    <div>Equipment Loaded: {items.map((i) => i.name).join(",")}</div>
  ),
}));
vi.mock("@/features/planning/components/food-panel", () => ({
  FoodPanel: ({ items }: { items: { name: string }[] }) => (
    <div>Food Loaded: {items.map((i) => i.name).join(",")}</div>
  ),
}));
vi.mock("@/features/planning/components/tasks-panel", () => ({
  TasksPanel: ({ tasks }: { tasks: { title: string }[] }) => (
    <div>Tasks Loaded: {tasks.map((t) => t.title).join(",")}</div>
  ),
}));
vi.mock("@/features/expenses/components/expenses-panel", () => ({
  ExpensesPanel: () => <div>Desktop Expenses Loaded</div>,
}));
vi.mock("@/features/expenses/components/mobile-money-panel", () => ({
  MobileMoneyPanel: () => <div>Mobile Expenses Loaded</div>,
}));
vi.mock("@/features/intelligence/components/map-travel-panel", () => ({
  MapTravelPanel: ({ stops }: { stops: { label: string }[] }) => (
    <div>Map Loaded: {stops.map((s) => s.label).join(",")}</div>
  ),
}));
vi.mock("@/features/intelligence/components/weather-insights-panel", () => ({
  WeatherInsightsPanel: ({
    initialWeather,
  }: {
    initialWeather: { current?: { temperatureC: number } } | null;
  }) => (
    <div>
      Weather Loaded:{" "}
      {initialWeather?.current ? `${initialWeather.current.temperatureC}C` : "pending"}
    </div>
  ),
}));
vi.mock("@/features/chat/components/chat-room", () => ({
  ChatRoom: ({ initial }: { initial: { title: string } }) => (
    <div>Chat Loaded: {initial.title}</div>
  ),
}));

import { GET } from "@/app/api/outings/[outingId]/section/route";
import { OutingWorkspace } from "@/features/outings/components/outing-workspace";
import { derivePlanningSummary } from "@/features/outings/section-types";
import type { OutingDetail } from "@/features/outings/queries";

const OUTING_ID = "11111111-1111-4111-8111-111111111111";
const GROUP_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "33333333-3333-4333-8333-333333333333";

const baseOuting: OutingDetail = {
  id: OUTING_ID,
  groupId: GROUP_ID,
  groupName: "Ridge Crew",
  createdBy: USER_ID,
  title: "Triund Trek",
  description: "Weekend hike",
  activityType: "trekking",
  status: "planned",
  proposedDate: "2026-12-27",
  endDate: null,
  destinationName: "Triund",
  destinationLat: 32.257,
  destinationLng: 76.335,
  cancelledAt: null,
  archivedAt: null,
  createdAt: "2026-12-20T00:00:00Z",
  updatedAt: "2026-12-20T00:00:00Z",
  myGroupRole: "owner",
  myRsvp: "going",
  participants: [],
};

const bundlePayload = {
  summary: {
    checklistDone: 1,
    checklistTotal: 2,
    equipmentPacked: 1,
    equipmentTotal: 1,
    equipmentMissingEssential: 0,
    foodDone: 0,
    foodTotal: 1,
    tasksDone: 0,
    tasksTotal: 1,
    totalExpensesMinor: 50000,
    currencyCode: "INR",
  },
  members: [{ userId: USER_ID, displayName: "Aarav", avatarUrl: null }],
  checklists: [
    {
      id: "cl-1",
      title: "Trail Essentials",
      description: null,
      sourceTemplate: null,
      items: [
        {
          id: "ci-1",
          label: "Water",
          category: "essentials",
          isCompleted: true,
          completedByName: "Aarav",
          completedAt: null,
        },
      ],
    },
  ],
  equipment: [
    {
      id: "eq-1",
      name: "Tent",
      quantity: 1,
      unit: null,
      scope: "shared",
      status: "packed",
      isEssential: true,
      assignedTo: USER_ID,
      assigneeName: "Aarav",
      notes: null,
    },
  ],
  foodItems: [
    {
      id: "fd-1",
      name: "Trail mix",
      category: "snacks",
      quantityLabel: "2 packs",
      dietaryNotes: null,
      assignedTo: USER_ID,
      assigneeName: "Aarav",
      isPurchased: false,
      purchasedByName: null,
    },
  ],
  tasks: [
    {
      id: "tk-1",
      title: "Book cab",
      description: null,
      priority: "high",
      status: "pending",
      dueDate: null,
      createdBy: USER_ID,
      assignees: [],
    },
  ],
  expensesData: {
    expenses: [],
    settlements: [],
    currencyCode: "INR",
    summary: {
      totalExpensesMinor: 50000,
      balances: [],
      suggestedSettlements: [],
    },
  },
  stops: [
    {
      id: "st-1",
      outingId: OUTING_ID,
      label: "Gallu Temple Trailhead",
      stopType: "trailhead",
      address: null,
      latitude: 32.24,
      longitude: 76.32,
      sortOrder: 0,
      notes: null,
      createdBy: USER_ID,
    },
  ],
  dismissedKeys: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState(null, "", `/outings/${OUTING_ID}`);
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation((q: string) => ({
      matches: q.includes("min-width: 768px"),
      media: q,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("derivePlanningSummary", () => {
  it("computes overview counters deterministically with zero extra DB queries", () => {
    const summary = derivePlanningSummary({
      checklists: bundlePayload.checklists as never,
      equipment: bundlePayload.equipment as never,
      foodItems: bundlePayload.foodItems as never,
      tasks: bundlePayload.tasks as never,
      expensesData: bundlePayload.expensesData as never,
    });
    expect(summary).toEqual({
      checklistDone: 1,
      checklistTotal: 1,
      equipmentPacked: 1,
      equipmentTotal: 1,
      equipmentMissingEssential: 0,
      foodDone: 0,
      foodTotal: 1,
      tasksDone: 0,
      tasksTotal: 1,
      totalExpensesMinor: 50000,
      currencyCode: "INR",
    });
  });
});

describe("OutingWorkspace instant cached tab switching & keep-alive state", () => {
  it("prefetches lightweight DB bundle once, switches tabs with zero extra requests, and preserves mounted input state", async () => {
    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes("tab=bundle")) {
        return { ok: true, json: async () => ({ tab: "bundle", data: bundlePayload }) };
      }
      if (url.includes("tab=weather")) {
        return {
          ok: true,
          json: async () => ({
            tab: "weather",
            data: { weatherData: { current: { temperatureC: 18 } } },
          }),
        };
      }
      if (url.includes("tab=chat")) {
        return {
          ok: true,
          json: async () => ({
            tab: "chat",
            data: {
              chat: {
                chatData: {
                  conversationId: "conv-1",
                  title: "Triund Chat",
                  messages: [],
                  hasMore: false,
                  oldestCursor: null,
                  unreadCount: 0,
                },
                currentUserName: "Aarav",
                aiEnabledInChat: true,
              },
            },
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <OutingWorkspace
        outing={baseOuting}
        currentUserId={USER_ID}
        editable
        admin
        initialTab="overview"
        initialData={{ summary: bundlePayload.summary }}
      />,
    );

    // Background idle bundle fetch fires once (never calls weather or chat upfront!)
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain("tab=bundle");

    // Switch through all 6 DB tabs -> zero additional network requests & instant URL sync
    fireEvent.click(screen.getByRole("button", { name: "Checklists" }));
    expect(await screen.findByText("Checklists Loaded: Trail Essentials")).toBeInTheDocument();
    expect(window.location.search).toBe("?tab=checklists");

    // Type into a draft input inside Checklists to verify keep-alive preserves state across switches
    const draftInput = screen.getByLabelText("Checklist draft input") as HTMLInputElement;
    fireEvent.change(draftInput, { target: { value: "Headlamp" } });

    fireEvent.click(screen.getByRole("button", { name: "Equipment" }));
    expect(await screen.findByText("Equipment Loaded: Tent")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Food" }));
    expect(await screen.findByText("Food Loaded: Trail mix")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Tasks" }));
    expect(await screen.findByText("Tasks Loaded: Book cab")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Expenses" }));
    expect(await screen.findByText("Desktop Expenses Loaded")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Map & Travel" }));
    expect(await screen.findByText("Map Loaded: Gallu Temple Trailhead")).toBeInTheDocument();

    // Still ONLY 1 network request across all 6 tabs!
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Switch back to Checklists -> input state preserved without remounting!
    fireEvent.click(screen.getByRole("button", { name: "Checklists" }));
    expect((screen.getByLabelText("Checklist draft input") as HTMLInputElement).value).toBe(
      "Headlamp",
    );

    // Weather fetches independently without blocking insights
    fireEvent.click(screen.getByRole("button", { name: "Weather & Prep" }));
    expect(await screen.findByText("Weather Loaded: 18C")).toBeInTheDocument();

    // Chat fetches once when opened, stays cached when returning
    fireEvent.click(screen.getByRole("button", { name: "Chat" }));
    expect(await screen.findByText("Chat Loaded: Triund Chat")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(3); // bundle + weather + chat

    fireEvent.click(screen.getByRole("button", { name: "Overview" }));
    fireEvent.click(screen.getByRole("button", { name: "Chat" }));
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("shows inline error alert and Retry button when a section fetch fails", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 500 }) // initial bundle fails
      .mockResolvedValueOnce({ ok: false, status: 500 }) // click triggers retry -> fails
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ tab: "checklists", data: { checklists: bundlePayload.checklists } }),
      });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <OutingWorkspace
        outing={baseOuting}
        currentUserId={USER_ID}
        editable
        admin
        initialTab="overview"
        initialData={{ summary: bundlePayload.summary }}
      />,
    );

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Checklists" }));
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(/Could not load/i);

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Checklists Loaded: Trail Essentials")).toBeInTheDocument();
  });
});

describe("GET /api/outings/[outingId]/section authorization & cache headers", () => {
  it("returns 404 for invalid UUID, 400 for invalid tab, 401 unauth, and 404 non-member", async () => {
    const badId = await GET(new Request("https://outsee.app/api/outings/bad/section?tab=bundle"), {
      params: Promise.resolve({ outingId: "bad" }),
    });
    expect(badId.status).toBe(404);

    const badTab = await GET(
      new Request(`https://outsee.app/api/outings/${OUTING_ID}/section?tab=hack`),
      { params: Promise.resolve({ outingId: OUTING_ID }) },
    );
    expect(badTab.status).toBe(400);

    mockGetCurrentUser.mockResolvedValueOnce(null);
    mockGetOutingDetail.mockResolvedValueOnce(null);
    const unauth = await GET(
      new Request(`https://outsee.app/api/outings/${OUTING_ID}/section?tab=bundle`),
      { params: Promise.resolve({ outingId: OUTING_ID }) },
    );
    expect(unauth.status).toBe(401);

    mockGetCurrentUser.mockResolvedValueOnce({ id: USER_ID });
    mockGetOutingDetail.mockResolvedValueOnce(null);
    const outsider = await GET(
      new Request(`https://outsee.app/api/outings/${OUTING_ID}/section?tab=bundle`),
      { params: Promise.resolve({ outingId: OUTING_ID }) },
    );
    expect(outsider.status).toBe(404);
  });

  it("returns private no-store cache headers and Server-Timing on authorized fetch", async () => {
    mockGetCurrentUser.mockResolvedValueOnce({ id: USER_ID });
    mockGetOutingDetail.mockResolvedValueOnce(baseOuting);
    mockLoadOutingSectionData.mockResolvedValueOnce({ checklists: [] });

    const res = await GET(
      new Request(`https://outsee.app/api/outings/${OUTING_ID}/section?tab=checklists`),
      { params: Promise.resolve({ outingId: OUTING_ID }) },
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toContain("private");
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    expect(res.headers.get("Server-Timing")).toContain("total;dur=");
  });
});
