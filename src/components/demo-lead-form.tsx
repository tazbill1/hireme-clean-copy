import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { GradientText } from "@/components/brand";
import { submitDemoLead } from "@/lib/demo-lead.functions";

export function DemoLeadForm() {
  const send = useServerFn(submitDemoLead);
  const [state, setState] = useState<"idle" | "sending" | "done">("idle");
  const [error, setError] = useState("");

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const v = (k: string) => String(f.get(k) ?? "");
    setState("sending");
    setError("");
    try {
      await send({ data: { name: v("name"), company: v("company"), email: v("email"), phone: v("phone"), stores: v("stores"), message: v("message"), website: v("website") } });
      setState("done");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      setError(msg.startsWith("[") ? "Please check your name, dealer group and email." : msg || "Something went wrong. Please try again.");
      setState("idle");
    }
  }

  return (
    <section id="tour" className="mx-auto max-w-6xl px-5 pb-16">
      <div className="grid gap-8 rounded-2xl border bg-card p-6 md:grid-cols-2 md:p-10">
        <div>
          <p className="mb-2 text-sm font-semibold uppercase tracking-wider text-sapphire">Quick tour</p>
          <h2 className="text-2xl leading-tight md:text-4xl">
            See how <GradientText>WorkwithWerk</GradientText> fits your dealer group
          </h2>
          <p className="mt-3 text-muted-foreground">
            Tell us a little about your stores and we'll reach out to set up a short walkthrough. Prefer to pick a time now?{" "}
            <a className="font-medium text-sapphire underline" href="https://calendar.app.google/6PAxqiooaYYqq9R88" target="_blank" rel="noopener noreferrer">Book a demo</a>.
          </p>
        </div>
        {state === "done" ? (
          <div className="flex items-center rounded-xl bg-muted p-6">
            <p className="text-lg">Thanks! We got your request and will be in touch soon.</p>
          </div>
        ) : (
          <form onSubmit={onSubmit} className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5"><Label htmlFor="l-name">Name</Label><Input id="l-name" name="name" required maxLength={100} autoComplete="name" /></div>
            <div className="grid gap-1.5"><Label htmlFor="l-company">Dealer group</Label><Input id="l-company" name="company" required maxLength={150} autoComplete="organization" /></div>
            <div className="grid gap-1.5"><Label htmlFor="l-email">Work email</Label><Input id="l-email" name="email" type="email" required maxLength={255} autoComplete="email" /></div>
            <div className="grid gap-1.5"><Label htmlFor="l-phone">Phone (optional)</Label><Input id="l-phone" name="phone" type="tel" maxLength={30} autoComplete="tel" /></div>
            <div className="grid gap-1.5 sm:col-span-2"><Label htmlFor="l-stores">Number of stores (optional)</Label><Input id="l-stores" name="stores" inputMode="numeric" maxLength={20} /></div>
            <div className="grid gap-1.5 sm:col-span-2"><Label htmlFor="l-msg">Anything we should know? (optional)</Label><Textarea id="l-msg" name="message" maxLength={1000} rows={3} /></div>
            <input type="text" name="website" tabIndex={-1} autoComplete="off" className="hidden" aria-hidden="true" />
            {error && <p className="text-sm text-destructive sm:col-span-2">{error}</p>}
            <Button type="submit" size="lg" className="sm:col-span-2" disabled={state === "sending"}>
              {state === "sending" ? "Sending..." : "Request a tour"}
            </Button>
          </form>
        )}
      </div>
    </section>
  );
}
