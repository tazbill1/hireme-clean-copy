import { createFileRoute } from "@tanstack/react-router";
import { HiringReminderSetting } from "@/components/hiring-reminder-setting";
import { StaffSmsSetting } from "@/components/staff-sms-setting";
import { useOrg } from "@/lib/org";

export const Route = createFileRoute("/_authenticated/profile")({
  head: () => ({ meta: [{ title: "My profile | hireme by WerkandMe" }, { name: "description", content: "Your personal hiring reminder preferences." }, { property: "og:title", content: "My profile | hireme by WerkandMe" }, { property: "og:description", content: "Manage your personal hiring reminder texts." }, { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" }] }),
  component: Profile,
});
function Profile() { const org = useOrg(); return <div className="min-w-0 space-y-4"><HiringReminderSetting orgId={org.orgId} /><StaffSmsSetting orgId={org.orgId} /></div>; }