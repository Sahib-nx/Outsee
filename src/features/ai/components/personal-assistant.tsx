"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Check,
  Copy,
  Plus,
  RotateCcw,
  Send,
  Settings,
  Sparkles,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { deleteAiConversationAction, resolveAiActionProposal } from "@/features/ai/actions";
import type { UserAiSettingsView } from "@/features/ai/queries";
import { AI_PERSONALITIES, AI_PROVIDERS } from "@/lib/ai/constants";
import type { AiPersonality, AiProvider } from "@/types/database";

interface MessageItem {
  id: string;
  role: "user" | "assistant";
  content: string;
}

interface ProposalItem {
  id: string;
  action_type: string;
  title: string;
  amount?: number;
  currency?: string;
  category?: string;
  payer_name?: string;
  missing_fields?: ("amount" | "payer")[];
  status: "proposed" | "confirmed" | "rejected";
}

interface ConversationSummary {
  id: string;
  title: string;
  outing_id: string | null;
  provider: AiProvider;
  model: string;
}

const SUGGESTED_PROMPTS = [
  "Build a lightweight packing list for a 2-day ridge trek",
  "Suggest easy vegetarian camping meals for 4 friends",
  "Explain how I should budget food, fuel, and stays",
  "Give me 5 fun icebreakers for a road trip crew",
];

