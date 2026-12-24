"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Upload } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { StatefulButton } from "@/components/ui/stateful-button";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { updateProfileAction } from "@/features/profile/actions";
import { ALLOWED_AVATAR_MIME_TYPES, MAX_AVATAR_SIZE_BYTES } from "@/features/profile/schemas";

interface ProfileFormProps {
  initialDisplayName: string;
  initialBio: string | null;
  initialAvatarUrl: string | null;
  email: string;
}

export function ProfileForm({
  initialDisplayName,
  initialBio,
  initialAvatarUrl,
  email,
}: ProfileFormProps) {
  const router = useRouter();
  const [state, action, isPending] = React.useActionState(updateProfileAction, null);
  const [avatarUrlInput, setAvatarUrlInput] = React.useState(initialAvatarUrl ?? "");
  const [localPreview, setLocalPreview] = React.useState<{ url: string; forState: unknown } | null>(
    null,
  );
  const [fileError, setFileError] = React.useState<string | null>(null);
  const [displayName, setDisplayName] = React.useState(initialDisplayName);
  const blobUrlRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    return () => {
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
      }
    };
  }, []);

  React.useEffect(() => {
    if (!state) return;
    if (state.ok) {
      toast.success(state.message ?? "Profile updated.");
      // Refresh Server Components (sidebar, mobile header, etc.) with the new persisted avatar URL.
      router.refresh();
    } else {
      toast.error(state.error);
    }
  }, [state, router]);

  // Derived persisted avatar URL vs active local preview (clears preview cleanly once state changes after save)
  const persistedAvatarUrl = state?.ok ? state.data.avatarUrl : initialAvatarUrl;
  const activePreviewUrl =
    localPreview && localPreview.forState === state ? localPreview.url : null;
  const previewUrl = activePreviewUrl ?? persistedAvatarUrl;

  const saveState = isPending
    ? "pending"
    : state?.ok
      ? "success"
      : state && !state.ok
        ? "error"
        : "idle";

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    setFileError(null);
    const file = event.target.files?.[0];
    if (!file) return;

    if (
      !ALLOWED_AVATAR_MIME_TYPES.includes(file.type as (typeof ALLOWED_AVATAR_MIME_TYPES)[number])
    ) {
      setFileError("Choose a JPG, PNG, or WebP image.");
      event.target.value = "";
      return;
    }

    if (file.size > MAX_AVATAR_SIZE_BYTES) {
      setFileError("Image must be 2 MB or smaller.");
      event.target.value = "";
      return;
    }

    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
    }
    const objectUrl = URL.createObjectURL(file);
    blobUrlRef.current = objectUrl;
    setLocalPreview({ url: objectUrl, forState: state });
  };

  return (
    <form action={action} className="space-y-5">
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
            className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-md border border-border bg-surface px-3 text-xs font-medium text-ink transition-colors hover:bg-surface-muted"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            {activePreviewUrl ? "Change selected photo" : "Upload avatar"}
          </Label>
          <input
            id="avatar-file"
            name="avatarFile"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={handleFileChange}
            className="sr-only"
          />
          {fileError ? (
            <p role="alert" className="text-xs text-destructive">
              {fileError}
            </p>
          ) : activePreviewUrl ? (
            <p className="text-xs font-medium text-accent">
              Preview ready — click Save profile to upload.
            </p>
          ) : (
            <p className="text-xs text-ink-muted">JPG, PNG, or WebP up to 2 MB.</p>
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
        idleLabel="Save profile"
        pendingLabel={activePreviewUrl ? "Uploading & saving…" : "Saving…"}
        successLabel="Saved"
        errorLabel="Retry save"
      />
    </form>
  );
}
