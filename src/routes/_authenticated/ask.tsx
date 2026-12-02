import { createFileRoute } from "@tanstack/react-router";
import { Sparkles } from "lucide-react";
import { AskChat, AskClearChat, AskSpeakerToggle } from "@/components/ask-chat";

export const Route = createFileRoute("/_authenticated/ask")({
  head: () => ({
    meta: [
      { title: "Ask | WerkandMe Hiring" },
      { name: "description", content: "Ask the hiring assistant about your applicants and interviews." },
      { property: "og:title", content: "Ask | WerkandMe Hiring" },
      { property: "og:description", content: "Speak or type to Ask about hiring at your stores." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AskPage,
});

function AskPage() {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <div className="flex items-center justify-between">
        <h1 className="flex items-center gap-2 text-2xl font-semibold"><Sparkles className="size-5" /> Ask</h1>
        <div className="flex shrink-0 items-center gap-1"><AskSpeakerToggle /><AskClearChat /></div>
      </div>
      <AskChat />
    </div>
  );
}
