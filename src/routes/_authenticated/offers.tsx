import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useOrg } from "@/lib/org";
import { OFFER_LABEL, prettyDate, type OfferStatus } from "@/lib/offers";

export const Route = createFileRoute("/_authenticated/offers")({
  head: () => ({ meta: [
    { title: "Offers | WerkandMe Hiring" },
    { name: "description", content: "Every offer letter and signature document sent to applicants." },
    { property: "og:title", content: "Offers | WerkandMe Hiring" },
    { property: "og:description", content: "Every offer letter and signature document sent to applicants." },
    { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" },
  ] }),
  component: OffersPage,
});

function OffersPage() {
  const org = useOrg();
  const { data, isPending } = useQuery({
    queryKey: ["offers-list", org.orgId],
    queryFn: async () => {
      const { data, error } = await supabase.from("offers")
        .select("id, application_id, job_title, status, template_name, is_offer_letter, created_at, applications(full_name)")
        .eq("org_id", org.orgId).order("created_at", { ascending: false }).limit(200);
      if (error) throw error;
      return data ?? [];
    },
  });
  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div>
        <h1 className="text-3xl">Offers</h1>
        <p className="text-muted-foreground">Offer letters and documents sent for signature. Send new ones from an applicant's Offer tab.</p>
      </div>
      {isPending ? <p className="text-muted-foreground">Loading...</p> : !data?.length ? (
        <p className="rounded-lg border bg-background p-6 text-muted-foreground">No offers sent yet.</p>
      ) : (
        <ul className="divide-y rounded-lg border bg-background">
          {data.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 p-4">
              <div className="min-w-0">
                <Link to="/applicants" className="font-medium hover:underline">
                  {(o.applications as { full_name?: string } | null)?.full_name ?? "Applicant"}
                </Link>
                <div className="text-sm text-muted-foreground">
                  {o.template_name ?? (o.is_offer_letter ? "Offer letter" : "Document")} · {o.job_title} · {prettyDate(o.created_at)}
                </div>
              </div>
              <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium">
                {OFFER_LABEL[o.status as OfferStatus] ?? o.status}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
