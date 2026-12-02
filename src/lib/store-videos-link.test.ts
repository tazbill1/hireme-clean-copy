import { describe, it, expect } from "vitest";
import { withVideoLink } from "./store-videos";

describe("withVideoLink", () => {
  it("puts the video link before the STOP line", () => {
    expect(withVideoLink("Hi Ann! Thanks for applying. Reply STOP to opt out.", "https://x/v/1"))
      .toBe("Hi Ann! Thanks for applying. Watch a quick thank-you video: https://x/v/1 Reply STOP to opt out.");
  });
  it("appends when there is no STOP line", () => {
    expect(withVideoLink("Hi Ann!", "https://x/v/1")).toBe("Hi Ann! Watch a quick thank-you video: https://x/v/1");
  });
});
