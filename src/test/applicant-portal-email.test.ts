import { describe, expect, it } from "vitest";
import { exactLike } from "@/lib/applicant-portal";

describe("exactLike", () => {
  it("escapes LIKE wildcards so an address can't match other addresses", () => {
    expect(exactLike("staff@example.com")).toBe("j\\staff@example.com");
    expect(exactLike("%@%")).toBe("\\%@\\%");
    expect(exactLike("a\\b@x.com")).toBe("a\\\\b@x.com");
  });
  it("leaves normal addresses unchanged", () => {
    expect(exactLike("staff@example.com")).toBe("staff@example.com");
  });
});
