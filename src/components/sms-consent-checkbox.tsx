import { Checkbox } from "@/components/ui/checkbox";

/** Same texting-consent wording as the main apply form. Agreeing is optional. */
export function SmsConsentCheckbox({ id = "sms", checked, onChange, who }: { id?: string; checked: boolean; onChange: (v: boolean) => void; who: string }) {
  return (
    <label htmlFor={id} className="flex items-start gap-2 text-xs text-muted-foreground">
      <Checkbox id={id} className="mt-0.5" checked={checked} onCheckedChange={(c) => onChange(c === true)} />
      <span>
        Yes, text me at the number above about this application from hireme by WerkandMe for {who}: screening questions, updates and interview reminders. Message frequency varies. Msg &amp; data rates may apply. Reply HELP for help, STOP to opt out. Agreeing isn't required to apply.{" "}
        <a href="/terms" target="_blank" rel="noreferrer" className="underline">Terms</a> ·{" "}
        <a href="/privacy" target="_blank" rel="noreferrer" className="underline">Privacy</a>
      </span>
    </label>
  );
}
