import { describe,expect,it } from "vitest";
import { smsPrivacy,smsApplicantName,smsLink,staffSmsPriority,pendingSmsValid } from "@/lib/sms-privacy";
describe("Staff SMS boundaries",()=>{
  it("uses first name and last initial",()=>expect(smsApplicantName("Jordan Pike")).toBe("Jordan P."));
  it.each(["Call 555-0101","Email jordan@example.com","SSN 123-45-6789","home address 100 Main Street","DOB November 1, 2000","driver's license details","salary expectations $50,000","resume contents: worked here"])("blocks sensitive reply %s",body=>expect(smsPrivacy(body)).toBe("I can't share that by text, here's the link: https://workwithwerk.com/ask"));
  it("keeps applicant dates and authenticated links",()=>{const link=smsLink("56e5b20c-e9d5-4f39-860d-fc797ec9a2aa");expect(smsPrivacy(`Jordan P. interview Nov 13, 9 AM. ${link}`)).toBe(`Jordan P. interview Nov 13, 9 AM. ${link}`);});
  it("removes full applicant names",()=>expect(smsPrivacy("Move Jordan Pike to Interview",smsLink(),["Jordan Pike"])).toBe("Move Jordan P. to Interview"));
  it.each(["1","2","1H","1M","1P","1I","1R","I","R","STOP REMINDERS"])("gives existing code %s priority",body=>expect(staffSmsPriority(body)).toBe(true));
  it("does not treat staff confirmation as a manager code",()=>expect(staffSmsPriority("YES")).toBe(false));
  it("expires at exactly fifteen minutes",()=>{const now=Date.parse("2026-11-13T02:00:00Z");expect(pendingSmsValid("2026-11-13T02:15:00Z",now+15*60000-1)).toBe(true);expect(pendingSmsValid("2026-11-13T02:15:00Z",now+15*60000)).toBe(false);});
});