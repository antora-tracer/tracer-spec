import assert from "node:assert/strict";
import test from "node:test";
import { compareRuns, renderComparison } from "../scripts/evaluate-skills.js";

const cases = (checks) => ({ configurations: { with_skill: { expectations: checks }, without_skill: { expectations: [] } } });
const report = (evaluations) => ({ evaluations });

test("compareRuns states every result and flags the one a change turns from pass to fail", () => {
  const previous = report([{ id: 1, name: "keeps its promise", ...cases([{ text: "The skill answers.", passed: true }]) }]);
  const current = report([{ id: 1, name: "keeps its promise", ...cases([{ text: "The skill answers.", passed: false }]) }]);
  const result = compareRuns(previous, current);

  assert.equal(result.comparisons.length, 1);
  assert.equal(result.regressions.length, 1);
  assert.deepEqual(
    result.comparisons.map((item) => [item.configuration, item.text, item.from, item.to]),
    [["with_skill", "The skill answers.", true, false]],
  );
  assert.deepEqual(result.changed.map((item) => item.text), ["The skill answers."]);
});

test("compareRuns states an unchanged result beside the previous run's and leaves it out of changed", () => {
  const previous = report([{ id: 1, name: "case", ...cases([{ text: "same", passed: true }, { text: "changed", passed: false }]) }]);
  const current = report([{ id: 1, name: "case", ...cases([{ text: "same", passed: true }, { text: "changed", passed: true }]) }]);
  const result = compareRuns(previous, current);

  assert.deepEqual(result.comparisons.map((item) => [item.text, item.from, item.to]), [["same", true, true], ["changed", false, true]]);
  assert.deepEqual(result.changed.map((item) => item.text), ["changed"]);
  assert.equal(result.regressions.length, 0);
});

test("compareRuns reports a case the previous report does not hold", () => {
  const result = compareRuns(report([]), report([{ id: 4, name: "new case", ...cases([]) }]));

  assert.equal(result.comparisons.length, 1);
  assert.equal(result.comparisons[0].note, "absent from the previous report");
  assert.equal(result.changed.length, 0);
  assert.equal(result.regressions.length, 0);
});

test("renderComparison names the regressions before the rest of the results", () => {
  const previous = report([{ id: 1, name: "case", ...cases([{ text: "check", passed: true }, { text: "steady", passed: true }]) }]);
  const current = report([{ id: 1, name: "case", ...cases([{ text: "check", passed: false }, { text: "steady", passed: true }]) }]);
  const rendered = renderComparison(compareRuns(previous, current), "eval-results/previous");

  assert.match(rendered, /Scenarios turned from pass to fail:\n- case \[with_skill\]: check — pass -> fail/);
  assert.match(rendered, /Every scenario's result beside the previous run:/);
  assert.match(rendered, /- case \[with_skill\]: steady — pass -> pass/);
});
