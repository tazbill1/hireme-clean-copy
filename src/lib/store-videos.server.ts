import { resolveStoreVideo } from "@/lib/store-videos";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

type Admin = SupabaseClient<Database>;

/** Availability does not mint a short-lived storage link for an SMS. */
export async function thankYouVideoAvailable(admin: Admin, orgId: string, storeId: string) {
  return !!(await selectedVideo(admin, orgId, storeId));
}

async function selectedVideo(admin: Admin, orgId: string, storeId: string) {
  const [own, group] = await Promise.all([
    admin.from("store_videos").select("store_id, kind, enabled, storage_path").eq("org_id", orgId).eq("kind", "thank_you").eq("store_id", storeId),
    admin.from("store_videos").select("store_id, kind, enabled, storage_path").eq("org_id", orgId).eq("kind", "thank_you").is("store_id", null),
  ]);
  if (own.error || group.error) return null;
  return resolveStoreVideo([...(own.data ?? []), ...(group.data ?? [])], storeId, "thank_you").video;
}

/** Fresh playable link to the store's switched-on Thank-you video (store's own, else group's), or null. Never throws. */
export async function thankYouVideoUrl(admin: Admin, orgId: string, storeId: string): Promise<string | null> {
  try {
    const video = await selectedVideo(admin, orgId, storeId);
    if (!video) return null;
    const { data: signed } = await admin.storage.from("store-videos").createSignedUrl(video.storage_path, 60 * 60 * 6);
    return signed?.signedUrl ?? null;
  } catch (e) {
    console.error("thank-you video lookup failed", e);
    return null;
  }
}
