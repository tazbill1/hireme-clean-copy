import { expect, it } from "vitest";
import { smsSender } from "@/lib/sms-history";
it("keeps Staff Member's staff and manager messages distinct from Penny", () => {
  expect(smsSender({ direction: "out", party: "candidate", purpose: "staff_reply", sender_name: "Staff Member" }, "Penny")).toBe("Staff Member");
  expect(smsSender({ direction: "in", party: "manager", purpose: "practice", sender_name: "Staff Member" }, "Penny")).toBe("Staff Member");
  expect(smsSender({ direction: "out", party: "candidate", purpose: "assistant_reply", sender_name: "Penny" }, "Penny")).toBe("Penny");
});