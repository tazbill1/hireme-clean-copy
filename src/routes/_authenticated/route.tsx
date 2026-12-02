import { createFileRoute, Link, Outlet, redirect, useLocation, useMatches, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { LayoutDashboard, Briefcase, Users, Building2, Globe, LogOut, Shield, Menu, CalendarDays, BarChart3, UserCog, FileText, Plug, ClipboardList, Sparkles, UserPlus, QrCode, ClipboardCheck, ChevronDown, Settings, Mail, FileSignature, HeartHandshake, Waves , MessagesSquare } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Logo } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTrigger } from "@/components/ui/sheet";
import { meQuery, OrgContext, type OrgCtx } from "@/lib/org";
import { useMessagingMode } from "@/lib/texting-mode";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { AskBubble, AskHeaderButton, AskProvider } from "@/components/ask-chat";
import { NotificationBell } from "@/components/notification-bell";
import { applyStageSettings, stagesFrom } from "@/lib/stages";
import { canSeeNav } from "@/lib/nav";
import { InboxBadge } from "@/components/inbox-badge";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async () => {
    const { data } = await supabase.auth.getUser();
    if (!data.user) throw redirect({ to: "/auth" });
  },
  component: Layout,
});

type NavItem = { to: string; label: string; icon: typeof Users; external?: boolean };
const dashboard: NavItem = { to: "/dashboard", label: "Dashboard", icon: LayoutDashboard };
/** Ordered to follow the employee lifecycle. "external" items open the careers site in a new tab. */
const sections: { id: string; label: string; items: NavItem[] }[] = [
  { id: "recruiting", label: "Recruitment", items: [
    { to: "/jobs", label: "Jobs", icon: Briefcase },
    { to: "/events", label: "Recruiting events", icon: QrCode },
    { to: "/referrals", label: "Referrals", icon: UserPlus },
  ] },
  { id: "hiring", label: "Hiring", items: [
    { to: "/applicants", label: "Applicants", icon: Users },
    { to: "/consents", label: "Applicant consents", icon: Shield },
    { to: "/calendar", label: "Interviews", icon: CalendarDays },
    { to: "/interview-kits", label: "Interview kits", icon: ClipboardList },
    { to: "/offers", label: "Offers", icon: FileSignature },
  ] },
  { id: "people", label: "People", items: [
    { to: "/adverse-actions", label: "Adverse-action", icon: FileText },
    { to: "/new-hires", label: "HR onboarding", icon: ClipboardCheck },
    { to: "/werkandme", label: "WerkandMe", icon: HeartHandshake },
    { to: "/talent-pool", label: "Talent pool", icon: Waves },
  ] },
  { id: "insights", label: "Insights", items: [
    { to: "/analytics", label: "Analytics", icon: BarChart3 },
    { to: "/ask", label: "Ask", icon: Sparkles },
    { to: "/sent-messages", label: "Sent messages", icon: Mail },
  ] },
  { id: "settings", label: "Settings", items: [
    { to: "/stores", label: "Stores", icon: Building2 },
    { to: "/team", label: "Team", icon: UserCog },
    { to: "/integrations", label: "Integrations", icon: Plug },
    { to: "/settings", label: "Settings", icon: Settings },
    { to: "careers", label: "Careers site", icon: Globe, external: true },
  ] },
];
/** Pages reached from another menu item still highlight it. */
const ALIASES: Record<string, string> = { "/status-rules": "/settings", "/templates": "/settings", "/automations": "/settings", "/onboarding-templates": "/settings", "/duplicates": "/applicants" };
const SECTIONS_KEY = "wm_nav_open_section";

/** GMs and hiring managers only work in their assigned stores. */
const isStoreRole = (role?: string) => role === "dealer_manager" || role === "hiring_manager";

