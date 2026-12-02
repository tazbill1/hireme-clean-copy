import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { getApplicationStatus } from "@/lib/public.functions";
import { Logo } from "@/components/brand";
import { ThankYouVideo } from "@/components/thank-you-video";

export const Route = createFileRoute("/v/$token")({
  loader: async ({ params }) => {
    const d = await getApplicationStatus({ data: { token: params.token } });
    if (!d) throw notFound();
    return d;
  },
  head: () => ({ meta: [{ title: "A thank-you video for you" }, { name: "description", content: "A quick thank-you from the hiring team." }, { property: "og:title", content: "A thank-you video for you" }, { property: "og:description", content: "A quick thank-you from the hiring team." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }, { name: "robots", content: "noindex" }] }),
  component: VideoPage,
});

function VideoPage() {
  const d = Route.useLoaderData();
  const { token } = Route.useParams();
  return (
    <div className="min-h-screen bg-muted px-5 py-10">
      <div className="mx-auto max-w-xl space-y-6">
        <Logo className="h-6" />
        <h1 className="text-3xl">Thanks, {d.firstName}!</h1>
        {d.thankYouVideo
          ? <ThankYouVideo url={d.thankYouVideo} storeName={d.storeName} />
          : <p className="rounded-2xl bg-background p-6 text-muted-foreground shadow-sm">This video isn't available right now.</p>}
        <Link to="/status/$token" params={{ token }} className="block text-center text-sm underline">Check your application status</Link>
      </div>
    </div>
  );
}
