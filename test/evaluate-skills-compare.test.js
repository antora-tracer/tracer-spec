import assert from "node:assert/strict";
import test from "node:test";
import { compareRuns, renderComparison } from "../scripts/evaluate-skills.js";

const cases = (checks) => ({ configurations: { with_skill: { expectations: checks }, without_skill: { expectations: [] } } });
const report = (evaluations) => ({ evaluations });

test("compareRuns reports a scenario the change turns from pass to fail", () => {
  const previous = report([{ id: 1, name: "keeps its promise", ...cases([{ text: "The skill answers.", passed: true }]) }]);
  const current = report([{ id: 1, name: "keeps its promise", ...cases([{ text: "The skill answers.", passed: false }]) }]);
  const result = compareRuns(previous, current);

  assert.equal(result.regressions.length, 1);
  assert.deepEqual(
    result.deltas.map((delta) => [delta.configuration, delta.text, delta.from, delta.to]),
    [["with_skill", "The skill answers.", true, false]],
  );
});

test("compareRuns reports only the results that changed", () => {
  const previous = report([{ id: 1, name: "case", ...cases([{ text: "same", passed: true }, { text: "changed", passed: false }]) }]);
  const current = report([{ id: 1, name: "case", ...cases([{ text: "same", passed: true }, { text: "changed", passed: true }]) }]);
  const result = compareRuns(previous, current);

  assert.equal(result.regressions.length, 0);
  assert.deepEqual(result.deltas.map((delta) => [delta.text, delta.from, delta.to]), [["changed", false, true]]);
});

test("compareRuns reports a case the previous report does not hold", () => {
  const result = compareRuns(report([]), report([{ id: 4, name: "new case", ...cases([]) }]));

  assert.equal(result.deltas.length, 1);
  assert.equal(result.deltas[0].note, "absent from the previous report");
  assert.equal(result.regressions.length, 0);
});

test("renderComparison names the regressions before the rest of the deltas", () => {
  const previous = report([{ id: 1, name: "case", ...cases([{ text: "check", passed: true }]) }]);
  const current = report([{ id: 1, name: "case", ...cases([{ text: "check", passed: false }]) }]);
  const rendered = renderComparison(compareRuns(previous, current), "eval-results/previous");

  assert.match(rendered, /Scenarios turned from pass to fail:/);
  assert.match(rendered, /- case \[with_skill\]: check — pass -> fail/);
});
