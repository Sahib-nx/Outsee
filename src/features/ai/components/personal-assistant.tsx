"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Check,
  Copy,
  Loader2,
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
import { toast } from "@/components/ui/toast";
import { deleteAiConversationAction, resolveAiActionProposal } from "@/features/ai/actions";
import type { UserAiSettingsView } from "@/features/ai/queries";
import { AI_PERSONALITIES, AI_PROVIDERS } from "@/lib/ai/constants";
import type { AiPersonality, AiProvider } from "@/types/database";

const ACTION_TIMEOUT_MS = 12_000;

interface MessageItem {
  id: string;
  role: "user" | "assistant";
  content: string;
}

export interface ProposalItem {
  id: string;
  outingId?: string | null;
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

function proposalRedirectTab(actionType: string): string {
  if (actionType === "expense_draft") return "expenses";
  if (actionType === "equipment_item") return "equipment";
  if (actionType === "food_item") return "food";
  if (actionType === "checklist_item") return "checklists";
  return "tasks";
}

function withTimeout<T>(promise: Promise<T>, ms: number, timeoutMessage: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(timeoutMessage)), ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

export function PersonalAssistant({
  settings,
  conversations,
  outings,
  initialConversationId,
  initialMessages,
  initialProposals = [],
}: {
  settings: UserAiSettingsView;
  conversations: ConversationSummary[];
  outings: { id: string; title: string }[];
  initialConversationId: string | null;
  initialMessages: MessageItem[];
  initialProposals?: ProposalItem[];
}) {
  const router = useRouter();
  const [chatList, setChatList] = React.useState<ConversationSummary[]>(conversations);
  const [messages, setMessages] = React.useState<MessageItem[]>(initialMessages);
  const [conversationId, setConversationId] = React.useState<string | null>(initialConversationId);
  const [proposals, setProposals] = React.useState<ProposalItem[]>(
    initialProposals.filter((p) => p.status !== "rejected"),
  );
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
  const [proposalBusy, setProposalBusy] = React.useState<Record<string, "confirm" | "reject">>({});
  const [proposalErrors, setProposalErrors] = React.useState<
    Record<string, { message: string; action: "confirm" | "reject" }>
  >({});

  const deletedIdsRef = React.useRef<Set<string>>(new Set());
  const prevInitialConvRef = React.useRef<string | null>(initialConversationId);
  const abortRef = React.useRef<AbortController | null>(null);

  React.useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  // Keep sidebar list synced with server refreshes while never resurrecting optimistically deleted chats
  React.useEffect(() => {
    setChatList(conversations.filter((c) => !deletedIdsRef.current.has(c.id)));
  }, [conversations]);

  // Keep active chat state synced when navigating between saved chats (/assistant?c=A -> /assistant?c=B)
  React.useEffect(() => {
    if (prevInitialConvRef.current === initialConversationId) return;
    prevInitialConvRef.current = initialConversationId;
    setConversationId(initialConversationId);
    setMessages(initialMessages);
    setProposals(initialProposals.filter((p) => p.status !== "rejected"));
    setProposalErrors({});
    setProposalBusy({});
    setError(null);
  }, [initialConversationId, initialMessages, initialProposals]);

  const activeCred = settings.credentials[provider];
  const activeModel =
    provider === "gemini" ? settings.preferences.geminiModel : settings.preferences.nemotronModel;

  const stopGeneration = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(false);
  };

  const startNewChat = () => {
    setConversationId(null);
    setMessages([]);
    setProposals([]);
    setProposalErrors({});
    setProposalBusy({});
    setError(null);
    prevInitialConvRef.current = null;
    if (typeof window !== "undefined" && window.location.search) {
      window.history.replaceState(window.history.state, "", "/assistant");
    }
  };

