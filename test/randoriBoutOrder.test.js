import test from "node:test";
import assert from "node:assert/strict";
import { generateMatches } from "../src/competitionLogic.js";
import { sortArbitrationMatches } from "../src/arbitrationSorting.js";

function verifyOrder(matches, ids) {
  const ordered = matches.map(match => ({ match })).sort(sortArbitrationMatches).map(({ match }) => match);
  const pairs = new Set(ordered.map(match => [match.akaId, match.shiroId].sort().join(":")));
  assert.equal(ordered.length, ids.length * (ids.length - 1) / 2);
  assert.equal(pairs.size, ordered.length);
  for (const id of ids) {
    let consecutive = 0;
    for (const match of ordered) {
      consecutive = [match.akaId, match.shiroId].includes(id) ? consecutive + 1 : 0;
      assert.ok(consecutive <= 2, `${id} has three consecutive bouts`);
    }
  }
}

test("Randori: no three consecutive bouts in generated pool order", () => {
  for (let count = 2; count <= 20; count++) {
    const ids = Array.from({ length: count }, (_, index) => String(index + 1));
    verifyOrder(generateMatches(ids, { id: "randori-test", discipline: "randori" }), ids);
  }
});

test("Randori: a five-person pool keeps the limit after any one withdrawal", () => {
  const ids = ["A", "B", "C", "D", "E"];
  const matches = generateMatches(ids, { id: "randori-test", discipline: "randori" });
  for (const absent of ids) {
    verifyOrder(matches.filter(match => ![match.akaId, match.shiroId].includes(absent)), ids.filter(id => id !== absent));
  }
});
