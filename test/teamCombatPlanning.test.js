import test from "node:test";
import assert from "node:assert/strict";
import { normalizeTeamCombatPool } from "../src/competitionLogic.js";
import { buildPlanning } from "../src/planningLogic.js";
test("team Ju-Randori uses a single round-robin pool while keeping individual events", () => {
  const teams = ["A","B","C"].map((id,i)=>({id,name:id,kind:"ju_randori_equipe",memberIds:[i*3+1,i*3+2,i*3+3]}));
  const obsolete = {id:"old",categoryId:"oldcat",discipline:"ju_randori_equipe",matches:[{statut:"À jouer"}]};
  const existing = {id:"ab",kind:"ju_randori_equipe",akaId:"A",shiroId:"B",rounds:[],status:"en_cours"};
  const input = {teamEntries:teams,teamBouts:[existing],categories:[{id:"oldcat",discipline:"ju_randori_equipe"}],pools:[obsolete],planningAdjustments:{"team-planning-ab":{tatami:2}}};
  const normalized = normalizeTeamCombatPool(input);
  assert.equal(normalized.teamBouts.length,3);
  assert.equal(normalized.teamBouts[0],existing);
  assert.deepEqual(normalized.pools,[]);
  assert.deepEqual(normalized.archivedTeamCombatPools,[obsolete]);
  assert.equal(normalizeTeamCombatPool(normalized),normalized);
  const entries = buildPlanning(normalized).entries;
  assert.equal(entries.length,1);
  assert.equal(entries[0].teamBoutIds.length,3);
  assert.equal(entries[0].tatami,2);
  assert.equal(entries[0].duration,30);
});

test("only members of constituted Ju-Randori teams appear in the category",()=>{const input={competitors:[{id:1,categoriesInscription:["Ju-Randori équipe"],sexe:"Homme"},{id:2,categoriesInscription:["Ju-Randori équipe"],sexe:"Femme"},{id:3,categoriesInscription:["Randori"]},{id:4,categoriesInscription:["Ju-Randori équipe"]}],teamEntries:[{id:"A",kind:"ju_randori_equipe",memberIds:["1","3","4"]}],categories:[],pools:[]};const n=normalizeTeamCombatPool(input);assert.equal(n.categories.length,1);assert.deepEqual(n.categories[0].competitorIds,[1,3,4]);assert.equal(n.categories[0].nom,"Ju-Randori par équipe");assert.equal(normalizeTeamCombatPool(n),n);});
