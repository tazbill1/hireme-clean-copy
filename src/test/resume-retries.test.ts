import { describe, expect, it, vi } from "vitest";
const { streamText } = vi.hoisted(() => ({ streamText: vi.fn() }));
vi.mock("ai", () => ({ streamText, Output: { object: () => ({}) } }));
vi.mock("@/lib/assistant.server", () => ({ lovableProvider: async () => ({ responses: () => ({}) }), LOVABLE_MODEL: "test", LOVABLE_OPTS: {}, friendlyAiError: () => "Couldn't read this PDF" }));
import { readApplicantResume, readPendingResumes } from "@/lib/resume-read.server";
import { savedResume } from "@/lib/resume-profile";
import { fakeSupabase } from "./fake-supabase";
function world() {
  const world = fakeSupabase({ applications: [{ id: "app", org_id: "org", resume_path: "org/app/resume.pdf", profile: {}, created_at: new Date(Date.now() - 3600e3).toISOString(), archived_at: null }] });
  const download = vi.fn(async () => ({ data: { size: 20, arrayBuffer: async () => new ArrayBuffer(20) }, error: null }));
  world.client.storage = { from: () => ({ download }) };
  return { ...world, download };
}
describe("resume catch-up failure budget", () => {
  it("stops calling the reader after three failed automatic attempts and permits manual Read again", async () => {
    streamText.mockReset().mockImplementation(() => { throw new Error("Unreadable PDF"); });
    const { client, tables, download } = world();
    for (let n = 1; n <= 3; n++) {
      await readPendingResumes(client);
      expect(savedResume(tables["applications"]?.[0]?.["profile"])?.automatic_failures).toBe(n);
    }
    await readPendingResumes(client);
    expect(streamText).toHaveBeenCalledTimes(3);
    expect(download).toHaveBeenCalledTimes(3);
    await readApplicantResume(client, "app", { force: true });
    expect(streamText).toHaveBeenCalledTimes(4);
    expect(savedResume(tables["applications"]?.[0]?.["profile"])?.automatic_failures).toBe(3);
  });
  it("counts missing uploads against the same three-attempt budget", async () => {
    const { client, tables, download } = world();
    download.mockResolvedValue({ data: null, error: null } as never);
    for (let n = 0; n < 4; n++) await readPendingResumes(client);
    expect(download).toHaveBeenCalledTimes(3);
    expect(savedResume(tables["applications"]?.[0]?.["profile"])?.automatic_failures).toBe(3);
  });
});