import { describe, expect, it, vi } from "vitest";
import { thankYouVideoAvailable, thankYouVideoUrl } from "@/lib/store-videos.server";
import { fakeSupabase } from "./fake-supabase";

function videoWorld() {
  const { client } = fakeSupabase({ store_videos: [
    { org_id: "abc", store_id: null, kind: "thank_you", enabled: true, storage_path: "abc/group/thanks.mp4" },
    { org_id: "other", store_id: null, kind: "thank_you", enabled: true, storage_path: "other/group/thanks.mp4" },
  ] });
  const sign = vi.fn().mockResolvedValue({ data: { signedUrl: "https://media.example.com/signed-video" } });
  client.storage = { from: vi.fn().mockReturnValue({ createSignedUrl: sign }) };
  return { client, sign };
}

describe("thank-you delivery", () => {
  it("uses the enabled group video for any store in that group with a fresh six-hour link", async () => {
    const { client, sign } = videoWorld();
    expect(await thankYouVideoUrl(client, "abc", "dallas")).toBe("https://media.example.com/signed-video");
    expect(sign).toHaveBeenCalledWith("abc/group/thanks.mp4", 21600);
  });
  it("never falls back to a different group's video", async () => {
    const { client, sign } = videoWorld();
    expect(await thankYouVideoUrl(client, "missing", "dallas")).toBeNull();
    expect(sign).not.toHaveBeenCalled();
  });
  it("checks SMS availability without creating an expiring storage URL", async () => {
    const { client, sign } = videoWorld();
    expect(await thankYouVideoAvailable(client, "abc", "houston")).toBe(true);
    expect(sign).not.toHaveBeenCalled();
  });
});