/**
 * `pnpm eval:diff <a.json> <b.json>` — compare two agent-eval result files.
 * Surfaces pass/fail transitions and, beyond that, step-count and shape-score
 * deltas: an efficiency regression (more steps, sloppier trajectory for the
 * same task) shows up even when pass/fail is unchanged.
 */

import { readFile } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { shapeScore, type CaseResult, type RunResultsFile } from "../harness/types";

// `pnpm eval:diff` runs with cwd = the package dir, but the user typically types
// paths relative to where they invoked pnpm. INIT_CWD (set by pnpm/npm) is that
// directory, so resolve relative args against it.
function resolveArg(p: string): string {
  if (isAbsolute(p)) return p;
  return resolve(process.env.INIT_CWD ?? process.cwd(), p);
}

function summary(rs: RunResultsFile): string {
  return `${rs.summary.passed}/${rs.summary.total} pass · ${rs.git_sha} · ${rs.model}`;
}

function pad(s: string, n: number): string {
  return s.length >= n ? s : s + " ".repeat(n - s.length);
}

function status(r: CaseResult | undefined): string {
  if (!r) return "—";
  return r.pass ? "pass" : "FAIL";
}

function steps(r: CaseResult | undefined): string {
  return r?.metrics ? String(r.metrics.steps) : "—";
}

function stepDelta(a: CaseResult | undefined, b: CaseResult | undefined): string {
  if (!a?.metrics || !b?.metrics) return "";
  const d = b.metrics.steps - a.metrics.steps;
  if (d === 0) return "";
  return d > 0 ? `+${d} steps` : `${d} steps`;
}

function tokenTotal(r: CaseResult | undefined): number | null {
  const m = r?.metrics;
  if (!m || (m.tokensIn == null && m.tokensOut == null)) return null;
  return (m.tokensIn ?? 0) + (m.tokensOut ?? 0);
}

function tokens(r: CaseResult | undefined): string {
  const t = tokenTotal(r);
  return t == null ? "—" : String(t);
}

function tokenDelta(a: CaseResult | undefined, b: CaseResult | undefined): string {
  const ta = tokenTotal(a);
  const tb = tokenTotal(b);
  if (ta == null || tb == null || ta === tb) return "";
  const d = tb - ta;
  return d > 0 ? `+${d} tok` : `${d} tok`;
}

function shape(r: CaseResult | undefined): string {
  const checks = r?.metrics?.shape;
  if (!checks || checks.length === 0) return "—";
  return `${checks.filter((c) => c.pass).length}/${checks.length}`;
}

function shapeDelta(a: CaseResult | undefined, b: CaseResult | undefined): string {
  const sa = shapeScore(a?.metrics);
  const sb = shapeScore(b?.metrics);
  if (sa == null || sb == null || sa === sb) return "";
  return sb > sa ? "shape ↑" : "shape ↓";
}

async function main(): Promise<void> {
  const [aPath, bPath] = process.argv.slice(2);
  if (!aPath || !bPath) {
    console.error("usage: pnpm eval:diff <a.json> <b.json>");
    process.exit(1);
  }
  const [a, b] = (
    await Promise.all([
      readFile(resolveArg(aPath), "utf8"),
      readFile(resolveArg(bPath), "utf8"),
    ])
  ).map((s) => JSON.parse(s) as RunResultsFile);

  const names = Array.from(
    new Set([...a.cases.map((c) => c.name), ...b.cases.map((c) => c.name)]),
  ).sort();
  const aMap = new Map(a.cases.map((c) => [c.name, c]));
  const bMap = new Map(b.cases.map((c) => [c.name, c]));

  console.log(`A: ${a.tag} (${summary(a)})`);
  console.log(`B: ${b.tag} (${summary(b)})`);
  console.log();

  const cols = [
    pad("case", 44),
    pad("A", 6),
    pad("B", 6),
    pad("A↦B steps", 12),
    pad("A↦B tokens", 16),
    pad("A↦B shape", 12),
    "Δ",
  ];
  console.log(cols.join(" "));
  console.log("-".repeat(cols.join(" ").length));

  for (const name of names) {
    const ar = aMap.get(name);
    const br = bMap.get(name);
    let delta = "·";
    if (ar && br) {
      if (ar.pass && !br.pass) delta = "↓ regression";
      else if (!ar.pass && br.pass) delta = "↑ recovered";
      else {
        const parts = [
          stepDelta(ar, br),
          tokenDelta(ar, br),
          shapeDelta(ar, br),
        ].filter(Boolean);
        if (parts.length > 0) delta = parts.join(", ");
      }
    } else if (!ar && br) delta = "+ new";
    else if (ar && !br) delta = "- gone";

    console.log(
      [
        pad(name, 44),
        pad(status(ar), 6),
        pad(status(br), 6),
        pad(`${steps(ar)} ↦ ${steps(br)}`, 12),
        pad(`${tokens(ar)} ↦ ${tokens(br)}`, 16),
        pad(`${shape(ar)} ↦ ${shape(br)}`, 12),
        delta,
      ].join(" "),
    );
  }
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
