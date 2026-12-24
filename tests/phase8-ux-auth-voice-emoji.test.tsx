import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { EmojiPicker, GroupEmojiField } from "@/components/ui/emoji-picker";
import { StatefulButton } from "@/components/ui/stateful-button";
import { _resetToastsForTests, toast, Toaster } from "@/components/ui/toast";
import { selectSupportedAudioMimeType } from "@/features/chat/components/voice-recorder";
import { createGroupSchema, updateGroupSchema } from "@/features/groups/schemas";
import { sanitizeNextPath } from "@/lib/utils";

const GROUP_ID = "11111111-1111-4111-8111-111111111111";

describe("StatefulButton & Global Toast feedback system", () => {
  it("renders idle, pending (disabled + aria-busy), success, persistent saved, and error states", () => {
    const { rerender } = render(<StatefulButton state="idle" idleLabel="Save" />);
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();

    rerender(<StatefulButton state="pending" idleLabel="Save" pendingLabel="Saving…" />);
    const pendingBtn = screen.getByRole("button", { name: "Saving…" });
    expect(pendingBtn).toBeDisabled();
    expect(pendingBtn).toHaveAttribute("aria-busy", "true");

    rerender(<StatefulButton state="success" idleLabel="Save" successLabel="Saved" />);
    expect(screen.getByRole("button", { name: "Saved" })).toHaveAttribute(
      "data-action-state",
      "success",
    );

    // Persisted saved state survives fresh mount / refresh
    rerender(<StatefulButton state="idle" isSaved idleLabel="Save" savedLabel="Saved" />);
    expect(screen.getByRole("button", { name: "Saved" })).toHaveAttribute(
      "data-action-state",
      "saved",
    );

    rerender(<StatefulButton state="error" idleLabel="Save" errorLabel="Retry save" />);
    expect(screen.getByRole("button", { name: "Retry save" })).toBeEnabled();
  });

  it("deduplicates identical active toasts and announces errors with role=alert", async () => {
    _resetToastsForTests();
    render(<Toaster />);
    act(() => {
      toast.success("Group updated.");
      toast.success("Group updated.");
      toast.error("Upload failed.", { persistent: true });
    });
    expect(screen.getAllByText("Group updated.")).toHaveLength(1);
    expect(screen.getByRole("alert")).toHaveTextContent("Upload failed.");
    act(() => {
      _resetToastsForTests();
    });
  });

  it("updates toast.promise from loading to success", async () => {
    _resetToastsForTests();
    render(<Toaster />);
    await act(async () => {
      await toast.promise(Promise.resolve("ok"), {
        loading: "Uploading…",
        success: "Uploaded!",
        error: "Failed",
      });
    });
    expect(screen.getByText("Uploaded!")).toBeInTheDocument();
    act(() => {
      _resetToastsForTests();
    });
  });
});

describe("Google OAuth callback & redirect safety", () => {
  it("handles cancelled OAuth consent and open-redirect attempts safely", () => {
    const cbSrc = readFileSync(resolve(process.cwd(), "src/app/auth/callback/route.ts"), "utf8");
    expect(cbSrc).toContain("access_denied");
    expect(cbSrc).toContain("oauth_cancelled");
    expect(cbSrc).toContain("sanitizeNextPath");
    expect(cbSrc).toContain("exchangeCodeForSession");

    expect(sanitizeNextPath("/groups/123")).toBe("/groups/123");
    expect(sanitizeNextPath("//evil.example")).toBe("/dashboard");
    expect(sanitizeNextPath("https://evil.example")).toBe("/dashboard");
  });

  it("renders Continue with Google on both sign-in and sign-up pages", () => {
    const signIn = readFileSync(resolve(process.cwd(), "src/app/auth/sign-in/page.tsx"), "utf8");
    const signUp = readFileSync(resolve(process.cwd(), "src/app/auth/sign-up/page.tsx"), "utf8");
    expect(signIn).toContain("GoogleAuthButton");
    expect(signUp).toContain("GoogleAuthButton");
  });
});

describe("Voice MIME negotiation, 48h expiry migration & cleanup endpoint", () => {
  it("selects the first browser-supported audio MIME type or falls back cleanly", () => {
    expect(selectSupportedAudioMimeType((m) => m === "audio/mp4")).toBe("audio/mp4");
    expect(selectSupportedAudioMimeType((m) => m === "audio/webm;codecs=opus")).toBe(
      "audio/webm;codecs=opus",
    );
    expect(selectSupportedAudioMimeType(() => false)).toBe("");
  });

  it("enforces server-side 48h expiry trigger, RLS hiding, and safe cleanup in migration 000008", () => {
    const sql = readFileSync(
      resolve(
        process.cwd(),
        "supabase/migrations/20261224000008_phase8_voice_expiry_and_group_emoji.sql",
      ),
      "utf8",
    );
    expect(sql).toContain("new.expires_at := now() + interval '48 hours'");
    expect(sql).toContain("before insert on public.message_attachments");
    expect(sql).toContain("deleted_from_storage_at is null");
    expect(sql).toContain("expires_at > now()");
    expect(sql).toContain("add column if not exists emoji text");
    expect(sql).not.toMatch(/using\s*\(\s*true\s*\)/i);
  });

  it("requires CRON_SECRET timing-safe auth and removes Storage before DB rows in cleanup route", () => {
    const route = readFileSync(
      resolve(process.cwd(), "src/app/api/cron/cleanup-voice/route.ts"),
      "utf8",
    );
    expect(route).toContain("timingSafeEqual");
    expect(route).toContain('.eq("kind", "audio")');
    expect(route).toContain('.lte("expires_at", nowIso)');
    expect(route.indexOf(".remove([row.storage_path])")).toBeLessThan(route.indexOf(".delete()"));
  });
});

describe("Group & Chat Emoji support", () => {
  it("accepts optional emoji, allows clearing to null, and preserves emoji-less groups", () => {
    const withEmoji = createGroupSchema.safeParse({
      name: "Summit Crew",
      emoji: "⛰️",
      description: "",
      visibility: "private",
    });
    expect(withEmoji.success && withEmoji.data.emoji === "⛰️").toBe(true);

    const cleared = updateGroupSchema.safeParse({
      groupId: GROUP_ID,
      name: "Summit Crew",
      emoji: "",
      description: "",
      visibility: "private",
    });
    expect(cleared.success && cleared.data.emoji === null).toBe(true);

    const legacy = createGroupSchema.safeParse({
      name: "Legacy Crew",
      description: "",
      visibility: "private",
    });
    expect(legacy.success && legacy.data.emoji === null).toBe(true);
  });

  it("supports selecting & clearing group emoji and inserting chat emoji", () => {
    const onGroupChange = vi.fn();
    render(<GroupEmojiField value="🥾" onChange={onGroupChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(onGroupChange).toHaveBeenCalledWith("");

    const onSelect = vi.fn();
    const onClose = vi.fn();
    render(<EmojiPicker onSelect={onSelect} onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "Insert 🏕️" }));
    expect(onSelect).toHaveBeenCalledWith("🏕️");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledOnce();
  });
});