  const handleDeleteConversation = async (target: ConversationSummary, index: number) => {
    if (deletedIdsRef.current.has(target.id)) return;
    deletedIdsRef.current.add(target.id);

    const wasActive = target.id === conversationId;
    const prevMessages = messages;
    const prevProposals = proposals;
    const prevUrl =
      typeof window !== "undefined"
        ? window.location.pathname + window.location.search
        : "/assistant";

    // Instant optimistic removal from sidebar list
    setError(null);
    setChatList((prev) => prev.filter((c) => c.id !== target.id));

    // If deleting the currently open chat, immediately show a new empty chat
    if (wasActive) {
      setConversationId(null);
      setMessages([]);
      setProposals([]);
      setProposalErrors({});
      setProposalBusy({});
      prevInitialConvRef.current = null;
      if (typeof window !== "undefined") {
        window.history.replaceState(window.history.state, "", "/assistant");
      }
    }

    try {
      const res = await withTimeout(
        deleteAiConversationAction(target.id),
        ACTION_TIMEOUT_MS,
        "Delete timed out. Please try again.",
      );
      if (!res.ok) {
        throw new Error(res.error);
      }
      toast.success("Chat deleted.");
      router.refresh();
    } catch (err) {
      // Roll back cleanly on failure or timeout
      deletedIdsRef.current.delete(target.id);
      setChatList((prev) => {
        if (prev.some((c) => c.id === target.id)) return prev;
        const copy = [...prev];
        copy.splice(Math.min(index, copy.length), 0, target);
        return copy;
      });
      if (wasActive) {
        setConversationId(target.id);
        setMessages(prevMessages);
        setProposals(prevProposals);
        prevInitialConvRef.current = target.id;
        if (typeof window !== "undefined") {
          window.history.replaceState(window.history.state, "", prevUrl);
        }
      }
      const msg = err instanceof Error ? err.message : "Could not delete chat. Please try again.";
      setError(msg);
      toast.error(msg);
    }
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
            const newId = meta.conversationId;
            setConversationId(newId);
            prevInitialConvRef.current = newId;
            // Immediately reflect the saved chat in history & URL so switching tabs preserves it
            setChatList((prev) =>
              prev.some((c) => c.id === newId)
                ? prev
                : [
                    {
                      id: newId,
                      title: clean.slice(0, 60),
                      outing_id: outingId || null,
                      provider,
                      model: activeModel,
                    },
                    ...prev,
                  ],
            );
            if (typeof window !== "undefined") {
              window.history.replaceState(window.history.state, "", `/assistant?c=${newId}`);
            }
          }
          if (meta.proposalId && meta.proposal) {
            const propId = meta.proposalId;
            setProposals((prev) =>
              prev.some((p) => p.id === propId)
                ? prev
                : [
                    ...prev,
                    {
                      id: propId,
                      outingId: outingId || null,
                      action_type: meta.proposal!.action_type,
                      title: meta.proposal!.title,
                      amount: meta.proposal!.amount,
                      currency: meta.proposal!.currency,
                      category: meta.proposal!.category,
                      payer_name: meta.proposal!.payer_name,
                      missing_fields: meta.proposal!.missing_fields,
                      status: "proposed",
                    },
                  ],
            );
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
    if (proposalBusy[id]) return;

    const prevSnapshot = proposals.find((p) => p.id === id);
    if (!prevSnapshot) return;

    setProposalErrors((prev) => {
      if (!prev[id]) return prev;
      const copy = { ...prev };
      delete copy[id];
      return copy;
    });

    if (decision === "reject") {
      // Optimistically dismiss immediately; stays dismissed on reload once server confirms
      setProposalBusy((prev) => ({ ...prev, [id]: "reject" }));
      setProposals((prev) => prev.filter((p) => p.id !== id));

      try {
        const res = await withTimeout(
          resolveAiActionProposal(id, "reject"),
          ACTION_TIMEOUT_MS,
          "Request timed out. Please retry.",
        );
        if (!res.ok) {
          throw new Error(res.error);
        }
        toast.success("Suggestion dismissed.");
      } catch (err) {
        // Restore card with clear error + Retry button
        setProposals((prev) => (prev.some((p) => p.id === id) ? prev : [...prev, prevSnapshot]));
        const message =
          err instanceof Error ? err.message : "Could not dismiss suggestion. Please retry.";
        setProposalErrors((prev) => ({ ...prev, [id]: { message, action: "reject" } }));
        toast.error(message);
      } finally {
        setProposalBusy((prev) => {
          const copy = { ...prev };
          delete copy[id];
          return copy;
        });
      }
      return;
    }

    // Confirm (Add): show loading ONLY on Add button, disable both buttons to stop double taps
    setProposalBusy((prev) => ({ ...prev, [id]: "confirm" }));
    try {
      const res = await withTimeout(
        resolveAiActionProposal(id, "confirm"),
        ACTION_TIMEOUT_MS,
        "Request timed out. Retry safely — duplicates are prevented.",
      );
      if (!res.ok) {
        throw new Error(res.error);
      }
      setProposals((prev) =>
        prev.map((p) =>
          p.id === id
            ? { ...p, status: "confirmed", outingId: res.data.outingId ?? p.outingId }
            : p,
        ),
      );
      toast.success(
        prevSnapshot.action_type === "expense_draft"
          ? "Ready to review in Expenses."
          : "Added to outing.",
      );
      router.refresh();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Could not add suggestion. Please retry.";
      setProposalErrors((prev) => ({ ...prev, [id]: { message, action: "confirm" } }));
      toast.error(message);
    } finally {
      setProposalBusy((prev) => {
        const copy = { ...prev };
        delete copy[id];
        return copy;
      });
    }
  };

