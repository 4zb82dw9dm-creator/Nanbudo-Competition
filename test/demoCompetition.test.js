import test from "node:test";
import assert from "node:assert/strict";
import { COMPLETE_TEST_COMPETITION_NAME, createCompleteTestCompetition, simulateCompleteTestCompetition } from "../src/demoCompetitionData.js";
import { buildAutomaticCategories, calculateRanking, generateMatches, unresolvedPoolTieGroups } from "../src/competitionLogic.js";
import { ageCompetitionRule, prepareCategoriesForPools } from "../src/categoryRules.js";

test("Demo age recommendations remain available", () => {
  assert.equal(ageCompetitionRule(5).kataGroup, "Kata 0");
  assert.equal(ageCompetitionRule(7).kataGroup, "Kata 0");
  assert.equal(ageCompetitionRule(8).kataGroup, "Kata 1");
  assert.equal(ageCompetitionRule(10).kataGroup, "Kata 1");
  assert.equal(ageCompetitionRule(11).kataGroup, "Kata 1");
  assert.equal(ageCompetitionRule(12).kataGroup, "Kata 2");
});

test("pool preparation preserves a manually selected Kata group regardless of age", () => {
  const competitors = [{ id: "child", sexe: "Homme", age: 10 }];
  const [category] = prepareCategoriesForPools([{
    id: "wrong-kata",
    nom: "Kata 0 · 10 ans · Homme",
    discipline: "kata_individuel",
    kataGroup: "Kata 0",
    competitorIds: ["child"],
    manual: true,
  }], competitors);
  assert.equal(category.kataGroup, "Kata 0");
  assert.match(category.nom, /^Kata 0\b/);
});

test("the complete demo has 100 competitors, 30 referees and broad age coverage", () => {
  const demo = createCompleteTestCompetition();
  const competitors = demo.competitors.filter(({ typeInscription }) => typeInscription === "Compétiteur");
  const referees = demo.competitors.filter(({ typeInscription }) => typeInscription === "Arbitre");
  assert.equal(demo.nom, COMPLETE_TEST_COMPETITION_NAME);
  assert.equal(demo.tatamis, 3);
  assert.equal(demo.categories.length, 25);
  assert.ok(demo.isDemoCompetition);
  assert.equal(competitors.length, 100);
  assert.equal(referees.length, 30);
  assert.ok(demo.categories.every((category) => category.competitorIds.length === 4));
  assert.equal(new Set(demo.categories.flatMap((category) => category.competitorIds)).size, 100);
  assert.equal(new Set(competitors.map(({ nom, prenom }) => `${nom} ${prenom}`)).size, 100);
  assert.ok(Math.min(...competitors.map(({ age }) => age)) <= 7);
  assert.ok(Math.max(...competitors.map(({ age }) => age)) >= 65);
  assert.equal(Object.keys(demo.refereeAssignments).length, 3);
  assert.ok(Object.values(demo.refereeAssignments).every((team) => Object.keys(team).length === 8));
});

test("demo categories never mix sexes and retain the sample Kata group", () => {
  const demo = createCompleteTestCompetition();
  const competitors = demo.competitors.filter(({ typeInscription }) => typeInscription === "Compétiteur");
  for (const category of demo.categories) {
    const members = competitors.filter((competitor) => category.competitorIds.includes(competitor.id));
    assert.equal(new Set(members.map(({ sexe }) => sexe)).size, 1);
    const maxAge = Math.max(...members.map(({ age }) => age));
    if (category.discipline === "randori") assert.ok(maxAge <= 12);
    if (category.discipline.startsWith("kata")) assert.equal(category.kataGroup, ageCompetitionRule(maxAge).kataGroup);
  }
});

test("pool preparation keeps complete same-sex groups separate", () => {
  const competitors = [
    ...Array.from({ length: 7 }, (_, index) => ({ id: `h${index + 1}`, sexe: "Homme", age: 10 })),
    ...Array.from({ length: 5 }, (_, index) => ({ id: `f${index + 1}`, sexe: "Femme", age: 10 })),
  ];
  const category = { id: "mixed", nom: "Randori · Mixte", discipline: "randori", competitorIds: competitors.map(({ id }) => id) };
  const split = prepareCategoriesForPools([category], competitors);
  assert.deepEqual(split.map(({ competitorIds }) => competitorIds.length).sort((a, b) => a - b), [5, 7]);
  assert.ok(split.every((item) => new Set(item.competitorIds.map((id) => competitors.find((competitor) => competitor.id === id).sexe)).size === 1));
});

test("pool preparation never mixes sexes automatically when one group is undersized", () => {
  const competitors = [
    ...Array.from({ length: 5 }, (_, index) => ({ id: `h${index + 1}`, sexe: "Homme", age: 10 })),
    ...Array.from({ length: 2 }, (_, index) => ({ id: `f${index + 1}`, sexe: "Femme", age: 10 })),
  ];
  const category = { id: "mixed", nom: "Randori · Mixte", discipline: "randori", competitorIds: competitors.map(({ id }) => id) };
  const split = prepareCategoriesForPools([category], competitors);
  assert.deepEqual(split.map(({ competitorIds }) => competitorIds.length).sort((a, b) => a - b), [2, 5]);
  assert.ok(split.every(({ sexe }) => sexe !== "Mixte"));
  assert.equal(prepareCategoriesForPools([{ ...category, manualMixed: true }], competitors).length, 1);
});

