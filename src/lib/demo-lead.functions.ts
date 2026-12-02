import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

/** Homepage tour requests: not stored, emailed straight to staff. */
const LEAD_RECIPIENTS = ["staff@example.com", "staff@example.com"];

const leadSchema = z.object({
  name: z.string().trim().min(1, "Please add your name").max(100),
  company: z.string().trim().min(1, "Please add your dealer group").max(150),
  email: z.string().trim().email("Please enter a valid email").max(255),
  phone: z.string().trim().max(30).optional().default(""),
  stores: z.string().trim().max(20).optional().default(""),
  message: z.string().trim().max(1000).optional().default(""),
  website: z.string().max(0).optional().default(""), // honeypot
});

export const submitDemoLead = createServerFn({ method: "POST" })
  .inputValidator((d) => leadSchema.parse(d))
  .handler(async ({ data }) => {
    if (data.website) return { ok: true };
    const { sendLovable } = await import("@/lib/email/provider.server");
    const text = [
      "New demo request from the WorkwithWerk homepage:",
      "",
      `Name: ${data.name}`,
      `Dealer group: ${data.company}`,
      `Email: ${data.email}`,
      `Phone: ${data.phone || "-"}`,
      `Stores: ${data.stores || "-"}`,
      `Message: ${data.message || "-"}`,
    ].join("\n");
    const id = crypto.randomUUID();
    let sent = 0;
    for (const to of LEAD_RECIPIENTS) {
      try {
        await sendLovable({
          fromAddress: "notify@example.com",
          fromName: "WorkwithWerk",
          to,
          subject: `Demo request: ${data.name} (${data.company})`,
          text,
          replyTo: data.email,
          idempotencyKey: `demo-lead-${id}-${to}`,
          label: "demo_lead",
        });
        sent++;
      } catch (e) {
        console.error("demo lead email failed", to, e);
      }
    }
    if (!sent) throw new Error("We couldn't send that just now. Please book a time instead.");
    return { ok: true };
  });