  const handleCopy = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text).catch(() => undefined);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  return (
    <div className="grid gap-5 lg:grid-cols-[260px_1fr]">
      {/* History sidebar */}
      <aside className="space-y-3">
        <Button size="sm" className="min-h-[44px] w-full" onClick={startNewChat}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          New chat
        </Button>
        <Button asChild size="sm" variant="outline" className="min-h-[44px] w-full">
          <Link href="/settings/ai">
            <Settings className="h-4 w-4" aria-hidden="true" />
            AI Settings
          </Link>
        </Button>

        <div className="space-y-1">
          {chatList.map((c, index) => (
            <div
              key={c.id}
              className={`flex min-h-[44px] items-center justify-between gap-1 rounded-lg pl-2.5 text-xs ${
                c.id === conversationId ? "bg-accent-soft text-accent" : "hover:bg-surface-muted"
              }`}
            >
              <Link
                href={`/assistant?c=${c.id}`}
                className="flex min-h-[44px] min-w-0 flex-1 items-center truncate font-medium"
              >
                <span className="truncate">{c.title}</span>
              </Link>
              <button
                type="button"
                aria-label={`Delete ${c.title}`}
                onClick={() => void handleDeleteConversation(c, index)}
                className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg text-ink-subtle transition-colors active:scale-95 active:bg-destructive-soft hover:text-destructive"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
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
              className="h-9 text-xs"
            >
              <option value="gemini">Gemini</option>
              <option value="nemotron">Nemotron</option>
            </Select>
            <Select
              aria-label="Personality"
              value={personality}
              onChange={(e) => setPersonality(e.target.value as AiPersonality)}
              className="h-9 text-xs"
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
                className="h-9 max-w-[160px] text-xs"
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
              <Button asChild size="sm" className="mt-3 min-h-[44px]">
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
                    className="min-h-[44px] rounded-xl border border-border bg-surface-muted/40 p-3 text-left text-xs text-ink transition-colors active:scale-[0.98] hover:border-border-strong hover:bg-surface-muted"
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
                    className="mt-1 inline-flex min-h-[36px] items-center gap-1 px-1 text-[11px] text-ink-muted hover:text-ink"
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
          {proposals.map((p) => {
            const busyAction = proposalBusy[p.id];
            const isBusy = Boolean(busyAction);
            const propError = proposalErrors[p.id];
            const targetOutingId = p.outingId ?? outingId;
            const targetTab = proposalRedirectTab(p.action_type);

            return (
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
                    {p.amount !== undefined
                      ? `${p.currency ?? "INR"} ${p.amount}`
                      : "Amount needed"}
                    {p.category ? ` · ${p.category}` : ""}
                    {p.payer_name ? ` · Paid by ${p.payer_name}` : " · Payer needed"}
                  </p>
                ) : null}

                {propError ? (
                  <div
                    role="alert"
                    className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-destructive-soft px-2.5 py-2 text-xs text-destructive"
                  >
                    <span>{propError.message}</span>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleProposal(p.id, propError.action)}
                      className="inline-flex min-h-[36px] items-center gap-1 font-semibold underline active:scale-95"
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                      Retry
                    </button>
                  </div>
                ) : null}

                {p.status === "proposed" ? (
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      disabled={isBusy}
                      aria-busy={busyAction === "confirm" ? true : undefined}
                      onClick={() => void handleProposal(p.id, "confirm")}
                      className="min-h-[44px] px-4 active:scale-[0.97]"
                    >
                      {busyAction === "confirm" ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                          Adding…
                        </>
                      ) : p.action_type === "expense_draft" ? (
                        "Review in Expenses"
                      ) : (
                        "Confirm & add"
                      )}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={isBusy}
                      aria-busy={busyAction === "reject" ? true : undefined}
                      onClick={() => void handleProposal(p.id, "reject")}
                      className="min-h-[44px] px-4 active:scale-[0.97]"
                    >
                      {busyAction === "reject" ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                          Dismissing…
                        </>
                      ) : (
                        <>
                          <X className="h-4 w-4" aria-hidden="true" />
                          Dismiss
                        </>
                      )}
                    </Button>
                  </div>
                ) : (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Badge variant="accent">
                      <Check className="mr-1 h-3 w-3" aria-hidden="true" />
                      Added
                    </Badge>
                    {targetOutingId ? (
                      <Link
                        href={`/outings/${targetOutingId}?tab=${targetTab}`}
                        className="inline-flex min-h-[36px] items-center font-medium text-accent underline underline-offset-2"
                      >
                        View in {targetTab}
                      </Link>
                    ) : null}
                  </div>
                )}
              </div>
            );
          })}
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
                className="inline-flex min-h-[36px] items-center gap-1 font-medium underline"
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
            className="min-h-[44px] flex-1"
          />
          {streaming ? (
            <Button
              type="button"
              size="icon"
              variant="outline"
              aria-label="Stop generation"
              onClick={stopGeneration}
              className="h-11 w-11 shrink-0"
            >
              <Square className="h-4 w-4 fill-current" />
            </Button>
          ) : (
            <Button
              type="submit"
              size="icon"
              aria-label="Send prompt"
              disabled={!prompt.trim()}
              className="h-11 w-11 shrink-0"
            >
              <Send className="h-4 w-4" />
            </Button>
          )}
        </form>
      </Card>
    </div>
  );
}
