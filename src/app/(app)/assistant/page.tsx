import { PersonalAssistant } from "@/features/ai/components/personal-assistant";
import {
  getPersonalAiConversations,
  getPersonalAiMessages,
  getPersonalAiProposals,
  getUserAiSettings,
} from "@/features/ai/queries";
import { getMyOutings } from "@/features/outings/queries";

export const metadata = {
  title: "AI Companion",
};

export default async function AssistantPage({
  searchParams,
}: {
  searchParams: Promise<{ c?: string }>;
}) {
  const params = await searchParams;
  const [settings, conversations, outings] = await Promise.all([
    getUserAiSettings(),
    getPersonalAiConversations(),
    getMyOutings({ limit: 20 }),
  ]);

  const initialConversationId =
    params.c && conversations.some((c) => c.id === params.c) ? params.c : null;
  const [initialMessages, initialProposals] = initialConversationId
    ? await Promise.all([
        getPersonalAiMessages(initialConversationId),
        getPersonalAiProposals(initialConversationId),
      ])
    : [[], []];

  return (
    <div className="space-y-5">
      <header className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight text-ink">AI Companion</h1>
        <p className="text-sm text-ink-muted">
          Your personal planning partner powered by Gemini or NVIDIA Nemotron.
        </p>
      </header>

      <PersonalAssistant
        settings={settings}
        conversations={conversations}
        outings={outings.map((o) => ({ id: o.id, title: o.title }))}
        initialConversationId={initialConversationId}
        initialMessages={initialMessages.map((m) => ({
          id: m.id,
          role: m.role,
          content: m.content,
        }))}
        initialProposals={initialProposals}
      />
    </div>
  );
}