function Layout() {
  const { data: me, isLoading } = useQuery(meQuery);
  const loc = useLocation();
  // The route actually being rendered (stays in sync with <Outlet />, unlike the pending location).
  const leafId = useMatches({ select: (m) => m[m.length - 1]?.routeId });
  const navigate = useNavigate();
  const [orgId, setOrgId] = useState<string | null>(null);

  useEffect(() => {
    const saved = localStorage.getItem("wm_org");
    if (saved) setOrgId(saved);
  }, []);

  const membership = me?.memberships.find((m) => m.org_id === orgId) ?? me?.memberships[0];
  const needsOnboarding = me && !membership && !me.isPlatformAdmin;

  useEffect(() => {
    if (needsOnboarding && loc.pathname !== "/onboarding") navigate({ to: "/onboarding" });
  }, [needsOnboarding, loc.pathname, navigate]);

  const storeRole = !me?.isPlatformAdmin && isStoreRole(membership?.role);
  const { data: scopeCount } = useQuery({
    queryKey: ["my-scopes", membership?.org_id, me?.user.id],
    enabled: !!storeRole && !!membership && !!me,
    queryFn: async () => {
      const { data: m } = await supabase.from("org_members").select("id").eq("org_id", membership!.org_id).eq("user_id", me!.user.id).maybeSingle();
      if (!m) return 0;
      const { count } = await supabase.from("org_member_scopes").select("id", { count: "exact", head: true }).eq("member_id", m.id);
      return count ?? 0;
    },
  });
  const unassigned = !!storeRole && scopeCount === 0;
  // The group's own stage names (Settings > Applicant routing); built-in names until they load.
  const { data: stageSettings } = useQuery({
    queryKey: ["stage-settings", membership?.org_id],
    enabled: !!membership,
    queryFn: async () => {
      const { data } = await supabase.from("messaging_settings").select("automations").eq("org_id", membership!.org_id).maybeSingle();
      return stagesFrom(data?.automations);
    },
  });
  applyStageSettings(stageSettings ?? {});

  if (isLoading || !me) return <div className="p-10 text-muted-foreground">Loading...</div>;

  const ctx: OrgCtx | null = membership ? {
    orgId: membership.org_id, orgName: membership.organizations?.name ?? "",
    orgSlug: membership.organizations?.slug ?? "", role: membership.role, isPlatformAdmin: me.isPlatformAdmin,
  } : null;

  // Group pages only render once a dealer group exists; onboarding and the admin console never need one.
  const groupFree = leafId === "/_authenticated/onboarding" || leafId === "/_authenticated/platform";
  let body: React.ReactNode = <Outlet />;
  if (ctx && !groupFree && unassigned) {
    body = <div className="p-8"><p>You're not assigned to a store yet. Ask your admin.</p></div>;
  } else if (!ctx && !groupFree) {
    body = needsOnboarding
      ? <div className="p-10 text-muted-foreground">Setting things up...</div>
      : <div className="p-8"><p>Pick a dealer group from the WerkandMe Admin console.</p>
          <Button className="mt-4" asChild><Link to="/platform">Open admin console</Link></Button></div>;
  }
  return (
    <OrgContext.Provider value={ctx}>
      {/* A fresh Ask conversation per dealer group. */}
      <AskProvider key={ctx?.orgId ?? "none"}>
        <Shell me={me} org={ctx} onPick={setOrgId}>{body}</Shell>
        {ctx && <AskBubble />}
      </AskProvider>
    </OrgContext.Provider>
  );
}

type Me = NonNullable<Awaited<ReturnType<NonNullable<typeof meQuery.queryFn>>>>;

/** Logo doubles as Home: signed-in users land on the dashboard. */
function LogoLink({ light, className }: { light?: boolean; className?: string }) {
  return (
    <Link to="/dashboard" aria-label="Go to dashboard" className={cn("inline-flex cursor-pointer", className)}>
      <Logo {...(light ? { light: true } : {})} className="h-full w-auto" />
    </Link>
  );
}

