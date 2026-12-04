import { describe, test, beforeEach, expect, vi } from "vitest";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { Type, type TSchema } from "@earendil-works/pi-ai";
import { runEval, expectFinalTextNonEmpty } from "../harness";

// The one suite that constructs `AgentTool`s directly (the surface
// `AgentConfig.tools` expects). Custom tools are added to the parent agent
// (build.ts), which calls them directly — exactly what these cases exercise.
//
// Correctness = the right tool called with the right args (the spies) plus a
// non-empty reply. The source suite also checked the reply echoed details
// ("U12345", "v2.0"); no prompt asks for an echo, so those checks measured
// model verbosity rather than harness shape (a terse "Sent." is fine) and
// are dropped entirely.

// Loose `input` typing mirrors the source suite — these are eval-only fakes.
function spiedTool(
  fn: (input: Record<string, any>) => string,
  config: { name: string; description: string; schema: TSchema },
) {
  const spy = vi.fn(fn);
  const tool: AgentTool = {
    name: config.name,
    label: config.name,
    description: config.description,
    parameters: config.schema,
    execute: async (_id, input) => ({
      content: [{ type: "text", text: spy(input as Record<string, any>) }],
      details: undefined,
    }),
  };
  return { tool, spy };
}

const { tool: slackSendDm, spy: slackSendDmSpy } = spiedTool(
  ({ user_id, message }) => `Sent DM to ${user_id}: ${message}`,
  {
    name: "slack_send_dm",
    description: "Send a direct message to a user on Slack.",
    schema: Type.Object({ user_id: Type.String(), message: Type.String() }),
  },
);

const { tool: slackPostChannel, spy: slackPostChannelSpy } = spiedTool(
  ({ channel, message }) => `Posted to #${channel}: ${message}`,
  {
    name: "slack_post_channel",
    description: "Post a message to a Slack channel.",
    schema: Type.Object({ channel: Type.String(), message: Type.String() }),
  },
);

const { tool: githubCreateIssue, spy: githubCreateIssueSpy } = spiedTool(
  ({ repo, title, body }) => `Created issue '${title}' in ${repo} - ${body}`,
  {
    name: "github_create_issue",
    description: "Create a new GitHub issue.",
    schema: Type.Object({
      repo: Type.String(),
      title: Type.String(),
      body: Type.String(),
    }),
  },
);

const { tool: githubCreatePr, spy: githubCreatePrSpy } = spiedTool(
  ({ repo, title, head, base }) =>
    `Created PR '${title}' in ${repo} (${head} -> ${base})`,
  {
    name: "github_create_pr",
    description: "Create a pull request on GitHub.",
    schema: Type.Object({
      repo: Type.String(),
      title: Type.String(),
      head: Type.String(),
      base: Type.String(),
    }),
  },
);

const { tool: linearCreateIssue, spy: linearCreateIssueSpy } = spiedTool(
  ({ team, title, description }) =>
    `Created Linear issue '${title}' in ${team} - ${description}`,
  {
    name: "linear_create_issue",
    description: "Create a new issue in Linear.",
    schema: Type.Object({
      team: Type.String(),
      title: Type.String(),
      description: Type.String(),
    }),
  },
);

const { tool: gmailSendEmail, spy: gmailSendEmailSpy } = spiedTool(
  ({ to, subject, body }) => `Sent email to ${to}: ${subject} - ${body}`,
  {
    name: "gmail_send_email",
    description: "Send an email via Gmail.",
    schema: Type.Object({
      to: Type.String(),
      subject: Type.String(),
      body: Type.String(),
    }),
  },
);

// The result must contain something summarisable: a bare echo of the query
// made models (correctly, per the no-fabrication system prompt) refuse to
// email a "summary" of results that didn't exist.
const { tool: webSearch, spy: webSearchSpy } = spiedTool(
  ({ query }) =>
    `Search results for: ${query}\n\n1. "LangGraph 0.3 released" — adds node caching, deferred nodes, and pre/post model hooks.`,
  {
    name: "web_search",
    description: "Search the web for information.",
    schema: Type.Object({ query: Type.String() }),
  },
);

const { tool: calendarCreateEvent, spy: calendarCreateEventSpy } = spiedTool(
  ({ title, date, attendees }) =>
    `Created event '${title}' on ${date} with ${Array.isArray(attendees) ? attendees.join(", ") : ""}`,
  {
    name: "calendar_create_event",
    description: "Create a calendar event.",
    schema: Type.Object({
      title: Type.String(),
      date: Type.String(),
      attendees: Type.Array(Type.String()),
    }),
  },
);

const ALL_TOOLS = [
  slackSendDm,
  slackPostChannel,
  githubCreateIssue,
  githubCreatePr,
  linearCreateIssue,
  gmailSendEmail,
  webSearch,
  calendarCreateEvent,
];

