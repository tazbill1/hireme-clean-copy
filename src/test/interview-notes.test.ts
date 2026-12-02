import { describe, expect, it } from "vitest";
import { cardsWithNotes, cleanNotesSummary, notesForAi, NOTES_SYSTEM_PROMPT, type NotesCard } from "@/lib/interview-notes";

const blank: NotesCard = { author_name: null, submitted_at: null, answers: [], notes: null, recommendation: null, feedback_rating: null,
  feedback_recommendation: null, feedback_notes: null, feedback_on_time: null, feedback_experience: null, feedback_culture: null };
const qs = [{ id: "diag", text: "Walk me through a tough diagnosis" }];

describe("interview notes for the AI", () => {
  const submitted: NotesCard = { ...blank, author_name: "Dana", submitted_at: "2026-11-20T00:00:00Z", recommendation: "hire",
    answers: [{ questionId: "diag", score: 4, note: "Clear, methodical" }], notes: "Strong with CDK" };
  const draft: NotesCard = { ...blank, author_name: "Lee", answers: [{ questionId: "diag", score: 1, note: "draft" }], notes: "unfinished" };
  const quick: NotesCard = { ...blank, author_name: "Pat", feedback_rating: 3, feedback_on_time: false, feedback_recommendation: "maybe", feedback_notes: "Late 10 min", feedback_event_id: "e1" };
  const unsubmittedQuick: NotesCard = { ...blank, author_name: "Sam", feedback_rating: 2, feedback_notes: "half typed" };
  const draftWithQuick: NotesCard = { ...draft, author_name: "Kim", feedback_rating: 4, feedback_recommendation: "hire", feedback_event_id: "e2" };

  it("keeps submitted scorecards and quick feedback, drops untouched drafts", () => {
    expect(cardsWithNotes([submitted, draft, quick, blank])).toEqual([submitted, quick]);
  });
  it("leaves out drafts and quick feedback that was never submitted", () => {
    expect(cardsWithNotes([unsubmittedQuick, draftWithQuick])).toEqual([]);
    const t = notesForAi([submitted, unsubmittedQuick, draftWithQuick], qs);
    expect(t).not.toContain("half typed");
    expect(t).not.toContain("Kim");
  });
  it("tells the AI Hire vs Maybe is a mild split, not conflicting", () => {
    expect(NOTES_SYSTEM_PROMPT).toMatch(/Hire and Maybe together is a mild split/);
  });
  it("writes one block per interviewer with question text, scores and recommendations", () => {
    const t = notesForAi([submitted, draft, quick], qs);
    expect(t).toContain("Interviewer 1 (Dana):");
    expect(t).toContain("- Walk me through a tough diagnosis: 4/5. Clear, methodical");
    expect(t).toContain("- Recommendation: Hire");
    expect(t).toContain("Interviewer 2 (Pat):");
    expect(t).toContain("rating 3/5, on time: no, recommendation Maybe");
    expect(t).not.toContain("unfinished");
  });
  it("trims the AI's answer and keeps protected traits out", () => {
    const out = cleanNotesSummary({ summary: " a  b ", strengths: ["1", "2", "3", "4", "5", ""], concerns: [], open_questions: ["x"], agreement: " yes " });
    expect(out).toEqual({ summary: "a b", strengths: ["1", "2", "3", "4"], concerns: [], open_questions: ["x"], agreement: "yes" });
    expect(NOTES_SYSTEM_PROMPT).toMatch(/Leave out anything about age/);
  });
});
