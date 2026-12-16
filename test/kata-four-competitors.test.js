import test from "node:test";
import assert from "node:assert/strict";
import { buildPoolsForCategory, generateMatches, calculateRanking, calculatePoolPodium, isPoolComplete } from "../src/competitionLogic.js";

const ids = ["A", "B", "C", "D"];
const category = { id: "kata-test", discipline: "kata_individuel", kataGroup: "Kata 2" };
const scores = { A: [4.5, 4.7], B: [4.6, 4.6], C: [4.3, 4.4], D: [4.2, 4.1] };
const makePool = () => ({
  id: "pool-kata-test", categoryId: category.id, discipline: category.discipline,
  competitorIds: ids, matches: generateMatches(ids, category),
});

test("four competitors get two complete ordered Kata rounds", () => {
  const pool = makePool();
  assert.equal(pool.matches.length, 8);
  assert.deepEqual(pool.matches.map(m => m.ordre), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(pool.matches.map(m => [m.kataRound, m.competitorId]), [
    [1, "A"], [1, "B"], [1, "C"], [1, "D"],
    [2, "A"], [2, "B"], [2, "C"], [2, "D"],
  ]);
});

test("podium stays closed until all eight Kata performances are completed", () => {
  const pool = makePool();
  pool.matches = pool.matches.map((m, i) => i === 7 ? m : {
    ...m, finalScore: scores[m.competitorId][m.kataRound - 1], statut: "Terminé",
  });
  assert.equal(isPoolComplete(pool), false);
  assert.equal(calculatePoolPodium(pool).pool.podium, undefined);
  pool.matches[7] = { ...pool.matches[7], finalScore: scores.D[1], statut: "Terminé" };
  assert.equal(isPoolComplete(pool), true);
});

test("ranking uses sum and average of both Kata performances", () => {
  const pool = makePool();
  pool.matches = pool.matches.map(m => ({
    ...m, finalScore: scores[m.competitorId][m.kataRound - 1], statut: "Terminé",
  }));
  const ranking = calculateRanking(pool);
  assert.deepEqual(ranking.map(r => r.competitorId), ["A", "B", "C", "D"]);
  assert.equal(ranking[0].kataTotal, 9.2);
  assert.equal(ranking[0].kataAverage, 4.6);
  assert.equal(ranking[0].kataRoundsCompleted, 2);
  // A and B are equal on both-round total; a tie-break is required before podium.
  const outcome = calculatePoolPodium(pool);
  assert.equal(outcome.tieGroups.length, 1);
  assert.deepEqual(outcome.tieGroups[0], ["A", "B"]);
  assert.equal(outcome.pool.podium, null);
});

test("Kata categories of any size generate one complete category with two passages per competitor", () => {
  for (const count of [1, 4, 5, 6, 7, 8, 12, 31]) {
    const competitorIds = Array.from({ length: count }, (_, index) => "K" + index);
    const input = { ...category, nom: "Kata 2 · Seniors", competitorIds };
    const generated = buildPoolsForCategory(input, { tatamiCount: 3, startIndex: 1 });
    assert.equal(generated.length, 1, "Kata must not be partitioned");
    const [pool] = generated;
    assert.equal(pool.nom, input.nom);
    assert.deepEqual([...pool.competitorIds].sort(), [...competitorIds].sort());
    assert.equal(pool.matches.length, 2 * count);
    assert.equal(pool.tatami, 2);
    for (const id of competitorIds) {
      assert.deepEqual(pool.matches.filter(m => m.competitorId === id).map(m => m.kataRound), [1, 2]);
    }
    const completed = { ...pool, matches: pool.matches.map((m, i) => ({ ...m, statut: i === 2 * count - 1 ? "À jouer" : "Terminé", finalScore: 4 + competitorIds.indexOf(m.competitorId) / 10 })) };
    assert.equal(calculatePoolPodium(completed).pool.podium, null);
    completed.matches.at(-1).statut = "Terminé";
    const result = calculatePoolPodium(completed);
    assert.equal(result.tieGroups.length, 0);
    assert.equal(result.pool.podium.firstId, competitorIds.at(-1));
    assert.equal(result.pool.rankingLocked.length, count);
  }
  assert.deepEqual(buildPoolsForCategory({ ...category, competitorIds: [] }), []);
});

test("Randori and Ju-Randori retain the existing combat pool limit of five", () => {
  const competitorIds = Array.from({ length: 12 }, (_, i) => "C" + i);
  for (const discipline of ["randori", "ju_randori"]) {
    const pools = buildPoolsForCategory({ id: discipline, nom: discipline, discipline, competitorIds });
    assert.equal(pools.length, 3);
    assert.ok(pools.every(pool => pool.competitorIds.length <= 5));
    assert.deepEqual(pools.flatMap(pool => pool.competitorIds).sort(), [...competitorIds].sort());
  }
});
