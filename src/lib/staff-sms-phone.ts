import { z } from "zod";
import { isValidUsPhone } from "@/lib/store-validation";
import { toE164 } from "@/lib/messaging/core";

export const staffPhoneInput = z.object({
  orgId: z.string().uuid(),
  phone: z.string().trim().max(30).regex(/^[+\d\s().-]+$/, "Enter a valid US phone number")
    .refine(isValidUsPhone, "Enter a valid US phone number")
    .transform((phone) => toE164(phone) ?? ""),
}).strict();