export function PersonalAssistant({
  settings,
  conversations,
  outings,
  initialConversationId,
  initialMessages,
}: {
  settings: UserAiSettingsView;
  conversations: ConversationSummary[];
  outings: { id: string; title: string }[];
  initialConversationId: string | null;
  initialMessages: MessageItem[];
}) {
  const router = useRouter();
  const [messages, setMessages] = React.useState<MessageItem[]>(initialMessages);
  const [conversationId, setConversationId] = React.useState<string | null>(initialConversationId);
  const [provider, setProvider] = React.useState<AiProvider>(settings.preferences.defaultProvider);
  const [personality, setPersonality] = React.useState<AiPersonality>(
    settings.preferences.personality,
  );
  const [outingId, setOutingId] = React.useState<string>(outings[0]?.id ?? "");
  const [prompt, setPrompt] = React.useState("");
  const [streaming, setStreaming] = React.useState(false);
  const [takingLong, setTakingLong] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [lastPrompt, setLastPrompt] = React.useState<string | null>(null);
  const [copiedId, setCopiedId] = React.useState<string | null>(null);
  const [proposals, setProposals] = React.useState<ProposalItem[]>([]);

  const abortRef = React.useRef<AbortController | null>(null);
  React.useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);
  const activeCred = settings.credentials[provider];
  const activeModel =
    provider === "gemini" ? settings.preferences.geminiModel : settings.preferences.nemotronModel;

  const stopGeneration = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(false);
  };

  const sendPrompt = async (text: string, opts?: { isRetry?: boolean }) => {
    const clean = text.trim();
    if (!clean || streaming) return;
    setError(null);
    setLastPrompt(clean);
    if (!opts?.isRetry) setPrompt("");
    setTakingLong(false);

    const userMsgId = `u-${crypto.randomUUID()}`;
    const assistantMsgId = `a-${crypto.randomUUID()}`;
    setMessages((prev) =>
      opts?.isRetry
        ? [...prev, { id: assistantMsgId, role: "assistant", content: "" }]
        : [
            ...prev,
            { id: userMsgId, role: "user", content: clean },
            { id: assistantMsgId, role: "assistant", content: "" },
          ],
    );

    const controller = new AbortController();
    abortRef.current = controller;
    setStreaming(true);
    const slowTimer = setTimeout(() => setTakingLong(true), 5000);

    try {
      const res = await fetch("/api/ai/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: clean,
          provider,
          model: activeModel,
          personality,
          aiConversationId: conversationId,
          outingId: outingId || null,
          mode: "personal",
        }),
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        const errJson = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(errJson?.error ?? "AI request failed.");
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let accumulated = "";
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        accumulated += decoder.decode(value, { stream: true });
        const visible = accumulated
          .replace(/\n*<!--OUTSEE_META:[\s\S]*?-->/g, "")
          .replace(/\n*<!--OUTSEE_ERROR:[\s\S]*?-->/g, "");
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantMsgId ? { ...m, content: visible } : m)),
        );
      }

      // Check structured stream error marker (prevents blank/failed messages from looking successful)
      const errMatch = accumulated.match(/<!--OUTSEE_ERROR:([\s\S]*?)-->/);
      if (errMatch?.[1]) {
        const errPayload = JSON.parse(errMatch[1]) as { error?: string };
        throw new Error(errPayload.error ?? "AI generation failed. Please retry.");
      }

      const finalVisible = accumulated
        .replace(/\n*<!--OUTSEE_META:[\s\S]*?-->/g, "")
        .replace(/\n*<!--OUTSEE_ERROR:[\s\S]*?-->/g, "")
        .trim();
      if (!finalVisible) {
        throw new Error("The selected AI provider returned an empty response. Please retry.");
      }

      const metaMatch = accumulated.match(/<!--OUTSEE_META:([\s\S]*?)-->/);
      if (metaMatch?.[1]) {
        try {
          const meta = JSON.parse(metaMatch[1]) as {
            conversationId?: string | null;
            proposalId?: string | null;
            proposal?: {
              action_type: string;
              title: string;
              amount?: number;
              currency?: string;
              category?: string;
              payer_name?: string;
              missing_fields?: ("amount" | "payer")[];
            } | null;
          };
          if (meta.conversationId && !conversationId) {
            setConversationId(meta.conversationId);
          }
          if (meta.proposalId && meta.proposal) {
            setProposals((prev) => [
              ...prev,
              {
                id: meta.proposalId!,
                action_type: meta.proposal!.action_type,
                title: meta.proposal!.title,
                amount: meta.proposal!.amount,
                currency: meta.proposal!.currency,
                category: meta.proposal!.category,
                payer_name: meta.proposal!.payer_name,
                missing_fields: meta.proposal!.missing_fields,
                status: "proposed",
              },
            ]);
          }
        } catch {
          // Ignore metadata parse failure
        }
      }
      router.refresh();
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        setError("Generation stopped.");
        setMessages((prev) => prev.filter((m) => m.id !== assistantMsgId || m.content.length > 0));
      } else {
        setError(err instanceof Error ? err.message : "Could not reach AI provider.");
        setMessages((prev) => prev.filter((m) => m.id !== assistantMsgId || m.content.length > 0));
      }
    } finally {
      clearTimeout(slowTimer);
      setTakingLong(false);
      abortRef.current = null;
      setStreaming(false);
    }
  };

  const handleProposal = async (id: string, decision: "confirm" | "reject") => {
    const res = await resolveAiActionProposal(id, decision);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setProposals((prev) =>
      prev.map((p) =>
        p.id === id ? { ...p, status: decision === "confirm" ? "confirmed" : "rejected" } : p,
      ),
    );
    if (decision === "confirm" && res.data.outingId && res.data.redirectTab) {
      router.push(`/outings/${res.data.outingId}?tab=${res.data.redirectTab}`);
    }
  };

  const handleCopy = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text).catch(() => undefined);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  return (
    <div className="grid gap-5 lg:grid-cols-[240px_1fr]">
      {/* History sidebar */}
      <aside className="space-y-3">
        <Button
          size="sm"
          className="w-full"
          onClick={() => {
            setConversationId(null);
            setMessages([]);
            setProposals([]);
            setError(null);
          }}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          New chat
        </Button>
        <Button asChild size="sm" variant="outline" className="w-full">
          <Link href="/settings/ai">
            <Settings className="h-4 w-4" aria-hidden="true" />
            AI Settings
          </Link>
        </Button>

        <div className="space-y-1">
          {conversations.map((c) => (
            <div
              key={c.id}
              className={`flex items-center justify-between gap-1 rounded-lg px-2.5 py-2 text-xs ${
                c.id === conversationId ? "bg-accent-soft text-accent" : "hover:bg-surface-muted"
              }`}
            >
              <Link href={`/assistant?c=${c.id}`} className="min-w-0 flex-1 truncate font-medium">
                {c.title}
              </Link>
              <button
                type="button"
                aria-label={`Delete ${c.title}`}
                onClick={async () => {
                  await deleteAiConversationAction(c.id);
                  if (c.id === conversationId) {
                    setConversationId(null);
                    setMessages([]);
                  }
                  router.refresh();
                }}
                className="text-ink-subtle hover:text-destructive"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
          ))}
        </div>
      </aside>

      {/* Main chat surface */}
      <Card className="flex h-[min(74dvh,680px)] flex-col overflow-hidden">
        {/* Controls header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <Sparkles className="h-4 w-4 text-accent" aria-hidden="true" />
            <span className="text-sm font-semibold text-ink">Outsee AI</span>
            <Badge variant={activeCred.hasKey ? "accent" : "warm"}>
              {AI_PROVIDERS[provider].shortName} · {activeCred.hasKey ? "Key saved" : "Missing key"}
            </Badge>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Select
              aria-label="AI provider"
              value={provider}
              onChange={(e) => setProvider(e.target.value as AiProvider)}
              className="h-8 text-xs"
            >
              <option value="gemini">Gemini</option>
              <option value="nemotron">Nemotron</option>
            </Select>
            <Select
              aria-label="Personality"
              value={personality}
              onChange={(e) => setPersonality(e.target.value as AiPersonality)}
              className="h-8 text-xs"
            >
              {AI_PERSONALITIES.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </Select>
            {outings.length > 0 ? (
              <Select
                aria-label="Outing context"
                value={outingId}
                onChange={(e) => setOutingId(e.target.value)}
                className="h-8 max-w-[160px] text-xs"
              >
                <option value="">No outing context</option>
                {outings.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.title}
                  </option>
                ))}
              </Select>
            ) : null}
          </div>
        </div>

        {/* Message stream */}
        <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
          {!activeCred.hasKey ? (
            <div className="rounded-xl border border-warm/30 bg-warm-soft p-4 text-sm">
              <p className="font-semibold text-ink">
                Add your {AI_PROVIDERS[provider].name} API key to start
              </p>
              <p className="mt-1 text-xs text-ink-muted">
                Outsee uses Bring Your Own Key (encrypted with AES-256-GCM on the server).
              </p>
              <Button asChild size="sm" className="mt-3">
                <Link href="/settings/ai">Open AI Settings</Link>
              </Button>
            </div>
          ) : null}

          {messages.length === 0 ? (
            <div className="space-y-3 pt-4">
              <p className="text-center text-sm text-ink-muted">
                Ask me anything about your upcoming outing — I&apos;m an AI companion here to help
                plan, summarize, and brainstorm.
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                {SUGGESTED_PROMPTS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => void sendPrompt(q)}
                    className="rounded-xl border border-border bg-surface-muted/40 p-3 text-left text-xs text-ink transition-colors hover:border-border-strong hover:bg-surface-muted"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((m) => (
              <div
                key={m.id}
                className={`flex flex-col ${m.role === "user" ? "items-end" : "items-start"}`}
              >
                <div
                  className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm ${
                    m.role === "user"
                      ? "bg-accent text-accent-ink"
                      : "border border-border bg-surface-muted text-ink"
                  }`}
                >
                  {m.role === "assistant" ? (
                    <span className="mb-1 block text-[10px] font-semibold uppercase tracking-wide text-accent">
                      AI Companion
                    </span>
                  ) : null}
                  <p className="whitespace-pre-wrap break-words">
                    {m.content ||
                      (streaming ? (takingLong ? "Still generating response…" : "Thinking…") : "")}
                  </p>
                </div>
                {m.role === "assistant" && m.content ? (
                  <button
                    type="button"
                    onClick={() => void handleCopy(m.id, m.content)}
                    className="mt-1 inline-flex items-center gap-1 text-[11px] text-ink-muted hover:text-ink"
                  >
                    {copiedId === m.id ? (
                      <Check className="h-3 w-3" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    {copiedId === m.id ? "Copied" : "Copy"}
                  </button>
                ) : null}
              </div>
            ))
          )}

          {/* Action proposals requiring explicit user confirmation */}
          {proposals.map((p) => (
            <div
              key={p.id}
              className="rounded-xl border border-accent/30 bg-accent-soft/60 p-3 text-xs"
            >
              <p className="font-semibold text-ink">
                {p.action_type === "expense_draft"
                  ? `Expense detected: ${p.title}`
                  : `Suggested action (${p.action_type.replace("_", " ")}): ${p.title}`}
              </p>
              {p.action_type === "expense_draft" ? (
                <p className="mt-1 text-ink-muted">
                  {p.amount !== undefined ? `${p.currency ?? "INR"} ${p.amount}` : "Amount needed"}
                  {p.category ? ` · ${p.category}` : ""}
                  {p.payer_name ? ` · Paid by ${p.payer_name}` : " · Payer needed"}
                </p>
              ) : null}
              {p.status === "proposed" ? (
                <div className="mt-2 flex gap-2">
                  <Button size="sm" onClick={() => void handleProposal(p.id, "confirm")}>
                    {p.action_type === "expense_draft" ? "Review in Expenses" : "Confirm & add"}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void handleProposal(p.id, "reject")}
                  >
                    <X className="h-3 w-3" />
                    Dismiss
                  </Button>
                </div>
              ) : (
                <Badge
                  className="mt-2 capitalize"
                  variant={p.status === "confirmed" ? "accent" : "outline"}
                >
                  {p.status}
                </Badge>
              )}
            </div>
          ))}
        </div>

        {error ? (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 bg-destructive-soft px-3 py-2 text-xs text-destructive"
          >
            <span>{error}</span>
            {lastPrompt && !streaming ? (
              <button
                type="button"
                onClick={() => void sendPrompt(lastPrompt, { isRetry: true })}
                className="inline-flex items-center gap-1 font-medium underline"
              >
                <RotateCcw className="h-3 w-3" /> Retry
              </button>
            ) : null}
          </div>
        ) : null}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendPrompt(prompt);
          }}
          className="flex items-center gap-2 border-t border-border p-3"
        >
          <Input
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Ask Outsee AI to plan, summarize, or brainstorm…"
            disabled={streaming}
            className="flex-1"
          />
          {streaming ? (
            <Button
              type="button"
              size="icon"
              variant="outline"
              aria-label="Stop generation"
              onClick={stopGeneration}
            >
              <Square className="h-4 w-4 fill-current" />
            </Button>
          ) : (
            <Button type="submit" size="icon" aria-label="Send prompt" disabled={!prompt.trim()}>
              <Send className="h-4 w-4" />
            </Button>
          )}
        </form>
      </Card>
    </div>
  );
}
