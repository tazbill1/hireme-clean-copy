import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { approveOffer, getApproval, requestApproval } from "@/lib/approvals.functions";
import { APPROVAL_STAGES } from "@/lib/approvals";

/**
 * "Offers and hires need HR approval" (Settings > Applicant routing). Managers ask, HR approves.
 * Shows nothing when the group hasn't turned it on.
 */
export function ApprovalCard({ appId, status, onRefresh }: { appId: string; status: string; onRefresh: () => void }) {
  const qc = useQueryClient();
  const get = useServerFn(getApproval);
  const ask = useServerFn(requestApproval);
  const approve = useServerFn(approveOffer);
  const [busy, setBusy] = useState(false);
  const key = ["approval", appId];
  const { data } = useQuery({ queryKey: key, queryFn: () => get({ data: { applicationId: appId } }) });
  if (!data || data.state === "off") return null;
  if (data.state !== "approved" && !(APPROVAL_STAGES as readonly string[]).includes(status)) return null;

  async function run(fn: () => Promise<unknown>, done: string) {
    setBusy(true);
    try {
      await fn();
      toast.success(done);
      await qc.invalidateQueries({ queryKey: key });
      await qc.invalidateQueries({ queryKey: ["events", appId] });
      onRefresh();
    } catch (e) {
      toast.error((e as Error).message);
    }
    setBusy(false);
  }

  return (
    <div className="rounded-xl border bg-background p-3">
      <div className="mb-1 flex items-center gap-2 text-sm font-semibold">
        <ShieldCheck className={data.state === "approved" ? "size-4 text-lime" : "size-4 text-sapphire"} />
        {data.state === "approved" ? "Offer approved by HR" : "HR approval needed for an offer"}
      </div>
      {data.state === "approved" ? (
        <p className="text-xs text-muted-foreground">You can send the offer and mark them Hired.</p>
      ) : data.isHr ? (
        <>
          <p className="mb-2 text-xs text-muted-foreground">
            {data.state === "requested" ? "The manager asked you to approve an offer." : "Managers can't send an offer or mark them Hired until you approve."}
          </p>
          <Button size="sm" disabled={busy} onClick={() => run(() => approve({ data: { applicationId: appId } }), "Offer approved")}>
            {busy ? "Saving…" : "Approve offer"}
          </Button>
        </>
      ) : data.state === "requested" ? (
        <p className="text-xs text-muted-foreground">Waiting on HR. You'll get a heads-up when they approve.</p>
      ) : (
        <>
          <p className="mb-2 text-xs text-muted-foreground">Your group needs HR to approve before an offer goes out or they're marked Hired.</p>
          <Button size="sm" disabled={busy} onClick={() => run(() => ask({ data: { applicationId: appId } }), "Sent to HR")}>
            {busy ? "Sending…" : "Ask HR to approve"}
          </Button>
        </>
      )}
    </div>
  );
}
