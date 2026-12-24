import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { getGroupAiSettings } from "@/features/ai/queries";
import { getOrCreateGroupConversationAction } from "@/features/chat/actions";
import { ChatRoom } from "@/features/chat/components/chat-room";
import { getConversationBundle } from "@/features/chat/queries";
import { getMyProfile } from "@/features/profile/queries";
import { getCurrentUser } from "@/lib/supabase/server";

export const metadata = {
  title: "Group chat",
};

export default async function GroupChatPage({ params }: { params: Promise<{ groupId: string }> }) {
  const { groupId } = await params;
  const [user, profile, convRes, groupAi] = await Promise.all([
    getCurrentUser(),
    getMyProfile(),
    getOrCreateGroupConversationAction(groupId),
    getGroupAiSettings(groupId),
  ]);

  if (!user || !convRes.ok) {
    notFound();
  }

  const bundle = await getConversationBundle(convRes.data.conversationId);
  if (!bundle) {
    notFound();
  }

  return (
    <div className="space-y-4">
      <Link
        href={`/groups/${groupId}`}
        className="inline-flex items-center gap-1.5 text-sm font-medium text-ink-muted hover:text-ink"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        Back to group
      </Link>

      <ChatRoom
        initial={bundle}
        currentUserId={user.id}
        currentUserName={profile?.display_name ?? "Member"}
        aiEnabledInChat={groupAi.enabledInChat}
      />
    </div>
  );
}