function Shell({ me, org, onPick, children }: { me: Me; org: OrgCtx | null; onPick: (id: string) => void; children: React.ReactNode }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const loc = useLocation();
  // Close the mobile menu whenever navigation happens.
  useEffect(() => { setMobileOpen(false); }, [loc.pathname]);
  const sidebar = <SidebarBody me={me} org={org} onPick={onPick} />;
  return (
    <div className="flex min-h-screen bg-muted">
      <aside className="hidden w-64 shrink-0 bg-sidebar text-sidebar-foreground sm:block">{sidebar}</aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between border-b bg-background px-4 py-3 sm:hidden">
          <LogoLink className="h-6" />
          <div className="flex items-center gap-1">
          <AskHeaderButton />
          <NotificationBell userId={me.user.id} orgId={org?.orgId ?? null} />
          <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
            <SheetTrigger asChild><Button variant="ghost" size="icon" aria-label="Menu"><Menu /></Button></SheetTrigger>
            <SheetContent side="left" className="bottom-auto h-dvh max-h-dvh w-64 overflow-hidden border-0 bg-sidebar p-0 text-sidebar-foreground"><SidebarBody me={me} org={org} onPick={onPick} mobile /></SheetContent>
          </Sheet>
          </div>
        </header>
        <div className="hidden items-center justify-end gap-2 px-4 pt-3 sm:flex md:px-8">
          <AskHeaderButton />
          <NotificationBell userId={me.user.id} orgId={org?.orgId ?? null} />
        </div>
        <main className="flex-1 p-4 md:p-8 sm:pt-0 md:pt-0">{children}</main>
      </div>
    </div>
  );
}

/** Practice vs live, always visible, so nobody wonders whether a text really went out. */
function ModeBadge({ orgId }: { orgId: string }) {
  const { textLive, textDemo, emailLive } = useMessagingMode(orgId);
  const pill = (label: string, live: boolean) => (
    <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", live ? "bg-lime text-navy" : "bg-sidebar-accent text-sidebar-accent-foreground")}>
      {label}: {live ? "Live" : "Practice"}
    </span>
  );
  return (
    <TooltipProvider delayDuration={200}><Tooltip><TooltipTrigger asChild>
    <Link to="/integrations" className="mb-4 flex flex-wrap gap-1.5 px-2" aria-label="Sending status. Click to manage in Integrations.">
      <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", textLive ? "bg-lime text-navy" : textDemo ? "bg-status-demo text-status-demo-foreground" : "bg-sidebar-accent text-sidebar-accent-foreground")}>
        Texts: {textLive ? "Live" : textDemo ? "Demo" : "…"}
      </span>
      {pill("Email", emailLive)}
    </Link>
    </TooltipTrigger><TooltipContent side="right">Sending status. Click to manage in Integrations.</TooltipContent></Tooltip></TooltipProvider>
  );
}

function SidebarBody({ me, org, onPick, mobile = false }: { me: Me; org: OrgCtx | null; onPick: (id: string) => void; mobile?: boolean }) {
  const loc = useLocation();
  return (
    <div className={cn("flex h-full flex-col p-4", mobile ? "min-h-0 overflow-hidden pb-[calc(1rem+env(safe-area-inset-bottom,0px))] [&>a]:shrink-0 [&>select]:shrink-0" : "min-h-screen")}>
      <LogoLink light className="mb-6 h-7 self-start" />
      {me.memberships.length > 1 ? (
        <select className="mb-4 rounded-md bg-sidebar-accent px-2 py-2 text-sm text-sidebar-accent-foreground"
          value={org?.orgId ?? ""} onChange={(e) => { localStorage.setItem("wm_org", e.target.value); onPick(e.target.value); }}>
          {me.memberships.map((m) => <option key={m.org_id} value={m.org_id}>{m.organizations?.name}</option>)}
        </select>
      ) : org ? <div className="mb-4 px-2 text-sm font-semibold text-sidebar-accent-foreground">{org.orgName}</div> : null}
      {org && <ModeBadge orgId={org.orgId} />}
      <nav className={cn("space-y-1 overflow-y-auto", mobile && "min-h-0 flex-1 overscroll-contain")}>
        {org && <><NavLink item={dashboard} path={loc.pathname} /><Link to="/inbox" className={cn("flex items-center gap-3 rounded-lg px-3 py-2 text-sm hover:bg-sidebar-accent", loc.pathname === "/inbox" && "bg-sidebar-accent text-sidebar-accent-foreground")}><Mail className="size-4" />Inbox<InboxBadge orgId={org.orgId} /></Link>{canSeeNav("/conversations", org) && <Link to="/conversations" search={{ app: undefined }} className={cn("flex items-center gap-3 rounded-lg px-3 py-2 text-sm hover:bg-sidebar-accent", loc.pathname === "/conversations" && "bg-sidebar-accent text-sidebar-accent-foreground")}><MessagesSquare className="size-4" />Conversations</Link>}</>}
        {org && <NavSections org={org} path={loc.pathname} />}
        {me.isPlatformAdmin && (
          <Link to="/platform" className={cn("flex items-center gap-3 rounded-lg px-3 py-2 text-sm hover:bg-sidebar-accent",
            loc.pathname === "/platform" && "bg-sidebar-accent text-sidebar-accent-foreground")}>
            <Shield className="size-4 text-lime" />WerkandMe Admin
          </Link>
        )}
      </nav>
      <div className={cn("mt-auto border-t border-sidebar-border pt-4 text-xs", mobile && "shrink-0")}>
        <div className="truncate px-2">{me.user.email}</div>
        <Button asChild variant="ghost" className="mt-2 h-auto justify-start px-2 py-1 text-xs font-normal"><Link to="/profile"><UserCog className="size-3.5" />My profile</Link></Button>
        <Button variant="ghost" onClick={() => supabase.auth.signOut()} className="mt-2 flex h-auto justify-start gap-2 rounded-none px-2 py-1 text-xs font-normal hover:bg-transparent hover:text-sidebar-accent-foreground">
          <LogOut className="size-3.5" />Sign out
        </Button>
      </div>
    </div>
  );
}

