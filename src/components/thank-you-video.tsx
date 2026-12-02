/** Plays the store's Thank-you video for an applicant (link comes signed from the server). */
export function ThankYouVideo({ url, storeName }: { url: string; storeName: string }) {
  return (
    <div className="rounded-2xl bg-background p-4 shadow-sm">
      <p className="mb-3 text-sm font-semibold">A quick thank-you from {storeName}</p>
      <video src={url} controls playsInline preload="metadata" className="aspect-video w-full rounded-xl bg-muted" />
    </div>
  );
}
