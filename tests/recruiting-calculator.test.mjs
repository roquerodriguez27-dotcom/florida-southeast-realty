import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";

const compiled = ts.transpileModule(fs.readFileSync(new URL("../lib/recruiting.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
}).outputText;
const { compareRecruitingPlan, RECRUITING_EXAMPLE, FSR_RESIDENTIAL_SIDE_FEE } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`);
const compare = (changes = {}) => compareRecruitingPlan({ ...RECRUITING_EXAMPLE, ...changes });

test("approved flat fee compares annual production against the agent's retained split", () => {
  assert.equal(FSR_RESIDENTIAL_SIDE_FEE, 495);
  assert.deepEqual(compare().comparison, {
    currentSplitCost: 20000, currentOtherFees: 0, currentBrokerageCost: 20000,
    fsrBrokerageCost: 4950, currentNet: 80000, fsrNet: 95050, difference: 15050, closedSides: 10,
  });
});

test("monthly, annual and per-side fees are separate and added once", () => {
  const result = compare({ agentSplit: "100", monthlyFee: "99", annualFee: "250", transactionFee: "395" }).comparison;
  assert.equal(result.currentBrokerageCost, 5388);
  assert.equal(result.fsrBrokerageCost, 4950);
  assert.equal(result.difference, 438);
});

test("an annual split cap stops only the split cost, not the other brokerage fees", () => {
  const result = compare({ hasSplitCap: true, splitCap: "16000", monthlyFee: "99", annualFee: "250", transactionFee: "395" }).comparison;
  assert.equal(result.currentSplitCost, 16000);
  assert.equal(result.currentOtherFees, 5388);
  assert.equal(result.currentBrokerageCost, 21388);
  assert.equal(compare({ hasSplitCap: true, splitCap: "30000" }).comparison.currentSplitCost, 20000);
});

test("a cheaper current plan remains a negative difference and break-even stays zero", () => {
  const cheaper = compare({ agentSplit: "100", transactionFee: "295" }).comparison;
  assert.equal(cheaper.difference, -2000);
  assert.equal(compare({ agentSplit: "100", transactionFee: "495" }).comparison.difference, 0);
});

test("zero production is valid but does not erase recurring current fees", () => {
  const result = compare({ grossCommission: "0", closedSides: "0", monthlyFee: "99" }).comparison;
  assert.equal(result.currentNet, -1188);
  assert.equal(result.fsrNet, 0);
  assert.equal(result.difference, 1188);
  assert.equal(compare({ closedSides: "0" }).comparison, null);
});

test("blank, negative and nonfinite figures cannot produce plausible results", () => {
  for (const key of ["grossCommission", "closedSides", "agentSplit", "monthlyFee", "annualFee", "transactionFee"]) {
    for (const value of ["", " ", "-1", "Infinity", "NaN", "1e309", "unknown"]) {
      const result = compare({ [key]: value });
      assert.equal(result.comparison, null, `${key}=${value}`);
      assert.ok(result.errors[key], `${key}=${value}`);
    }
  }
  assert.ok(compare({ agentSplit: "101" }).errors.agentSplit);
  assert.ok(compare({ closedSides: "2.5" }).errors.closedSides);
  assert.ok(compare({ hasSplitCap: true, splitCap: "" }).errors.splitCap);
  assert.ok(compare({ hasSplitCap: false, splitCap: "" }).comparison);
});

test("decimal money is rounded to cents without hiding a negative net", () => {
  const result = compare({ grossCommission: "1000.10", closedSides: "3", agentSplit: "90", transactionFee: "0.15" }).comparison;
  assert.equal(result.currentSplitCost, 100.01);
  assert.equal(result.currentOtherFees, 0.45);
  assert.equal(result.currentNet, 899.64);
  assert.equal(result.fsrNet, -484.9);
  assert.equal(result.difference, -1384.54);
});
