import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const { mockToggleFood, mockUpdateTask, mockRefresh } = vi.hoisted(() => ({
  mockToggleFood: vi.fn(),
  mockUpdateTask: vi.fn(),
  mockRefresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mockRefresh, push: vi.fn(), replace: vi.fn() }),
}));

vi.mock("@/features/planning/actions", () => ({
  addFoodItemAction: vi.fn(),
  toggleFoodPurchasedAction: mockToggleFood,
  createTaskAction: vi.fn(),
  updateTaskStatusAction: mockUpdateTask,
  deleteTaskAction: vi.fn(),
}));

import { Avatar } from "@/components/ui/avatar";
import { FoodPanel } from "@/features/planning/components/food-panel";
import { TasksPanel } from "@/features/planning/components/tasks-panel";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("Avatar explicit dimensions & loading strategy", () => {
  it("sets explicit width/height and respects eager vs lazy loading", () => {
    const { rerender } = render(
      <Avatar src="https://cdn.example.com/a.webp" name="Aarav" size="sm" />,
    );
    const lazyImg = screen.getByRole("img", { name: "Aarav" });
    expect(lazyImg).toHaveAttribute("width", "32");
    expect(lazyImg).toHaveAttribute("height", "32");
    expect(lazyImg).toHaveAttribute("loading", "lazy");

    rerender(<Avatar src="https://cdn.example.com/b.webp" name="Maya" size="lg" eager />);
    const eagerImg = screen.getByRole("img", { name: "Maya" });
    expect(eagerImg).toHaveAttribute("width", "64");
    expect(eagerImg).toHaveAttribute("height", "64");
    expect(eagerImg).toHaveAttribute("loading", "eager");
  });
});

describe("Optimistic UI updates & rollback in planning panels", () => {
  it("FoodPanel toggles purchased state immediately and rolls back on failure", async () => {
    let rejectToggle!: (v: unknown) => void;
    mockToggleFood.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          rejectToggle = resolve;
        }),
    );

    render(
      <FoodPanel
        outingId="11111111-1111-4111-8111-111111111111"
        members={[]}
        items={[
          {
            id: "f-1",
            name: "Energy bars",
            category: "snacks",
            quantityLabel: "6",
            dietaryNotes: null,
            assignedTo: null,
            assigneeName: null,
            isPurchased: false,
            purchasedByName: null,
          },
        ]}
      />,
    );

    const label = screen.getByText("Energy bars");
    expect(label.className).not.toContain("line-through");

    fireEvent.click(label);
    // Immediate optimistic update BEFORE server responds
    expect(label.className).toContain("line-through");

    // Server fails -> rolls back cleanly
    rejectToggle({ ok: false, error: "Permission denied." });
    await waitFor(() => {
      expect(screen.getByText("Energy bars").className).not.toContain("line-through");
    });
  });

  it("TasksPanel updates status immediately and rolls back on failure", async () => {
    let resolveTask!: (v: unknown) => void;
    mockUpdateTask.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveTask = resolve;
        }),
    );

    render(
      <TasksPanel
        outingId="11111111-1111-4111-8111-111111111111"
        members={[]}
        currentUserId="u-1"
        isAdmin
        tasks={[
          {
            id: "t-1",
            title: "Book jeep",
            description: null,
            priority: "high",
            status: "pending",
            dueDate: null,
            createdBy: "u-1",
            assignees: [],
          },
        ]}
      />,
    );

    const select = screen.getByLabelText("Status for Book jeep") as HTMLSelectElement;
    expect(select.value).toBe("pending");

    fireEvent.change(select, { target: { value: "completed" } });
    // Optimistically updated right away
    expect(select.value).toBe("completed");
    expect(screen.getByText("Book jeep").className).toContain("line-through");

    // Server rejects -> rolls back
    resolveTask({ ok: false, error: "Update failed." });
    await waitFor(() => {
      expect((screen.getByLabelText("Status for Book jeep") as HTMLSelectElement).value).toBe(
        "pending",
      );
    });
  });
});
