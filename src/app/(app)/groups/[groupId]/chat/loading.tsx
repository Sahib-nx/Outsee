import { Skeleton } from "@/components/ui/skeleton";

export default function GroupChatLoading() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading chat">
      <Skeleton className="h-5 w-36" />
      <Skeleton className="h-[min(70dvh,640px)] w-full rounded-xl" />
    </div>
  );
}