const activePath = (path: string) => ALIASES[path] ?? path;
const isActive = (to: string, path: string) => activePath(path).startsWith(to);

function NavLink({ item, path, orgSlug }: { item: NavItem; path: string; orgSlug?: string }) {
  if (item.external) {
    return (
      <a href={`/c/${orgSlug ?? ""}`} target="_blank" rel="noreferrer"
        className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm hover:bg-sidebar-accent">
        <item.icon className="size-4" />{item.label}
      </a>
    );
  }
  return (
    <Link to={item.to}
      className={cn("flex items-center gap-3 rounded-lg px-3 py-2 text-sm hover:bg-sidebar-accent",
        isActive(item.to, path) && "bg-sidebar-accent text-sidebar-accent-foreground")}>
      <item.icon className="size-4" />{item.label}
    </Link>
  );
}

function NavSections({ org, path }: { org: OrgCtx; path: string }) {
  const visible = sections
    .map((s) => ({ ...s, items: s.items.filter((i) => i.external || canSeeNav(i.to, org)) }))
    .filter((s) => s.items.length);
  const current = visible.find((s) => s.items.some((i) => !i.external && isActive(i.to, path)))?.id;
  // Only one section open at a time.
  const [open, setOpenState] = useState<string | null>(null);
  const setOpen = (id: string | null) => {
    setOpenState(id);
    try { localStorage.setItem(SECTIONS_KEY, id ?? ""); } catch { /* ignore */ }
  };
  useEffect(() => {
    try { setOpenState(localStorage.getItem(SECTIONS_KEY) || null); } catch { /* ignore */ }
  }, []);
  // Opening a page opens its section (and closes the others).
  useEffect(() => { if (current) setOpen(current); }, [current]);
  return (
    <>
      {visible.map((s) => {
        const isOpen = open === s.id;
        return (
          <div key={s.id} className="pt-2">
            <button type="button" onClick={() => setOpen(isOpen ? null : s.id)} aria-expanded={isOpen}
              className="flex w-full items-center justify-between rounded-lg px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-sidebar-foreground/70 hover:text-sidebar-accent-foreground">
              {s.label}
              <ChevronDown className={cn("size-3.5 transition-transform", !isOpen && "-rotate-90")} />
            </button>
            {isOpen && <div className="space-y-1">{s.items.map((i) => <NavLink key={i.to} item={i} path={path} orgSlug={org.orgSlug} />)}</div>}
          </div>
        );
      })}
    </>
  );
}
