/**
 * System prompt assembly for the parent agent and the `task` subagent.
 *
 * The model sees one coherent prompt, built here by joining a set of sections
 * (from ./promptText) with blank lines. The first block is the role block — the
 * consumer seam: a host supplies it via `configureAgent({ systemPrompt })` to
 * give the agent its domain (e.g. "you are a data analyst" plus its extra
 * tools), and the package's general-purpose default is used otherwise. The
 * remaining sections — behaviour, capabilities, planning, delegation, skills,
 * style/safety — are package-owned and always present, so a host only writes the
 * role block and inherits the rest.
 *
 * The subagent's prompt has the same role-block seam (supplied via
 * `configureAgent({ subagentSystemPrompt })`, defaulting to a short
 * general-purpose intro) but omits the delegation section — it has no `task`
 * tool of its own.
 */

import { getSystemMessageText, type SystemMessage } from "@earendil-works/pi-ai";
import type { VirtualFs } from "./fs/vfs";
import { ALL_BUILTIN_TOOLS, type ResolvedBuiltinTools } from "./config";
import {
  AGENT_BEHAVIOUR,
  CAPABILITIES_INTRO,
  CAPABILITY_FILE_TOOLS,
  CAPABILITY_JS,
  CAPABILITY_SKILLS,
  CAPABILITIES_FILESYSTEM,
  CAPABILITIES_CLOSING,
  PLANNING_SECTION,
  DELEGATION_SECTION,
  SKILLS_SECTION_TEMPLATE,
  STYLE_AND_SAFETY_SECTION,
} from "./promptText";

export interface SkillMetadata {
  name: string;
  description: string;
  /** Absolute VFS path of the SKILL.md file. */
  path: string;
}

const SKILLS_SOURCE = "/skills/";
const MAX_SKILL_DESCRIPTION_LENGTH = 1024;

/**
 * Parse `name:` and `description:` from SKILL.md YAML frontmatter. Every skill
 * in the app and the evals uses single-line scalar values, so a line parser
 * stands in for a full YAML library.
 */
function parseSkillFrontmatter(
  content: string,
  skillPath: string,
): SkillMetadata | null {
  const match = content.match(/^---\s*\n([\s\S]*?)\n---\s*\n/);
  if (!match) return null;
  const fields: Record<string, string> = {};
  for (const line of match[1]!.split("\n")) {
    const kv = line.match(/^(\w[\w-]*):\s*(.*)$/);
    if (kv) fields[kv[1]!] = kv[2]!.trim();
  }
  const name = (fields.name ?? "").trim();
  let description = (fields.description ?? "").trim();
  if (!name || !description) return null;
  if (description.length > MAX_SKILL_DESCRIPTION_LENGTH) {
    description = description.slice(0, MAX_SKILL_DESCRIPTION_LENGTH);
  }
  return { name, description, path: skillPath };
}

/**
 * Discover skills by scanning `/skills/<dir>/SKILL.md`: one level of
 * directories, invalid or frontmatter-less files skipped, later duplicates by
 * name win.
 */
export async function loadSkillsMetadata(vfs: VirtualFs): Promise<SkillMetadata[]> {
  let entries;
  try {
    entries = await vfs.list(SKILLS_SOURCE);
  } catch {
    return [];
  }
  const byName = new Map<string, SkillMetadata>();
  for (const entry of entries) {
    if (!entry.is_dir) continue;
    const dirName = entry.path.replace(/\/$/, "").split("/").pop() ?? "";
    const skillMdPath = `${SKILLS_SOURCE}${dirName}/SKILL.md`;
    let content: string;
    try {
      content = await vfs.readText(skillMdPath);
    } catch {
      continue;
    }
    const metadata = parseSkillFrontmatter(content, skillMdPath);
    if (metadata) byName.set(metadata.name, metadata);
  }
  return [...byName.values()];
}

const SKILLS_LOCATIONS = "Skills live in `/skills/`.";

