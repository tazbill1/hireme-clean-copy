# AI applicant screening

Settings → Applicant routing controls screening separately for each store. New stores default to Off. Enabling an existing store sets the time from which new applications can be screened automatically. An authorized staff member can manually review older applications.

Migration 0096 protects the settings key from direct browser edits. The authorized server endpoint changes it through a database function that locks the group settings row. Other server settings writes preserve the current screening switches.
