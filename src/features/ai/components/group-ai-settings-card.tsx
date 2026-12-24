"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Loader2, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { updateGroupAiPersonalityAction } from "@/features/ai/actions";
import { AI_PERSONALITIES } from "@/lib/ai/constants";
import type { AiPersonality } from "@/types/database";

interface GroupAiSettingsCardProps {
  groupId: string;
  initialPersonality: AiPersonality;
  initialEnabled: boolean;
  canEdit: boolean;
}

export function GroupAiSettingsCard({
  groupId,
  initialPersonality,
  initialEnabled,
  canEdit,
}: GroupAiSettingsCardProps) {
  const router = useRouter();
  const [personality, setPersonality] = React.useState<AiPersonality>(initialPersonality);
  const [enabled, setEnabled] = React.useState(initialEnabled);
  const [busy, setBusy] = React.useState(false);
  const [feedback, setFeedback] = React.useState<{ ok: boolean; text: string } | null>(null);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setBusy(true);
    const res = await updateGroupAiPersonalityAction(groupId, personality, enabled);
    setBusy(false);
    setFeedback({ ok: res.ok, text: res.ok ? (res.message ?? "Saved.") : res.error });
    if (res.ok) router.refresh();
  };

  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-1.5 text-sm">
            <Sparkles className="h-4 w-4 text-accent" aria-hidden="true" />
            Group AI Companion
          </CardTitle>
          <Badge variant={initialEnabled ? "accent" : "outline"}>
            {initialEnabled ? "Enabled" : "Disabled"}
          </Badge>
        </div>
        <CardDescription className="text-xs">
          Applies to group and outing chats only — separate from your personal AI preferences.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {canEdit ? (
          <form onSubmit={handleSave} className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="group-ai-personality" className="text-xs">
                Group personality
              </Label>
              <Select
                id="group-ai-personality"
                value={personality}
                onChange={(e) => setPersonality(e.target.value as AiPersonality)}
              >
                {AI_PERSONALITIES.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </Select>
            </div>

            <label className="flex cursor-pointer items-center gap-2 text-xs text-ink">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                className="h-4 w-4 accent-accent"
              />
              Allow members to invoke AI Companion in group chats
            </label>

            {feedback ? (
              <p
                className={`flex items-center gap-1.5 text-xs ${
                  feedback.ok ? "text-accent" : "text-destructive"
                }`}
              >
                {feedback.ok ? <CheckCircle2 className="h-3.5 w-3.5" /> : null}
                {feedback.text}
              </p>
            ) : null}

            <Button type="submit" size="sm" disabled={busy}>
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              Save AI settings
            </Button>
          </form>
        ) : (
          <p className="text-xs text-ink-muted">
            Personality:{" "}
            <span className="font-medium capitalize text-ink">{initialPersonality}</span>
            {" · "}Managed by group owners and admins.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
