import { describe, expect, it } from "vitest";
import { askSessionKey, isNewAskSession } from "@/components/ask-session";

const session = (id: string, expiry: number) => ({ user: { id: "manager" }, access_token: `header.${btoa(JSON.stringify({ session_id: id, exp: expiry }))}.signature` });
describe("Ask login boundary", () => {
  it("resets for a new login by the same user", () => {
    expect(isNewAskSession(askSessionKey(session("first", 1)), askSessionKey(session("second", 2)))).toBe(true);
  });
  it("retains conversation on token refresh and repeated sign-in events", () => {
    expect(isNewAskSession(askSessionKey(session("first", 1)), askSessionKey(session("first", 2)))).toBe(false);
  });
  it("clears on sign-out", () => {
    expect(isNewAskSession(askSessionKey(session("first", 1)), askSessionKey(null))).toBe(true);
  });
});