import { expect, it } from "vitest";
import { MAX_REPLY_CHARS, parseInline, parseMarkdown } from "@/lib/ask-markdown";

it("reads bold, lists and in-app links instead of showing raw **", () => {
  const b = parseMarkdown("**Top picks**\n- [Dana Lee](/applicants?applicant=1) is **strong**\n- Sam\n\n1. First");
  expect(b[0]).toEqual({ t: "p", lines: [[{ t: "bold", children: [{ t: "text", text: "Top picks" }] }]] });
  expect(b[1]?.t).toBe("ul");
  if (b[1]?.t !== "ul") return;
  expect(b[1].items[0]?.[0]).toEqual({ t: "link", href: "/applicants?applicant=1", children: [{ t: "text", text: "Dana Lee" }] });
  expect(b[1].items[0]?.[2]).toEqual({ t: "bold", children: [{ t: "text", text: "strong" }] });
  expect(b[2]?.t).toBe("ol");
});

it("advances the outer cursor after recursive bold and link labels", () => {
  const start = performance.now();
  const nodes = parseInline("**First** and [**Riley**](/applicants?applicant=1), then *next*.");
  expect(nodes).toHaveLength(6);
  expect(nodes[2]).toMatchObject({ t: "link", href: "/applicants?applicant=1", children: [{ t: "bold" }] });
  expect(nodes[5]).toEqual({ t: "text", text: "." });
  expect(performance.now() - start).toBeLessThan(100);
});

it("bounds huge and malformed replies before expensive matching", () => {
  const start = performance.now();
  const blocks = parseMarkdown("[".repeat(1000000));
  expect(blocks).toEqual([{ t: "p", lines: [[{ t: "text", text: "[".repeat(MAX_REPLY_CHARS) }]] }]);
  expect(performance.now() - start).toBeLessThan(100);
});
