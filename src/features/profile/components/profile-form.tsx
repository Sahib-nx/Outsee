"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Loader2, Upload } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { StatefulButton } from "@/components/ui/stateful-button";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { updateProfileAction } from "@/features/profile/actions";
import {
  AvatarOptimizationError,
  optimizeAvatarImage,
  type OptimizedAvatarResult,
} from "@/features/profile/avatar-optimizer";
import {
  ALLOWED_AVATAR_MIME_TYPES,
  MAX_AVATAR_SOURCE_SIZE_BYTES,
} from "@/features/profile/schemas";
import { cn } from "@/lib/utils";
import type { ActionResult } from "@/types/result";

interface ProfileFormProps {
  initialDisplayName: string;
  initialBio: string | null;
  initialAvatarUrl: string | null;
  email: string;
}

type ProfileActionResult = ActionResult<{
  displayName: string;
  avatarUrl: string | null;
}>;

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${bytes} B`;
}

function formatMimeLabel(mime: string): string {
  if (mime === "image/webp") return "WebP";
  if (mime === "image/png") return "PNG";
  return "JPG";
}

export function ProfileForm({
  initialDisplayName,
  initialBio,
  initialAvatarUrl,
  email,
}: ProfileFormProps) {
  const router = useRouter();
  const [avatarUrlInput, setAvatarUrlInput] = React.useState(initialAvatarUrl ?? "");
  const [savedAvatarUrl, setSavedAvatarUrl] = React.useState<string | null>(initialAvatarUrl);
  const [localPreview, setLocalPreview] = React.useState<{ url: string } | null>(null);
  const [fileError, setFileError] = React.useState<string | null>(null);
  const [optimizedFile, setOptimizedFile] = React.useState<File | null>(null);
  const [optimizationInfo, setOptimizationInfo] = React.useState<Pick<
    OptimizedAvatarResult,
    "originalBytes" | "optimizedBytes" | "width" | "height" | "skipped" | "mime"
  > | null>(null);
  const [isOptimizing, setIsOptimizing] = React.useState(false);
  const [displayName, setDisplayName] = React.useState(initialDisplayName);

  const blobUrlRef = React.useRef<string | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const optimizationRequestRef = React.useRef(0);

  const [state, setState] = React.useState<ProfileActionResult | null>(null);
  const [isPending, startTransition] = React.useTransition();

  React.useEffect(() => {
    return () => {
      optimizationRequestRef.current += 1;
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = null;
      }
    };
  }, []);

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isOptimizing || isPending) return;
    const formData = new FormData(event.currentTarget);
    if (optimizedFile) {
      formData.set("avatarFile", optimizedFile, optimizedFile.name);
    }
    setState(null);

    startTransition(async () => {
      let result: ProfileActionResult;
      try {
        result = await updateProfileAction(state, formData);
      } catch {
        result = {
          ok: false,
          error: "Could not save your profile. Check your connection and try again.",
        };
      }
      setState(result);
      if (result.ok) {
        toast.success(result.message ?? "Profile updated.");
        setAvatarUrlInput(result.data.avatarUrl ?? "");
        setSavedAvatarUrl(result.data.avatarUrl);
        setOptimizedFile(null);
        setOptimizationInfo(null);
        setFileError(null);
        setLocalPreview(null);
        if (blobUrlRef.current) {
          URL.revokeObjectURL(blobUrlRef.current);
          blobUrlRef.current = null;
        }
        if (fileInputRef.current) fileInputRef.current.value = "";
        // Refresh Server Components (sidebar, mobile header, etc.) with the new persisted avatar URL.
        router.refresh();
      } else {
        toast.error(result.error);
      }
    });
  };

  // Keep the selected optimized preview visible on save errors so the user can retry.
  const activePreviewUrl = localPreview?.url ?? null;
  const previewUrl = activePreviewUrl ?? savedAvatarUrl;

  const saveState = isPending
    ? "pending"
    : state?.ok
      ? "success"
      : state && !state.ok
        ? "error"
        : "idle";

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    input.value = "";

    const requestId = optimizationRequestRef.current + 1;
    optimizationRequestRef.current = requestId;
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
    setLocalPreview(null);
    setOptimizedFile(null);
    setOptimizationInfo(null);
    setFileError(null);
    setState(null);

    if (
      !ALLOWED_AVATAR_MIME_TYPES.includes(file.type as (typeof ALLOWED_AVATAR_MIME_TYPES)[number])
    ) {
      setFileError("Choose a JPG, PNG, or WebP image.");
      return;
    }
    if (file.size <= 0) {
      setFileError("Choose a non-empty image file.");
      return;
    }
    if (file.size > MAX_AVATAR_SOURCE_SIZE_BYTES) {
      setFileError("Image must be 20 MB or smaller.");
      return;
    }

    setIsOptimizing(true);
    // Yield one frame so the processing status paints before decode/encode work starts.
    await new Promise<void>((resolve) => {
      if (typeof requestAnimationFrame === "function") {
        requestAnimationFrame(() => resolve());
      } else {
        setTimeout(resolve, 0);
      }
    });

    try {
      const result = await optimizeAvatarImage(file);
      if (requestId !== optimizationRequestRef.current) return;

      setOptimizedFile(result.file);
      setOptimizationInfo({
        originalBytes: result.originalBytes,
        optimizedBytes: result.optimizedBytes,
        width: result.width,
        height: result.height,
        skipped: result.skipped,
        mime: result.mime,
      });

      const objectUrl = URL.createObjectURL(result.file);
      blobUrlRef.current = objectUrl;
      setLocalPreview({ url: objectUrl });
    } catch (error) {
      if (requestId !== optimizationRequestRef.current) return;
      setFileError(
        error instanceof AvatarOptimizationError
          ? error.message
          : "Could not optimize this image. Try another photo.",
      );
    } finally {
      if (requestId === optimizationRequestRef.current) {
        setIsOptimizing(false);
      }
    }
  };

  const fileBusy = isOptimizing || isPending;

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {state && !state.ok ? (
        <div
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive-soft px-3.5 py-2.5 text-sm text-destructive"
        >
          {state.error}
        </div>
      ) : null}

      {state?.ok ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-lg border border-accent/25 bg-accent-soft px-3.5 py-2.5 text-sm text-accent"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{state.message ?? "Profile updated."}</span>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-4">
        <Avatar src={previewUrl} name={displayName || email} size="lg" />
        <div className="space-y-1.5">
          <Label
            htmlFor="avatar-file"
            className={cn(
              "inline-flex h-9 cursor-pointer items-center gap-2 rounded-md border border-border bg-surface px-3 text-xs font-medium text-ink transition-colors hover:bg-surface-muted",
              fileBusy && "pointer-events-none opacity-60",
            )}
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            {activePreviewUrl ? "Change selected photo" : "Upload avatar"}
          </Label>
          <input
            ref={fileInputRef}
            id="avatar-file"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={handleFileChange}
            disabled={fileBusy}
            className="sr-only"
          />
          {isOptimizing || isPending ? (
            <div className="space-y-1.5">
              <p
                role="status"
                className="flex items-center gap-1.5 text-xs font-medium text-accent"
              >
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                {isOptimizing
                  ? "Optimizing image…"
                  : optimizedFile
                    ? "Uploading & saving optimized avatar…"
                    : "Saving profile…"}
              </p>
              <div
                role="progressbar"
                aria-label="Avatar upload progress"
                aria-valuetext={isOptimizing ? "Optimizing image" : "Uploading and saving"}
                className="h-1.5 w-40 overflow-hidden rounded-full bg-surface-muted"
              >
                <div
                  className="h-full w-1/2 rounded-full bg-accent"
                  style={{ animation: "outsee-progress 1.2s ease-in-out infinite" }}
                />
              </div>
            </div>
          ) : fileError ? (
            <p role="alert" className="text-xs text-destructive">
              {fileError}
            </p>
          ) : optimizationInfo ? (
            <p role="status" className="text-xs font-medium text-accent">
              {optimizationInfo.skipped
                ? "Already optimized"
                : `Optimized ${formatBytes(optimizationInfo.originalBytes)} → ${formatBytes(
                    optimizationInfo.optimizedBytes,
                  )} (${optimizationInfo.width} × ${optimizationInfo.height} ${formatMimeLabel(
                    optimizationInfo.mime,
                  )})`}{" "}
              — click Save profile to upload.
            </p>
          ) : (
            <p className="text-xs text-ink-muted">
              JPG, PNG, or WebP up to 20 MB. Optimized to a 512px WebP avatar.
            </p>
          )}
        </div>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="profile-email">Email</Label>
        <Input id="profile-email" value={email} disabled readOnly className="bg-surface-muted" />
        <p className="text-xs text-ink-muted">
          Your email is kept private and never shown to other users.
        </p>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="profile-name">Display name</Label>
        <Input
          id="profile-name"
          name="displayName"
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          required
          minLength={2}
          maxLength={80}
        />
        {state && !state.ok && state.fieldErrors?.displayName?.[0] ? (
          <p className="text-xs text-destructive">{state.fieldErrors.displayName[0]}</p>
        ) : null}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="profile-bio">Short bio (optional)</Label>
        <Textarea
          id="profile-bio"
          name="bio"
          defaultValue={initialBio ?? ""}
          placeholder="Favorite trails, camping style, or weekend vibe…"
          maxLength={240}
        />
        {state && !state.ok && state.fieldErrors?.bio?.[0] ? (
          <p className="text-xs text-destructive">{state.fieldErrors.bio[0]}</p>
        ) : null}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="profile-avatar-url">Or paste an avatar URL (optional)</Label>
        <Input
          id="profile-avatar-url"
          name="avatarUrl"
          type="url"
          value={avatarUrlInput}
          onChange={(e) => setAvatarUrlInput(e.target.value)}
          placeholder="https://example.com/avatar.jpg"
        />
        {state && !state.ok && state.fieldErrors?.avatarUrl?.[0] ? (
          <p className="text-xs text-destructive">{state.fieldErrors.avatarUrl[0]}</p>
        ) : null}
      </div>

      <StatefulButton
        type="submit"
        state={saveState}
        disabled={isOptimizing}
        idleLabel={isOptimizing ? "Optimizing image…" : "Save profile"}
        pendingLabel={activePreviewUrl || optimizedFile ? "Uploading & saving…" : "Saving…"}
        successLabel="Saved"
        errorLabel="Retry save"
      />
    </form>
  );
}
