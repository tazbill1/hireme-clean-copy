import { createFileRoute, redirect } from "@tanstack/react-router";

/** Short address: opens the Applicant routing tab on the Settings page. */
export const Route = createFileRoute("/_authenticated/routing")({
  beforeLoad: () => { throw redirect({ to: "/settings", search: { tab: "routing" }, replace: true }); },
});
