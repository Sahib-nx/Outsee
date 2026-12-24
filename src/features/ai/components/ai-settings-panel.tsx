"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  Loader2,
  PlugZap,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import {
  removeAiProviderKeyAction,
  saveAiPreferencesAction,
  saveAiProviderKeyAction,
  testAiProviderKeyAction,
} from "@/features/ai/actions";
import { toast } from "@/components/ui/toast";
import type { MaskedCredentialInfo, UserAiSettingsView } from "@/features/ai/queries";
import { AI_PERSONALITIES, AI_PROVIDERS } from "@/lib/ai/constants";
import type { AiProvider } from "@/types/database";

const STATUS_BADGE: Record<
  MaskedCredentialInfo["status"],
  { label: string; variant: "accent" | "default" | "warm" | "destructive" | "outline" }
> = {
  connected: { label: "Connected", variant: "accent" },
  untested: { label: "Saved · untested", variant: "warm" },
  missing: { label: "Missing key", variant: "outline" },
  invalid: { label: "Invalid key", variant: "destructive" },
  unavailable: { label: "Unavailable", variant: "destructive" },
};

function ProviderKeyCard({
  provider,
  info,
  encryptionConfigured,
}: {
  provider: AiProvider;
  info: MaskedCredentialInfo;
  encryptionConfigured: boolean;
}) {
  const router = useRouter();
  const [saveState, saveAction, isSaving] = React.useActionState(saveAiProviderKeyAction, null);
  const [busy, setBusy] = React.useState<"test" | "remove" | null>(null);
  const [feedback, setFeedback] = React.useState<{ ok: boolean; text: string } | null>(null);
  const meta = AI_PROVIDERS[provider];
  const badge = STATUS_BADGE[info.status];

  const handleTest = async () => {
    if (busy) return;
    setFeedback(null);
    setBusy("test");
    const toastId = toast.loading(`Testing ${meta.name} connection…`);
    const res = await testAiProviderKeyAction(provider);
    setBusy(null);
    const msg = res.ok ? (res.message ?? "Connected.") : res.error;
    setFeedback({ ok: res.ok, text: msg });
    if (res.ok) toast.success(msg, { id: toastId });
    else toast.error(msg, { id: toastId });
    router.refresh();
  };

  const handleRemove = async () => {
    if (busy) return;
    setFeedback(null);
    setBusy("remove");
    const res = await removeAiProviderKeyAction(provider);
    setBusy(null);
    const msg = res.ok ? (res.message ?? "Removed.") : res.error;
    setFeedback({ ok: res.ok, text: msg });
    if (res.ok) toast.success(msg);
    else toast.error(msg);
    router.refresh();
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-accent" aria-hidden="true" />
            <CardTitle className="text-base">{meta.name}</CardTitle>
          </div>
          <Badge variant={badge.variant}>{badge.label}</Badge>
        </div>
        <CardDescription className="text-xs">
          {info.hasKey ? `Stored key: ${info.maskedKey}` : "No API key saved yet."} ·{" "}
          <a
            href={meta.docsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-accent hover:underline"
          >
            Get key
          </a>
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <form action={saveAction} className="space-y-2.5">
          <input type="hidden" name="provider" value={provider} />
          <div className="space-y-1">
            <Label htmlFor={`key-${provider}`} className="text-xs">
              {info.hasKey ? "Replace API key" : "Add API key"}
            </Label>
            <Input
              id={`key-${provider}`}
              name="apiKey"
              type="password"
              autoComplete="off"
              placeholder={meta.keyHint}
              disabled={!encryptionConfigured}
              required
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" disabled={isSaving || !encryptionConfigured}>
              {isSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              {info.hasKey ? "Replace key" : "Save encrypted key"}
            </Button>
            {info.hasKey ? (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy !== null}
                  onClick={handleTest}
                >
                  {busy === "test" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <PlugZap className="h-3.5 w-3.5" />
                  )}
                  Test connection
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="text-destructive hover:text-destructive"
                  disabled={busy !== null}
                  onClick={handleRemove}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Remove
                </Button>
              </>
            ) : null}
          </div>
        </form>

        {saveState ? (
          <p className={`text-xs ${saveState.ok ? "text-accent" : "text-destructive"}`}>
            {saveState.ok ? saveState.message : saveState.error}
          </p>
        ) : null}
        {feedback ? (
          <p className={`text-xs ${feedback.ok ? "text-accent" : "text-destructive"}`}>
            {feedback.text}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}

export function AiSettingsPanel({ settings }: { settings: UserAiSettingsView }) {
  const [prefState, prefAction, isSavingPrefs] = React.useActionState(
    saveAiPreferencesAction,
    null,
  );

  return (
    <div className="space-y-6">
      {!settings.encryptionConfigured ? (
        <div
          role="status"
          className="flex items-start gap-3 rounded-xl border border-warm/30 bg-warm-soft px-4 py-3 text-sm"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warm" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-semibold text-ink">Server encryption key not configured</p>
            <p className="text-xs text-ink-muted">
              Set the required 32-byte server encryption key in your server environment before
              saving provider API keys.
            </p>
          </div>
        </div>
      ) : null}

      {/* Privacy & BYOK notice */}
      <Card className="border-accent/25 bg-accent-soft/50 p-4">
        <div className="flex items-start gap-3 text-xs text-ink-muted">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
          <p>
            Your provider API keys are encrypted server-side with{" "}
            <strong className="text-ink">AES-256-GCM</strong> and are never returned to the browser
            or shared with group members. Prompts and authorized outing context you send are
            processed by your selected provider (Google Gemini or NVIDIA Nemotron).
          </p>
        </div>
      </Card>

      {/* Provider key cards */}
      <div className="grid gap-4 md:grid-cols-2">
        <ProviderKeyCard
          provider="gemini"
          info={settings.credentials.gemini}
          encryptionConfigured={settings.encryptionConfigured}
        />
        <ProviderKeyCard
          provider="nemotron"
          info={settings.credentials.nemotron}
          encryptionConfigured={settings.encryptionConfigured}
        />
      </div>

      {/* Model & Personality Preferences */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Provider, models &amp; personality</CardTitle>
          <CardDescription className="text-xs">
            Outsee never silently switches providers if one fails — you stay in control.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form action={prefAction} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="pref-provider" className="text-xs">
                  Default provider
                </Label>
                <Select
                  id="pref-provider"
                  name="defaultProvider"
                  defaultValue={settings.preferences.defaultProvider}
                >
                  <option value="gemini">Google Gemini</option>
                  <option value="nemotron">NVIDIA Nemotron</option>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pref-personality" className="text-xs">
                  Default personality
                </Label>
                <Select
                  id="pref-personality"
                  name="personality"
                  defaultValue={settings.preferences.personality}
                >
                  {AI_PERSONALITIES.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label} — {p.description}
                    </option>
                  ))}
                </Select>
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="pref-gemini-model" className="text-xs">
                  Gemini model
                </Label>
                <Select
                  id="pref-gemini-model"
                  name="geminiModel"
                  defaultValue={settings.preferences.geminiModel}
                >
                  {AI_PROVIDERS.gemini.models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label} ({m.id})
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pref-nemotron-model" className="text-xs">
                  NVIDIA Nemotron model
                </Label>
                <Select
                  id="pref-nemotron-model"
                  name="nemotronModel"
                  defaultValue={settings.preferences.nemotronModel}
                >
                  {AI_PROVIDERS.nemotron.models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </Select>
              </div>
            </div>

            {prefState?.ok ? (
              <p className="flex items-center gap-1.5 text-xs text-accent">
                <CheckCircle2 className="h-3.5 w-3.5" />
                {prefState.message}
              </p>
            ) : prefState && !prefState.ok ? (
              <p className="text-xs text-destructive">{prefState.error}</p>
            ) : null}

            <Button type="submit" size="sm" disabled={isSavingPrefs}>
              {isSavingPrefs ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              Save preferences
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* Usage visibility */}
      <Card className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-ink">Your 30-day usage</p>
            <p className="text-xs text-ink-muted">
              Private to your account · billing happens directly with your chosen provider.
            </p>
          </div>
          <div className="flex gap-4 text-center">
            <div>
              <p className="text-lg font-bold text-ink">{settings.usageSummary.requestsLast30d}</p>
              <p className="text-[11px] text-ink-muted">Requests</p>
            </div>
            <div>
              <p className="text-lg font-bold text-ink">
                {settings.usageSummary.inputTokens + settings.usageSummary.outputTokens}
              </p>
              <p className="text-[11px] text-ink-muted">Tokens</p>
            </div>
          </div>
        </div>
      </Card>
    </div>
  );
}
