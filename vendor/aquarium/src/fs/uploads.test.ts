import { describe, expect, it } from "vitest";
import { composeMessage, splitMessage } from "./uploads";

describe("composeMessage / splitMessage", () => {
  const paths = ["/uploads/report.pdf", "/uploads/my chart.png"];

  it("round-trips the text and paths", () => {
    const content = composeMessage("  Summarise these  ", paths);
    expect(content).toContain("- /uploads/report.pdf");
    expect(splitMessage(content)).toEqual({ text: "Summarise these", paths });
  });

  it("allows attachments with no text", () => {
    expect(splitMessage(composeMessage("", paths))).toEqual({ text: "", paths });
  });

  it("leaves a message without attachments alone", () => {
    expect(composeMessage("hi", [])).toBe("hi");
    expect(splitMessage("hi")).toEqual({ text: "hi", paths: [] });
  });
});