function formatSkillsList(skills: SkillMetadata[]): string {
  if (skills.length === 0) {
    return `(No skills available yet. You can create skills in \`${SKILLS_SOURCE}\`)`;
  }
  const lines: string[] = [];
  for (const skill of skills) {
    lines.push(`- **${skill.name}**: ${skill.description}`);
    lines.push(`  → Read \`${skill.path}\` for full instructions`);
  }
  return lines.join("\n");
}

export function buildSkillsSection(skills: SkillMetadata[]): string {
  return SKILLS_SECTION_TEMPLATE.replace(
    "{skills_locations}",
    SKILLS_LOCATIONS,
  ).replace("{skills_list}", formatSkillsList(skills));
}

/**
 * Assemble the capabilities section from the enabled tools, dropping the file
 * and `js` bullets (and the closing guidance) for tools the build has disabled.
 * With everything enabled this reproduces the canonical section verbatim.
 */
export function buildCapabilitiesSection(
  enabled: ResolvedBuiltinTools,
): string {
  const bullets: string[] = [];
  if (enabled.files) bullets.push(CAPABILITY_FILE_TOOLS);
  if (enabled.js) bullets.push(CAPABILITY_JS);
  bullets.push(CAPABILITY_SKILLS);

  const parts = [CAPABILITIES_INTRO, bullets.join("\n"), CAPABILITIES_FILESYSTEM];
  if (enabled.files) parts.push(CAPABILITIES_CLOSING);
  return parts.join("\n\n");
}

/**
 * The current date as a model-visible line — date only, no time, so it reads
 * the same for every turn within a day and doesn't churn the prompt cache.
 * British long form, in the runtime's local timezone.
 */
function todayLine(now: Date): string {
  const date = now.toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  return `Today's date is ${date}.`;
}

/** The name of the skills-list section in the parent's system message. */
export const SKILLS_SECTION = "skills";

/**
 * The parent prompt as pi's leading system message. pi keeps the prompt in the
 * transcript and replays later system messages over it, patching `sections` by
 * name; the skills list is its own section so a mid-turn refresh can replace
 * just that. pi renders `content` then the sections in order, joined by blank
 * lines — the same text {@link buildParentSystemPrompt} returns.
 */
export function buildParentSystemMessage(
  rolePrompt: string,
  skills: SkillMetadata[],
  now: Date,
  enabled: ResolvedBuiltinTools = ALL_BUILTIN_TOOLS,
): SystemMessage {
  return {
    role: "system",
    content: [
      rolePrompt,
      todayLine(now),
      AGENT_BEHAVIOUR,
      buildCapabilitiesSection(enabled),
      ...(enabled.todos ? [PLANNING_SECTION] : []),
      ...(enabled.task ? [DELEGATION_SECTION] : []),
    ].join("\n\n"),
    sections: {
      [SKILLS_SECTION]: buildSkillsSection(skills),
      style: STYLE_AND_SAFETY_SECTION,
    },
    timestamp: 0,
  };
}

export function buildParentSystemPrompt(
  rolePrompt: string,
  skills: SkillMetadata[],
  now: Date,
  enabled: ResolvedBuiltinTools = ALL_BUILTIN_TOOLS,
): string {
  return getSystemMessageText(buildParentSystemMessage(rolePrompt, skills, now, enabled));
}

export function buildSubagentSystemPrompt(
  rolePrompt: string,
  skills: SkillMetadata[],
  now: Date,
  enabled: ResolvedBuiltinTools = ALL_BUILTIN_TOOLS,
): string {
  return [
    rolePrompt,
    todayLine(now),
    AGENT_BEHAVIOUR,
    buildCapabilitiesSection(enabled),
    ...(enabled.todos ? [PLANNING_SECTION] : []),
    buildSkillsSection(skills),
    STYLE_AND_SAFETY_SECTION,
  ].join("\n\n");
}
