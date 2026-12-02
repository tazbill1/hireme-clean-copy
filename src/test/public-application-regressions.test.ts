import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeSupabase } from "./fake-supabase";

const state = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/integrations/supabase/client.server", () => ({ get supabaseAdmin() { return state.client; } }));
vi.mock("@tanstack/react-router", () => ({ createFileRoute: () => (options: unknown) => ({ options }) }));
vi.mock("@tanstack/react-start", () => ({ createServerFn: () => ({
  inputValidator: (validate: (input: unknown) => unknown) => ({
    handler: (handler: (arg: { data: unknown }) => unknown) => async (arg: { data: unknown }) =>
      handler({ data: validate(arg.data) }),
  }),
}) }));

import { applicationResumeUpload } from "@/lib/public.functions";
import { Route } from "@/routes/api/public/feed.$orgSlug";

describe("job board feeds", () => {
  const handlers = Route.options.server?.handlers as unknown as {
    GET: (context: { request: Request; params: { orgSlug: string } }) => Promise<Response>;
  };
  const feed = (query: string) => handlers.GET({
    request: new Request(`https://careers.example.com/api/public/feed/motors${query}`),
    params: { orgSlug: "motors" },
  });

  beforeEach(() => {
    state.client = fakeSupabase({
      organizations: [{ id: "group", name: "Motors", slug: "motors", status: "active" }],
      jobs: [{ id: "job", org_id: "group", status: "open", employment_type: "FULL_TIME", dealership_id: "store", title: "Service Advisor", created_at: "2026-11-25T00:00:00Z" }],
      dealerships: [{ id: "store", org_id: "group", name: "Motors Ford" }],
    }).client;
  });

  it.each([
    ["?board=indeed", "indeed"],
    ["?board=ziprecruiter", "ziprecruiter"],
    ["?board=glassdoor", "glassdoor"],
    ["", "job_board"],
    ["?board=unknown", "job_board"],
  ])("tags the application link for feed query %s", async (query, source) => {
    const response = await feed(query);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain(`/c/motors/jobs/job?source=${source}]]>`);
  });

  it("returns a temporary failure when the jobs query fails", async () => {
    const original = (state.client as { from: (table: string) => unknown }).from;
    const failedQuery = { select: () => failedQuery, eq: () => failedQuery,
      then: (resolve: (value: unknown) => void) => resolve({ data: null, error: { message: "unavailable" } }) };
    state.client = { from: (table: string) => table === "jobs" ? failedQuery : original(table) };
    expect((await feed("")).status).toBe(503);
  });
});

describe("public application resume retry", () => {
  const token = "10000000-0000-4000-8000-000000000001";
  const path = "group/application/resume.pdf";
  const sign = vi.fn();
  const list = vi.fn();
  const upload = (uploaded = false, statusToken = token) =>
    applicationResumeUpload({ data: { token: statusToken, fileName: "my-resume.pdf", uploaded } });

  function setup(createdAt = new Date().toISOString()) {
    const world = fakeSupabase({ applications: [{
      id: "application", org_id: "group", status_token: token, created_at: createdAt, resume_path: null,
    }] });
    sign.mockReset().mockResolvedValue({ data: { token: "signed" } });
    list.mockReset().mockResolvedValue({ data: [], error: null });
    state.client = { ...world.client, storage: { from: () => ({ list, createSignedUploadUrl: sign }) } };
    return world.tables["applications"]![0]!;
  }

  it("retries signing and links a confirmed file to the existing application", async () => {
    const application = setup();
    sign.mockResolvedValueOnce({ data: null });
    await expect(upload()).resolves.toEqual({ status: "failed" });
    await expect(upload()).resolves.toEqual({ status: "ready", path, uploadToken: "signed" });
    expect(sign).toHaveBeenLastCalledWith(path, { upsert: false });
    await expect(upload(true)).resolves.toEqual({ status: "failed" });
    expect(application["resume_path"]).toBeNull();
    list.mockResolvedValue({ data: [{ name: "resume.pdf" }], error: null });
    await expect(upload(true)).resolves.toEqual({ status: "saved" });
    await expect(upload()).resolves.toEqual({ status: "saved" });
    expect(application["resume_path"]).toBe(path);
    expect(application["resume_file_name"]).toBe("my-resume.pdf");
    expect(sign).toHaveBeenCalledTimes(2);
  });

  it("recovers a file already uploaded when the browser lost the response", async () => {
    const application = setup();
    list.mockResolvedValue({ data: [{ name: "resume.pdf" }], error: null });
    await expect(upload()).resolves.toEqual({ status: "saved" });
    expect(application["resume_path"]).toBe(path);
    expect(sign).not.toHaveBeenCalled();
  });

  it("does not sign uploads for expired or unknown application tokens", async () => {
    setup(new Date(Date.now() - 3600_001).toISOString());
    await expect(upload()).resolves.toEqual({ status: "failed" });
    await expect(upload(false, "10000000-0000-4000-8000-000000000002")).resolves.toEqual({ status: "failed" });
    expect(list).not.toHaveBeenCalled();
    expect(sign).not.toHaveBeenCalled();
  });
});