test("pool preparation keeps two undersized sex groups separate unless manually mixed", () => {
  const competitors = [
    { id: "h1", sexe: "Homme", age: 10 }, { id: "h2", sexe: "Homme", age: 10 },
    { id: "f1", sexe: "Femme", age: 10 }, { id: "f2", sexe: "Femme", age: 10 },
  ];
  const category = { id: "mixed", nom: "Randori · Mixte", discipline: "randori", competitorIds: competitors.map(({ id }) => id) };
  const split = prepareCategoriesForPools([category], competitors);
  assert.deepEqual(split.map(({ competitorIds }) => competitorIds.length), [2, 2]);
  assert.ok(split.every(({ sexe }) => sexe !== "Mixte"));
  const [manual] = prepareCategoriesForPools([{ ...category, manualMixed: true }], competitors);
  assert.equal(manual.competitorIds.length, 4);
});

test("pool preparation converts Randori above 12 but preserves Kata level", () => {
  const competitors = [{ id: "adult", sexe: "Homme", age: 18 }];
  const [combat] = prepareCategoriesForPools([{ id: "r", nom: "Randori · Seniors · Homme", discipline: "randori", registrationCategory: "Randori", competitorIds: ["adult"] }], competitors);
  const [kata] = prepareCategoriesForPools([{ id: "k", nom: "Kata 1 · Seniors · Homme", discipline: "kata_individuel", kataGroup: "Kata 1", competitorIds: ["adult"] }], competitors);
  assert.equal(combat.discipline, "ju_randori");
  assert.equal(combat.registrationCategory, "Ju Randori");
  assert.equal(kata.kataGroup, "Kata 1");
});

test("one category always remains on one tatami and planning disciplines are session-ready", () => {
  const demo = createCompleteTestCompetition();
  for (const category of demo.categories) {
    const pools = demo.pools.filter((pool) => pool.categoryId === category.id);
    assert.equal(new Set(pools.flatMap((pool) => [pool.tatami, ...pool.matches.map((match) => match.tatami)])).size, 1);
  }
  assert.deepEqual(new Set(demo.pools.map(({ tatami }) => tatami)), new Set([1, 2, 3]));
});

test("simulation supplies kata rankings, negative-point ordering and a targeted tie", () => {
  const simulated = simulateCompleteTestCompetition(createCompleteTestCompetition());
  const kataPools = simulated.pools.filter(({ discipline }) => discipline.startsWith("kata"));
  assert.ok(kataPools.every(({ podium, statut }) => podium && statut === "Terminée"));
  assert.deepEqual(calculateRanking(kataPools[0]).map(({ finalScore }) => finalScore), [9.1, 8.8, 8.6, 8.3]);

  const negativePool = simulated.pools.find(({ scenario }) => scenario === "B/D");
  assert.deepEqual(calculateRanking(negativePool).map(({ negativePoints }) => negativePoints), [2, 4, 6, 8]);
  assert.deepEqual(unresolvedPoolTieGroups(negativePool), []);
  assert.ok(negativePool.matches.some(({ winnerId }) => winnerId === null));

  const threeWayPool = simulated.pools.find(({ scenario }) => scenario === "C/E");
  assert.deepEqual(calculateRanking(threeWayPool).map(({ negativePoints }) => negativePoints), [1, 3, 3, 5]);
  assert.deepEqual(unresolvedPoolTieGroups(threeWayPool), [[threeWayPool.competitorIds[1], threeWayPool.competitorIds[2]]]);
  assert.equal(threeWayPool.statut, "En attente de départage");
});

test("simulation is unavailable to a real competition", () => {
  const realCompetition = { id: "real", nom: "Open réel", pools: [] };
  assert.equal(simulateCompleteTestCompetition(realCompetition), realCompetition);
});

test("combat matches alternate competitors within each round", () => {
  const matches = generateMatches(["a", "b", "c", "d"], { id: "category", discipline: "ju_randori" });
  assert.equal(matches.length, 6);
  assert.equal(new Set(matches.flatMap(({ akaId, shiroId }) => [akaId, shiroId])).size, 4);
  assert.equal(new Set([matches[0].akaId, matches[0].shiroId, matches[1].akaId, matches[1].shiroId]).size, 4);
  assert.equal(new Set(matches.map(({ akaId, shiroId }) => [akaId, shiroId].sort().join("-"))).size, 6);
});

test("automatic Kata groups ignore age, preserve enrollment levels and leave missing levels for manual choice", () => {
  const people = [
    { id: "a", age: 6, sexe: "Homme", categoriesInscription: ["Kata 0", "Randori"] },
    { id: "b", age: 15, sexe: "Homme", categoriesInscription: ["Kata 0", "Randori"] },
    { id: "c", age: 20, sexe: "Femme", niveauKata: "Kata 1", categoriesInscription: ["Kata"] },
    { id: "d", age: 10, sexe: "Homme", categoriesInscription: ["Kata"] }
  ];
  const categories = buildAutomaticCategories(people);
  const kata = categories.filter(c => c.discipline === "kata_individuel");
  assert.deepEqual(kata.find(c => c.kataGroup === "Kata 0").competitorIds, ["a", "b"]);
  assert.equal(kata.find(c => c.competitorIds.includes("c")).kataGroup, "Kata 1");
  assert.equal(kata.find(c => c.competitorIds.includes("d")).kataGroup, "");
  assert.equal(categories.filter(c => c.discipline === "randori").length, 2);
  assert.deepEqual(prepareCategoriesForPools(kata, people).map(c => c.kataGroup), ["Kata 0", "Kata 1", ""]);
});
