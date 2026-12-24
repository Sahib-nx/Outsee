import { Skeleton } from "@/components/ui/skeleton";

export default function NewGroupLoading() {
  return (
    <div
      className="mx-auto max-w-xl space-y-6"
      aria-busy="true"
      aria-label="Loading new group form"
    >
      <Skeleton className="h-8 w-44" />
      <Skeleton className="h-80 w-full rounded-xl" />
    </div>
  );
}
