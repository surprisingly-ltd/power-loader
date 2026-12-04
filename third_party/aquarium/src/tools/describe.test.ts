import { describe, expect, it } from "vitest";
import { describeBuiltinCall } from "./describe";

describe("describeBuiltinCall", () => {
  it("names the file or pattern a built-in works on", () => {
    expect(describeBuiltinCall("read_file", { file_path: "/uploads/q3.pdf" })).toBe(
      "Reading /uploads/q3.pdf",
    );
    expect(describeBuiltinCall("grep", { pattern: "TODO" })).toBe("Searching for “TODO”");
  });

  it("copes with missing or malformed arguments", () => {
    expect(describeBuiltinCall("write_file", undefined)).toBe("Writing a file");
    expect(describeBuiltinCall("ls", "nonsense")).toBe("Listing /");
  });

  it("leaves other tools to the host", () => {
    expect(describeBuiltinCall("weather__forecast", {})).toBeUndefined();
  });
});
