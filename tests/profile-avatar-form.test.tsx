import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const { mockOptimizeAvatar, mockUpdateProfile, mockRefresh, mockToastSuccess, mockToastError } =
  vi.hoisted(() => ({
    mockOptimizeAvatar: vi.fn(),
    mockUpdateProfile: vi.fn(),
    mockRefresh: vi.fn(),
    mockToastSuccess: vi.fn(),
    mockToastError: vi.fn(),
  }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: mockRefresh, push: vi.fn() }),
}));

vi.mock("@/features/profile/actions", () => ({
  updateProfileAction: mockUpdateProfile,
}));

vi.mock("@/features/profile/avatar-optimizer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/profile/avatar-optimizer")>();
  return { ...actual, optimizeAvatarImage: mockOptimizeAvatar };
});

vi.mock("@/components/ui/toast", () => ({
  toast: { success: mockToastSuccess, error: mockToastError },
}));

import { ProfileForm } from "@/features/profile/components/profile-form";
import { AvatarOptimizationError } from "@/features/profile/avatar-optimizer";

const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value: vi.fn(() => "blob:https://outsee.app/preview-1"),
  });
  Object.defineProperty(URL, "revokeObjectURL", {
    configurable: true,
    value: vi.fn(),
  });
});

afterEach(() => {
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value: originalCreateObjectURL,
  });
  Object.defineProperty(URL, "revokeObjectURL", {
    configurable: true,
    value: originalRevokeObjectURL,
  });
});

function renderForm() {
  return render(
    <ProfileForm
      initialDisplayName="Aarav Sharma"
      initialBio="Weekend trekker"
      initialAvatarUrl="https://cdn.example.com/avatars/old.webp"
      email="aarav@example.com"
    />,
  );
}

function selectFile(file: File) {
  const input = document.getElementById("avatar-file") as HTMLInputElement;
  fireEvent.change(input, { target: { files: [file] } });
}

