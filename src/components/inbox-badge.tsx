import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { loadReplyInbox } from "@/lib/reply-inbox.functions";
import { inboxCount } from "@/lib/reply-inbox";

export function InboxBadge({ orgId }: { orgId: string }) {
  const load = useServerFn(loadReplyInbox);
  const { data = [] } = useQuery({ queryKey: ["reply-inbox", orgId], queryFn: () => load({ data: { orgId } }), refetchInterval: 15000 });
  const count = inboxCount(data);
  return count ? <span aria-label={`${count} unread replies`} className="ml-auto inline-flex min-w-5 shrink-0 items-center justify-center rounded-full bg-destructive px-1.5 text-xs text-destructive-foreground">{count}</span> : null;
}