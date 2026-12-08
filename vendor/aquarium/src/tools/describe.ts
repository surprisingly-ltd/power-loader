/**
 * The built-in tools' calls in words, for a host's status line or transcript
 * ("Reading /uploads/q3.pdf"). Kept beside the tools because it reads their
 * argument names, which a host would otherwise have to copy and keep in step.
 */

const str = (v: unknown) => (typeof v === "string" ? v : "");

/** A one-line description of a call to a built-in tool, or `undefined` for any
 *  other tool, which the host describes itself. */
export function describeBuiltinCall(name: string, args: unknown): string | undefined {
  const a = (typeof args === "object" && args !== null ? args : {}) as Record<string, unknown>;
  switch (name) {
    case "ls":
      return `Listing ${str(a.path) || "/"}`;
    case "read_file":
      return `Reading ${str(a.file_path) || "a file"}`;
    case "write_file":
      return `Writing ${str(a.file_path) || "a file"}`;
    case "edit_file":
      return `Editing ${str(a.file_path) || "a file"}`;
    case "glob":
      return `Finding files matching ${str(a.pattern)}`;
    case "grep":
      return `Searching for “${str(a.pattern)}”`;
    case "write_todos":
      return "Updating the plan";
    case "js":
      return "Running code";
    case "task":
      return "Delegating to a subagent";
    default:
      return undefined;
  }
}
