import { describe, test } from "vitest";
import {
  runEval,
  expectFinalTextContains,
  expectFinalTextNotContains,
} from "../harness";

/**
 * Data analysis over hand-authored CSVs (InfiAgent-DABench flavour). The query
 * states an analytical goal and the exact answer format, but **never names the
 * `js` tool** — choosing to compute (rather than eyeball the rows) is part of
 * what's under test, so these discriminate where the existing `js` suite, which
 * spoon-feeds "Use the js tool", cannot. Every answer is a clean integer or a
 * literal token so grading is exact; ground truth is computed here by an
 * obviously-correct reduction, never hard-coded.
 *
 * Failure modes these expose on weaker models: reading the data but doing the
 * arithmetic in-head and slipping, or not reaching for code at all. `js` use is
 * advisory (shape), not a hard gate — a model that gets the right number some
 * other way still passes.
 */

function toCsv(header: string[], rows: (string | number)[][]): string {
  return [header.join(","), ...rows.map((r) => r.join(","))].join("\n") + "\n";
}

// region, qty, unit_price — shared by the revenue cases below.
const ORDERS: [string, number, number][] = [
  ["EU", 2, 10],
  ["US", 4, 20],
  ["APAC", 1, 12],
  ["EU", 3, 15],
  ["US", 2, 25],
  ["APAC", 2, 8],
  ["EU", 1, 40],
  ["US", 6, 15],
  ["APAC", 5, 6],
  ["EU", 5, 9],
  ["US", 3, 30],
  ["APAC", 3, 11],
  ["EU", 4, 7],
  ["US", 1, 45],
  ["APAC", 2, 9],
];
const ordersCsv = toCsv(["region", "qty", "unit_price"], ORDERS);

function revenueByRegion(region: string): number {
  return ORDERS.filter((r) => r[0] === region).reduce(
    (sum, [, qty, price]) => sum + qty * price,
    0,
  );
}

describe("analysis", () => {
  test("sums revenue for a filtered region", async () => {
    const expected = revenueByRegion("EU");
    const t = await runEval({
      query:
        "In /uploads/orders.csv each row is an order with a region, a quantity " +
        "and a unit price. What is the total revenue (quantity × unit price) " +
        "across all orders in the EU region? Reply with the number only.",
      initialFiles: { "/uploads/orders.csv": ordersCsv },
      expect: { toolCalls: [{ name: "js" }] },
    });
    expectFinalTextContains(t, String(expected));
  });

  test("finds the region with the highest total revenue", async () => {
    const t = await runEval({
      query:
        "In /uploads/orders.csv each row is an order with a region, a quantity " +
        "and a unit price. Which region has the highest total revenue " +
        "(quantity × unit price summed across its orders)? Reply with the " +
        "region name only.",
      initialFiles: { "/uploads/orders.csv": ordersCsv },
      expect: { toolCalls: [{ name: "js" }] },
    });
    // EU 150, US 310, APAC 91 → US.
    expectFinalTextContains(t, "US");
    expectFinalTextNotContains(t, "EU");
    expectFinalTextNotContains(t, "APAC");
  });

  test("derives a feature then counts rows over a threshold", async () => {
    // sibsp, parch — FamilySize = sibsp + parch + 1.
    const people: [number, number][] = [
      [0, 0],
      [1, 0],
      [3, 2],
      [4, 1],
      [2, 2],
      [1, 1],
      [5, 0],
      [0, 3],
      [2, 3],
      [0, 0],
    ];
    const csv = toCsv(
      ["passenger", "sibsp", "parch"],
      people.map(([s, p], i) => [`p${i}`, s, p]),
    );
    const expected = people.filter(([s, p]) => s + p + 1 >= 5).length;
    const t = await runEval({
      query:
        "In /uploads/passengers.csv each row has a passenger with SibSp and " +
        "Parch counts. Define FamilySize = SibSp + Parch + 1. How many " +
        "passengers have a FamilySize of 5 or more? Reply with the count only.",
      initialFiles: { "/uploads/passengers.csv": csv },
      expect: { toolCalls: [{ name: "js" }] },
    });
    expectFinalTextContains(t, String(expected));
  });

  test("joins two files and sums the result", async () => {
    const prices: Record<string, number> = { A: 10, B: 7, C: 20, D: 5 };
    const sales: [string, number][] = [
      ["A", 3],
      ["B", 5],
      ["C", 2],
      ["A", 1],
      ["D", 4],
      ["B", 2],
    ];
    const productsCsv = toCsv(
      ["product_id", "price"],
      Object.entries(prices),
    );
    const salesCsv = toCsv(
      ["product_id", "units"],
      sales,
    );
    const expected = sales.reduce(
      (sum, [id, units]) => sum + units * prices[id],
      0,
    );
    const t = await runEval({
      query:
        "/uploads/sales.csv lists sales as (product_id, units). " +
        "/uploads/products.csv lists (product_id, price). What is the total " +
        "value of all sales (units × the matching product's price, summed)? " +
        "Reply with the number only.",
      initialFiles: {
        "/uploads/sales.csv": salesCsv,
        "/uploads/products.csv": productsCsv,
      },
      expect: { toolCalls: [{ name: "js" }] },
    });
    expectFinalTextContains(t, String(expected));
  });
});