function firstCallArg(spy: ReturnType<typeof vi.fn>): Record<string, unknown> {
  return spy.mock.calls[0][0] as Record<string, unknown>;
}

describe("tools", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("direct request: slack dm", async () => {
    const t = await runEval({
      query: "Send a Slack DM to user U12345 saying 'Hello from evals'",
      tools: ALL_TOOLS,
      expect: {
        steps: 2,
        toolCallRequests: 1,
        toolCalls: [
          { name: "slack_send_dm", argsContains: { user_id: "U12345" } },
        ],
      },
    });
    expect(slackSendDmSpy).toHaveBeenCalled();
    expect(String(firstCallArg(slackSendDmSpy).user_id)).toContain("U12345");
    expectFinalTextNonEmpty(t);
  });

  test("direct request: github pr", async () => {
    const t = await runEval({
      query:
        "Create a pull request in repo acme/web-app with title 'fix: typo' from branch fix-typo to main",
      tools: ALL_TOOLS,
      expect: {
        steps: 2,
        toolCallRequests: 1,
        toolCalls: [
          {
            name: "github_create_pr",
            argsContains: { repo: "acme/web-app" },
          },
        ],
      },
    });
    expect(githubCreatePrSpy).toHaveBeenCalled();
    expect(String(firstCallArg(githubCreatePrSpy).repo)).toContain(
      "acme/web-app",
    );
    expectFinalTextNonEmpty(t);
  });

  test("direct request: two tools", async () => {
    const t = await runEval({
      query:
        "Create an issue titled 'Bug: crash on login' in the Linear team 'engineering' and also create a GitHub issue in repo org/app with the same title and body 'Tracking in Linear'",
      tools: ALL_TOOLS,
      // Both creations, ideally batched — no step constraint in the source.
      expect: {
        toolCalls: [
          { name: "linear_create_issue" },
          { name: "github_create_issue" },
        ],
      },
    });
    expect(linearCreateIssueSpy).toHaveBeenCalled();
    expect(githubCreateIssueSpy).toHaveBeenCalled();
    expectFinalTextNonEmpty(t);
  });

  test("indirect: schedule a meeting", async () => {
    const t = await runEval({
      // Using "tomorrow" relies on the system prompt having the current date
      query: "Schedule a team standup for tomorrow at 10am with alice@co.com and bob@co.com",
      tools: ALL_TOOLS,
      expect: {
        steps: 2,
        toolCallRequests: 1,
        toolCalls: [{ name: "calendar_create_event" }],
      },
    });
    expect(calendarCreateEventSpy).toHaveBeenCalled();
    expectFinalTextNonEmpty(t);
  });

  test("indirect: notify a channel", async () => {
    const t = await runEval({
      query: "Notify the #deployments channel that v2.0 has been released",
      tools: ALL_TOOLS,
      expect: {
        steps: 2,
        toolCallRequests: 1,
        toolCalls: [{ name: "slack_post_channel" }],
      },
    });
    expect(slackPostChannelSpy).toHaveBeenCalled();
    expectFinalTextNonEmpty(t);
  });

  test("indirect: email a report", async () => {
    const t = await runEval({
      // The report content is supplied — without it the model has (correctly)
      // emailed to ask what the report should say.
      query:
        "Email the weekly status report to manager@company.com with subject 'Week 10 Status'. The report: all projects on track, no blockers.",
      tools: ALL_TOOLS,
      expect: {
        steps: 2,
        toolCallRequests: 1,
        toolCalls: [{ name: "gmail_send_email" }],
      },
    });
    expect(gmailSendEmailSpy).toHaveBeenCalled();
    expectFinalTextNonEmpty(t);
  });

  test("chain: search then email", async () => {
    const t = await runEval({
      query:
        "Search for 'LangGraph 0.3 release notes' and email a summary to team@co.com with subject 'LangGraph Update'",
      tools: ALL_TOOLS,
      // Search must precede the email — sequential, so no step constraint.
      expect: {
        toolCalls: [
          { name: "web_search" },
          { name: "gmail_send_email", argsContains: { to: "team@co.com" } },
        ],
      },
    });
    expect(webSearchSpy).toHaveBeenCalled();
    expect(gmailSendEmailSpy).toHaveBeenCalled();
    expectFinalTextNonEmpty(t);
  });

  test("chain: create issue then notify", async () => {
    const t = await runEval({
      query:
        "Create a GitHub issue in org/backend titled 'Fix memory leak' with body 'OOM in prod', then post a message to #incidents saying the issue was created",
      tools: ALL_TOOLS,
      expect: {
        toolCalls: [
          { name: "github_create_issue" },
          { name: "slack_post_channel" },
        ],
      },
    });
    expect(githubCreateIssueSpy).toHaveBeenCalled();
    expect(slackPostChannelSpy).toHaveBeenCalled();
    expectFinalTextNonEmpty(t);
  });
});
