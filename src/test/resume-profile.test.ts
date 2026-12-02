import { describe, expect, it } from "vitest";
import {
  markResumeUnreadable, markResumeReadFailure, shouldReadResumeAutomatically, imageMediaType, matchesTags, mergeResumeIntoProfile, resumeKind, resumeTags, savedResume, skillOptions, type ResumeRead,
} from "@/lib/resume-profile";

const read = (over: Partial<ResumeRead> = {}): ResumeRead => ({
  full_name: "Sam Lee", email: "", phone: "", city: "Flint", years_experience: 8.4, current_title: "Service Technician",
  role: "Service technician", seniority: "Senior", education: "Trade school / certificate",
  certifications: ["ASE Master", "ASE Master", ""], past_employers: ["Ford of Flint"], skills: ["Diagnostics", "CDK"],
  language: "Spanish", summary: "  Senior tech with 8 years at a Ford store.  ", suggested_job_id: null, ...over,
});
const now = new Date("2026-11-23T12:00:00Z");

describe("resumeKind", () => {
  it("knows which files the reader handles", () => {
    expect(resumeKind("o/a/resume.PDF")).toBe("pdf");
    expect(resumeKind("o/a/resume.docx")).toBe("docx");
    expect(resumeKind("o/a/resume.jpeg")).toBe("image");
    expect(resumeKind("o/a/resume.HEIC")).toBe("image");
    expect(imageMediaType("o/a/resume.heic")).toBe("image/heic");
    expect(resumeKind("o/a/resume.webp")).toBe("image");
    expect(resumeKind("o/a/resume.doc")).toBeNull();
    expect(resumeKind(null)).toBeNull();
  });
});

describe("automatic resume failure limit", () => {
  it("retries the first two failures, but stops after exactly three", () => {
    let profile: unknown = { availability: "Weekends" };
    for (let n = 1; n <= 3; n++) {
      profile = markResumeReadFailure(profile, "Unreadable PDF", true, now);
      expect(savedResume(profile)?.automatic_failures).toBe(n);
      expect(shouldReadResumeAutomatically(profile)).toBe(n < 3);
    }
    expect(savedResume(markResumeReadFailure(profile, "Manual retry failed", false, now))?.automatic_failures).toBe(3);
  });
  it("successful reads clear failures and are never retried or replaced by a failed read", () => {
    const profile = mergeResumeIntoProfile(markResumeReadFailure({}, "Failed", true, now), read(), now);
    expect(savedResume(profile)?.status).toBe("read");
    expect(savedResume(profile)?.automatic_failures).toBeUndefined();
    expect(shouldReadResumeAutomatically(profile)).toBe(false);
    expect(markResumeReadFailure(profile, "Failed manual retry", false, now)).toEqual(profile);
  });
});

describe("mergeResumeIntoProfile", () => {
  it("saves the resume under profile.resume, cleaned up", () => {
    const p = mergeResumeIntoProfile({}, read(), now);
    const r = savedResume(p)!;
    expect(r.status).toBe("read");
    expect(r.read_at).toBe(now.toISOString());
    expect(r.summary).toBe("Senior tech with 8 years at a Ford store.");
    expect(r.years_experience).toBe(8);
    expect(r.certifications).toEqual(["ASE Master"]);
    expect(r.language).toBe("Spanish");
  });
  it("fills empty facts but never overwrites what the applicant said by text", () => {
    const p = mergeResumeIntoProfile({ years_experience: 3, certifications: [], availability: "Weekends" }, read(), now);
    expect(p["years_experience"]).toBe(3);
    expect(p["certifications"]).toEqual(["ASE Master"]);
    expect(p["availability"]).toBe("Weekends");
    expect(p["city"]).toBe("Flint");
  });
  it("handles a profile that isn't an object", () => {
    expect(savedResume(mergeResumeIntoProfile(null, read(), now))?.status).toBe("read");
    expect(savedResume(markResumeUnreadable([], "too big", now))).toMatchObject({ status: "unreadable", reason: "too big" });
  });
});

describe("tags and filters", () => {
  const tech = mergeResumeIntoProfile({}, read(), now);
  const sales = mergeResumeIntoProfile({ certifications: ["CDL"] }, read({ role: "Sales", seniority: "Entry level", education: "High school / GED", skills: ["Negotiation"], certifications: [] }), now);
  const unread = { certifications: ["ASE"] };

  it("builds tags from the resume and text facts", () => {
    expect(resumeTags(tech)).toEqual({ role: "Service technician", seniority: "Senior", education: "Trade school / certificate", skills: ["ASE Master", "Diagnostics", "CDK"] });
    expect(resumeTags(sales).skills).toEqual(["Negotiation", "CDL"]);
    expect(resumeTags(unread)).toEqual({ role: null, seniority: null, education: null, skills: ["ASE"] });
  });
  it("filters by role, seniority, skill (any case) and education level or higher", () => {
    expect(matchesTags(tech, {})).toBe(true);
    expect(matchesTags(unread, {})).toBe(true);
    expect(matchesTags(tech, { role: "Service technician", seniority: "Senior" })).toBe(true);
    expect(matchesTags(sales, { role: "Service technician" })).toBe(false);
    expect(matchesTags(tech, { skill: "ase master" })).toBe(true);
    expect(matchesTags(sales, { skill: "ase master" })).toBe(false);
    expect(matchesTags(tech, { education: "High school / GED" })).toBe(true);
    expect(matchesTags(sales, { education: "Trade school / certificate" })).toBe(false);
    expect(matchesTags(unread, { education: "High school / GED" })).toBe(false);
  });
  it("offers the most common skills first", () => {
    expect(skillOptions([tech, sales, tech, unread]).slice(0, 3)).toEqual(["ASE Master", "CDK", "Diagnostics"]);
  });
});
