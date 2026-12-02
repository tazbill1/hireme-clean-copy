import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Mail, MessageSquare } from "lucide-react";
import { loadReplyInbox } from "@/lib/reply-inbox.functions";
import { useOrg } from "@/lib/org";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_authenticated/inbox")({
  head: () => ({ meta: [{ title: "Inbox | hireme by WerkandMe" }, { name: "description", content: "Unread applicant replies assigned to you at your stores." }, { property: "og:title", content: "Inbox | hireme by WerkandMe" }, { property: "og:description", content: "Review and respond to your unread applicant conversations." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: Inbox,
});

function Inbox() {
  const org = useOrg(); const load = useServerFn(loadReplyInbox);
  const { data = [], isPending, error, refetch } = useQuery({ queryKey: ["reply-inbox", org.orgId], queryFn: () => load({ data: { orgId: org.orgId } }), refetchInterval: 15000 });
  return <div className="space-y-5"><h1 className="text-3xl">Inbox</h1>
    {error ? <div role="alert">Couldn't load your inbox. <Button variant="outline" size="sm" onClick={() => void refetch()}>Try again</Button></div> : isPending ? <p className="text-muted-foreground">Loading…</p> : !data.length ? <p className="text-muted-foreground">No unread replies.</p> : <ul className="divide-y border-y">
      {data.map(r => <li key={r.application_id}><Link to="/applicants" search={{ applicant: r.application_id, tab: "messages" }} className="flex min-w-0 gap-3 py-4">
        {r.channel === "email" ? <Mail className="mt-1 size-4 shrink-0 text-primary" /> : <MessageSquare className="mt-1 size-4 shrink-0 text-primary" />}
        <div className="min-w-0 flex-1 space-y-1"><div className="flex flex-wrap items-center justify-between gap-2"><span className="font-semibold">{r.full_name}</span><span className="rounded-full bg-destructive px-2 text-xs text-destructive-foreground">{r.unread_count}</span></div><p className="text-xs text-muted-foreground">{r.store_name} · {new Date(r.latest_at).toLocaleString()}</p><p className="line-clamp-2 break-words text-sm [overflow-wrap:anywhere]">{r.body}</p></div>
      </Link></li>)}
    </ul>}
  </div>;
}