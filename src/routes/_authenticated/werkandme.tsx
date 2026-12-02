import { createFileRoute } from "@tanstack/react-router";
import { HeartHandshake } from "lucide-react";

export const Route = createFileRoute("/_authenticated/werkandme")({
  head: () => ({ meta: [
    { title: "WerkandMe culture platform | WerkandMe Hiring" },
    { name: "description", content: "Send new hires to the WerkandMe Culture Enablement Platform." },
    { property: "og:title", content: "WerkandMe culture platform | WerkandMe Hiring" },
    { property: "og:description", content: "Send new hires to the WerkandMe Culture Enablement Platform." },
    { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" },
  ] }),
  component: WerkandMePage,
});

function WerkandMePage() {
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="text-3xl">WerkandMe</h1>
      <div className="rounded-lg border bg-background p-6">
        <HeartHandshake className="mb-3 size-8 text-primary" />
        <p className="font-medium">Coming soon: push new hires to the Culture Enablement Platform.</p>
        <p className="mt-2 text-sm text-muted-foreground">Once connected, people you hire will move straight into WerkandMe with their profile.</p>
      </div>
    </div>
  );
}
