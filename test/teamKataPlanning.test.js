import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPlanning } from "../src/planningLogic.js";

const teamEntries = [
  { id: "a", kind: "kata_equipe", kataGroup: "Kata 1", name: "A", memberIds: ["1","2","3"] },
  { id: "b", kind: "kata_equipe", kataGroup: "Kata 1", name: "B", memberIds: ["4","5","6"] },
  { id: "c", kind: "ju_randori_equipe", name: "C", memberIds: ["7"] },
  { id: "d", kind: "ju_randori_equipe", name: "D", memberIds: ["8"] },
];
const combat = { id: "jr", kind: "ju_randori_equipe", akaId: "c", shiroId: "d" };
const legacy = { id: "old", kind: "kata_equipe", akaId: "a", shiroId: "b" };
const key = "team-planning-kata-group-Kata 1";
const competition = { teamEntries, teamBouts: [legacy, combat], planningAdjustments: { [key]: { tatami: 2, start: 570, order: 1 } }, pools: [] };
test("registered and legacy Kata teams stay visible without changing competition data", () => {
  const before = JSON.stringify(competition);
  const p = buildPlanning(competition);
  assert.equal(p.entries.length, 2);
  assert.equal(p.entries[0].categoryId, key);
  assert.equal(p.entries[0].tatami, 2);
  assert.equal(p.entries[0].start, 570);
  assert.equal(p.entries[0].duration, 10);
  assert.equal(p.entries[0].disciplineLabel, "Kata par équipe");
  assert.equal(p.entries[1].teamBoutId, "jr");
  assert.equal(JSON.stringify(competition), before);
  assert.equal(buildPlanning({...competition, teamBouts: [combat]}).entries.length, 2);
});
test("generated Kata event replaces provisional entry and inherits adjustments", () => {
  const event = { id: "new", kind: "kata_equipe", kataGroup: "Kata 1", teamIds: ["a","b"], kataPool: { competitorIds: ["a","b"], matches: Array(4).fill({}) } };
  const p = buildPlanning({...competition, teamBouts: [event, combat]});
  assert.equal(p.entries.length, 2);
  assert.equal(p.entries[0].teamBoutId, "new");
  assert.equal(p.entries[0].tatami, 2);
  assert.equal(p.entries[0].start, 570);
  assert.equal(p.entries[0].duration, 10);
});
