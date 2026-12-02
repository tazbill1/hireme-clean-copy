import { useEffect, useState } from "react";
import { Check, X, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { GradientText } from "@/components/brand";

export const DEMO_URL = "https://calendar.app.google/6PAxqiooaYYqq9R88";

const partners = ["Indeed", "Google for Jobs", "ZipRecruiter", "Twilio", "BoldSign"];

export function TrustStrip() {
  return (
    <div className="mt-10 border-t pt-6">
      <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Works with the tools you already use</p>
      <ul className="flex flex-wrap gap-x-6 gap-y-2 text-sm font-semibold text-foreground/70">
        {partners.map((p) => <li key={p}>{p}</li>)}
      </ul>
    </div>
  );
}

const chat: { from: "penny" | "me"; text: string; video?: boolean }[] = [
  { from: "penny", text: "Hi Marcus! I'm Penny with ABC Motors Dallas. Thanks for applying for Service Tech. 🙌" },
  { from: "penny", text: "A quick hello from our GM:", video: true },
  { from: "penny", text: "Do you have 2 minutes for a few quick questions? Reply YES to start." },
  { from: "me", text: "YES" },
  { from: "penny", text: "Great! Do you hold any ASE certifications?" },
  { from: "me", text: "Yep, A4 and A5" },
  { from: "penny", text: "Nice. I'll pass this to the service manager. Expect a text today about an interview time." },
];

function PhoneMockup() {
  const [shown, setShown] = useState(2);
  useEffect(() => {
    const t = setInterval(() => setShown((n) => (n >= chat.length ? 2 : n + 1)), 1800);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="mx-auto w-full max-w-[300px] rounded-[2.5rem] border-8 border-navy bg-background p-3 shadow-xl">
      <div className="mb-2 border-b pb-2 text-center text-xs text-muted-foreground">Penny · ABC Motors Dallas</div>
      <div className="flex h-[400px] flex-col justify-end gap-2 overflow-hidden">
        {chat.slice(0, shown).map((m, i) => (
          <div key={i} className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm animate-in fade-in slide-in-from-bottom-2 ${m.from === "me" ? "self-end bg-sapphire text-navy-foreground" : "self-start bg-muted"}`}>
            {m.text}
            {m.video && (
              <div className="mt-2 flex h-20 items-center justify-center rounded-lg bg-navy text-navy-foreground"><Play className="size-6" /></div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

const stores = [
  { name: "Dallas", apps: 42, contact: "1m 48s", ret: "94%" },
  { name: "Fort Worth", apps: 31, contact: "2m 05s", ret: "91%" },
  { name: "Sugar Land", apps: 27, contact: "1m 52s", ret: "89%" },
  { name: "Plano", apps: 19, contact: "2m 11s", ret: "96%" },
];

function DashboardPreview() {
  return (
    <div className="rounded-2xl border bg-card p-5 shadow-sm">
      <p className="text-sm font-semibold">Every store at a glance</p>
      <p className="text-xs text-muted-foreground">This month · 4 of 12 stores</p>
      <div className="mt-4 grid grid-cols-4 gap-2 text-xs font-semibold text-muted-foreground">
        <span>Store</span><span className="text-right">Applicants</span><span className="text-right">First text</span><span className="text-right">90-day</span>
      </div>
      {stores.map((s) => (
        <div key={s.name} className="grid grid-cols-4 gap-2 border-t py-2 text-sm">
          <span className="font-medium">{s.name}</span><span className="text-right">{s.apps}</span><span className="text-right">{s.contact}</span><span className="text-right text-sapphire">{s.ret}</span>
        </div>
      ))}
    </div>
  );
}

export function ProductProof() {
  return (
    <section className="mx-auto max-w-6xl px-5 py-16">
      <p className="mb-2 text-sm font-semibold uppercase tracking-wider text-sapphire">See it in action</p>
      <h2 className="max-w-2xl text-2xl leading-tight md:text-4xl">Applicants hear from you in <GradientText>under two minutes.</GradientText></h2>
      <div className="mt-10 grid items-center gap-10 md:grid-cols-2">
        <PhoneMockup />
        <div className="space-y-4">
          <DashboardPreview />
          <p className="text-muted-foreground">Penny greets every applicant by text, shares your GM's welcome video, and runs a 2-minute screening. Your managers see who's ready, store by store.</p>
        </div>
      </div>
    </section>
  );
}

const pains = [
  { old: "15-minute desktop applications lose 80%+ of candidates.", now: "60-second mobile apply", text: "Techs and salespeople apply from their phone before lunch ends." },
  { old: "Emails sit unread while the dealer down the street calls first.", now: "Instant text response", text: "Penny reaches candidates in minutes, day or night." },
  { old: "GMs never log into the clunky desktop portal.", now: "One-tap manager review", text: "Managers reply 1 or 2 by text right from the showroom floor." },
  { old: "Turnover shows up after it's too late.", now: "30/60/90 retention check-ins", text: "Automatic check-ins flag risk early to protect your hiring spend." },
];

export function PainVsSolution() {
  return (
    <section className="bg-muted/50 py-16">
      <div className="mx-auto max-w-6xl px-5">
        <h2 className="max-w-2xl text-2xl leading-tight md:text-4xl">Built for how dealerships <GradientText>actually hire.</GradientText></h2>
        <div className="mt-8 grid gap-4 md:grid-cols-2">
          {pains.map((p) => (
            <div key={p.now} className="rounded-2xl border bg-card p-6">
              <p className="flex gap-2 text-sm text-muted-foreground"><X className="mt-0.5 size-4 shrink-0 text-destructive" />{p.old}</p>
              <p className="mt-3 flex gap-2 text-lg font-semibold"><Check className="mt-1 size-5 shrink-0 text-sapphire" />{p.now}</p>
              <p className="mt-1 pl-7 text-sm text-muted-foreground">{p.text}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

export function StickyCta() {
  const [show, setShow] = useState(false);
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    const on = () => setShow(window.scrollY > 700);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
  if (!show || closed) return null;
  return (
    <div className="fixed inset-x-0 bottom-0 z-40 border-t bg-background/95 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur animate-in slide-in-from-bottom">
      <div className="mx-auto flex max-w-6xl items-center gap-3">
        <p className="hidden flex-1 text-sm font-medium sm:block">See how WorkwithWerk fits your dealer group.</p>
        <Button className="flex-1 sm:flex-none" asChild><a href={DEMO_URL} target="_blank" rel="noopener noreferrer">Book 15-Min Demo</a></Button>
        <Button variant="outline" className="flex-1 sm:flex-none" asChild><a href="#tour">Request Group Tour</a></Button>
        <button aria-label="Close" className="p-1 text-muted-foreground" onClick={() => setClosed(true)}><X className="size-4" /></button>
      </div>
    </div>
  );
}