describe("ProfileForm avatar upload UX", () => {
  it("shows client validation errors for unsupported and oversized files without optimizing", async () => {
    renderForm();

    selectFile(new File(["GIF89a"], "animated.gif", { type: "image/gif" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Choose a JPG, PNG, or WebP image.");

    const oversized = new File([new Uint8Array([1, 2, 3])], "huge.png", { type: "image/png" });
    Object.defineProperty(oversized, "size", { value: 21 * 1024 * 1024 });
    selectFile(oversized);
    expect(await screen.findByRole("alert")).toHaveTextContent("Image must be 20 MB or smaller.");

    expect(mockOptimizeAvatar).not.toHaveBeenCalled();
    expect(screen.getByRole("img", { name: "Aarav Sharma" })).toHaveAttribute(
      "src",
      "https://cdn.example.com/avatars/old.webp",
    );
  });

  it("shows optimizer validation errors and keeps the previous avatar", async () => {
    renderForm();
    mockOptimizeAvatar.mockRejectedValueOnce(
      new AvatarOptimizationError("Choose a valid JPG, PNG, or WebP image."),
    );

    selectFile(new File(["not-an-image"], "broken.png", { type: "image/png" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Choose a valid JPG, PNG, or WebP image.",
    );
    expect(screen.getByRole("img", { name: "Aarav Sharma" })).toHaveAttribute(
      "src",
      "https://cdn.example.com/avatars/old.webp",
    );
  });

  it("optimizes, previews immediately, uploads the optimized file, and updates the persisted avatar", async () => {
    renderForm();
    const optimizedFile = new File([new Uint8Array(120 * 1024)], "avatar-optimized.webp", {
      type: "image/webp",
    });
    mockOptimizeAvatar.mockResolvedValueOnce({
      file: optimizedFile,
      width: 512,
      height: 512,
      originalBytes: 3 * 1024 * 1024,
      optimizedBytes: 120 * 1024,
      skipped: false,
      mime: "image/webp",
    });

    let resolveUpload!: (value: unknown) => void;
    mockUpdateProfile.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveUpload = resolve;
        }),
    );

    const source = new File([new Uint8Array(10)], "portrait.webp", { type: "image/webp" });
    selectFile(source);

    expect(await screen.findByText(/Optimized 3\.0 MB → 120 KB/)).toBeInTheDocument();
    expect(mockOptimizeAvatar).toHaveBeenCalledWith(source);
    expect(screen.getByRole("img", { name: "Aarav Sharma" })).toHaveAttribute(
      "src",
      "blob:https://outsee.app/preview-1",
    );

    fireEvent.submit(
      screen.getByRole("button", { name: /Save profile/i }).closest("form") as HTMLFormElement,
    );

    expect(await screen.findByText("Uploading & saving optimized avatar…")).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Uploading & saving…/i })).toBeDisabled();

    const [prevState, submittedFormData] = mockUpdateProfile.mock.calls[0] as [unknown, FormData];
    expect(prevState).toBeNull();
    const submittedFile = submittedFormData.get("avatarFile");
    expect(submittedFile).toBeInstanceOf(File);
    expect((submittedFile as File).name).toBe("avatar-optimized.webp");
    expect(submittedFormData.get("displayName")).toBe("Aarav Sharma");

    resolveUpload({
      ok: true,
      data: { displayName: "Aarav Sharma", avatarUrl: "https://cdn.example.com/avatars/new.webp" },
      message: "Profile and avatar updated.",
    });

    await waitFor(() => {
      expect(screen.getByRole("img", { name: "Aarav Sharma" })).toHaveAttribute(
        "src",
        "https://cdn.example.com/avatars/new.webp",
      );
    });
    expect(mockToastSuccess).toHaveBeenCalledWith("Profile and avatar updated.");
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Uploading & saving optimized avatar…")).not.toBeInTheDocument();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:https://outsee.app/preview-1");
  });

  it("keeps the optimized preview on upload failure and allows a retry", async () => {
    renderForm();
    const optimizedFile = new File([new Uint8Array(90 * 1024)], "avatar-optimized.webp", {
      type: "image/webp",
    });
    mockOptimizeAvatar.mockResolvedValueOnce({
      file: optimizedFile,
      width: 400,
      height: 300,
      originalBytes: 2.5 * 1024 * 1024,
      optimizedBytes: 90 * 1024,
      skipped: false,
      mime: "image/webp",
    });

    selectFile(new File([new Uint8Array(10)], "photo.webp", { type: "image/webp" }));
    expect(await screen.findByText(/Optimized 2\.5 MB → 90 KB/)).toBeInTheDocument();

    mockUpdateProfile.mockResolvedValueOnce({ ok: false, error: "Could not upload avatar." });
    const form = screen
      .getByRole("button", { name: /Save profile/i })
      .closest("form") as HTMLFormElement;
    fireEvent.submit(form);

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not upload avatar.");
    expect(mockToastError).toHaveBeenCalledWith("Could not upload avatar.");
    expect(mockRefresh).not.toHaveBeenCalled();
    // Failed save must not clear the selected preview or leave a broken image.
    expect(screen.getByRole("img", { name: "Aarav Sharma" })).toHaveAttribute(
      "src",
      "blob:https://outsee.app/preview-1",
    );
    expect(URL.revokeObjectURL as ReturnType<typeof vi.fn>).not.toHaveBeenCalled();

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Retry save/i })).toBeEnabled();
    });

    mockUpdateProfile.mockResolvedValueOnce({
      ok: true,
      data: {
        displayName: "Aarav Sharma",
        avatarUrl: "https://cdn.example.com/avatars/retry.webp",
      },
      message: "Profile and avatar updated.",
    });
    fireEvent.submit(form);

    await waitFor(() => {
      expect(screen.getByRole("img", { name: "Aarav Sharma" })).toHaveAttribute(
        "src",
        "https://cdn.example.com/avatars/retry.webp",
      );
    });
    expect(mockUpdateProfile).toHaveBeenCalledTimes(2);
    expect((mockUpdateProfile.mock.calls[1]?.[1] as FormData).get("avatarFile")).toBeInstanceOf(
      File,
    );
  });
});
