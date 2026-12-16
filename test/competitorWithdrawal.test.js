import test from "node:test";
import assert from "node:assert/strict";
import { withdrawCompetitor, excludeWithdrawnMatches } from "../src/competitorWithdrawal.js";
import { buildPlanning } from "../src/planningLogic.js";

const make = () => ({
 id:"test", planningMode:"youth_first",
 competitors:[{id:1,age:10},{id:2,age:15},{id:3,age:15},{id:4,age:11}],
 categories:[{id:"k",competitorIds:[1,2,3]},{id:"r",competitorIds:[1,4,2]}],
 pools:[
 {id:"k1",categoryId:"k",nom:"Kata 1",discipline:"kata",tatami:1,competitorIds:[1,2,3],matches:[1,2,3].flatMap(id=>[1,2].map(round=>({id:"k"+id+round,akaId:id,competitorId:id,kataRound:round,ordre:id*2+round,statut:"À jouer"})))},
 {id:"r1",categoryId:"r",nom:"Randori",discipline:"randori",tatami:2,competitorIds:[1,4,2],matches:[{id:"r14",akaId:1,shiroId:4,statut:"À jouer",ordre:1},{id:"r12",akaId:1,shiroId:2,statut:"À jouer",ordre:2},{id:"r42",akaId:4,shiroId:2,statut:"Terminé",akaScore:4,shiroScore:2,winnerId:4,ordre:3}]}
 ],
 teamEntries:[{id:"t",kind:"kata_equipe",kataGroup:"Kata 1",name:"Team",memberIds:[1,2,3],compositionConfirmed:true}],
 planningAdjustments:{k:{start:550,tatami:1}},
 refereeAssignments:{1:{Shushin:{refereeId:"1"},Fukushin:{refereeId:"2"}}}
});
const planTimes = plan=>plan.entries.map(({categoryId,start,end,order,tatami})=>({categoryId,start,end,order,tatami}));
test("withdrawal removes all individual references without moving pools, timings or other results",()=>{
 const before=make(), after=withdrawCompetitor(before,"1");
 assert.deepEqual(after.competitors.map(c=>c.id),[2,3,4]);
 assert.deepEqual(after.categories.map(c=>c.competitorIds),[[2,3],[4,2]]);
 assert.deepEqual(after.pools.map(p=>p.id),["k1","r1"]);
 assert.deepEqual(after.pools[0].matches.map(m=>m.id),["k21","k22","k31","k32"]);
 assert.deepEqual(after.pools[1].matches,[before.pools[1].matches[2]]);
 assert.deepEqual(after.teamEntries[0].memberIds,[2,3]);
 assert.equal(after.teamEntries[0].compositionConfirmed,false);
 assert.equal(after.refereeAssignments[1].Shushin.refereeId,"");
 assert.deepEqual(planTimes(buildPlanning(after)),planTimes(buildPlanning(before)));
 assert.deepEqual(after.planningAdjustments,before.planningAdjustments);
 assert.equal(before.competitors.length,4);
});
test("stale matches for a withdrawn competitor cannot reappear",()=>{
 const before=make(); const after=excludeWithdrawnMatches(before.pools,["1"]);
 assert.deepEqual(after.map(p=>p.competitorIds),[[2,3],[4,2]]);
 assert.deepEqual(after[1].matches,[before.pools[1].matches[2]]);
});
test("a withdrawal with recorded results is rejected",()=>{
 const before=make(); before.pools[0].matches[0].statut="Terminé";
 assert.throws(()=>withdrawCompetitor(before,1),/résultats enregistrés/);
});
test("multiple withdrawals preserve the original schedule",()=>{
 const before=make(), after=withdrawCompetitor(withdrawCompetitor(before,1),3);
 assert.deepEqual(planTimes(buildPlanning(after)),planTimes(buildPlanning(before)));
 assert.deepEqual(after.withdrawnCompetitorIds,["1","3"]);
});
