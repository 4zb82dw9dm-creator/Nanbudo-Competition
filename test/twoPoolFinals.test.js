import test from "node:test";
import assert from "node:assert/strict";
import { calculateRanking, unresolvedPoolTieGroups, synchronizeTwoPoolFinals, calculateFinalsPodium, buildPoolsForCategory, hasTwoPoolFinals, restoreMissingKataSecondRound } from "../src/competitionLogic.js";

import { estimateCategoryDuration } from "../src/planningLogic.js";

const m = (a,b,w,an=0,bn=0) => ({akaId:a,shiroId:b,winnerId:w,akaNegative:an,shiroNegative:bn,statut:"Terminé"});
const p = (id,ids,matches) => ({id,categoryId:"cat",discipline:"randori",competitorIds:ids,matches});
test("direct encounter resolves equal wins and penalties without technical tiebreak",()=>{
 const pool=p("a",["A","B"],[m("A","B","B")]);
 assert.deepEqual(calculateRanking(pool).map(x=>x.competitorId),["B","A"]);
 assert.deepEqual(unresolvedPoolTieGroups(pool),[]);
});
test("negative points precede direct encounter",()=>{
 const pool=p("a",["A","B"],[m("A","B",null,0,2)]);
 assert.deepEqual(calculateRanking(pool).map(x=>x.competitorId),["A","B"]);
});
test("two completed pools create exactly one final and one bronze match",()=>{
 const a={...p("a",["A","B","E"],[m("A","B","A"),m("A","E","A"),m("B","E","B")]),statut:"Terminée",podium:{firstId:"A",secondId:"B"}};
 const b={...p("b",["C","D","F"],[m("C","D","C"),m("C","F","C"),m("D","F","D")]),statut:"Terminée",podium:{firstId:"C",secondId:"D"}};
 const pools=synchronizeTwoPoolFinals([a,b]);
 assert.equal(pools.length,3);
 const finals=pools.find(x=>x.isFinalsPool);
 assert.equal(finals.matches.find(x=>x.finalType==="gold").akaId,"A");
 assert.equal(finals.matches.find(x=>x.finalType==="bronze").shiroId,"D");
 assert.equal(synchronizeTwoPoolFinals(pools).length,3);
 const complete={...finals,matches:finals.matches.map(x=>({...x,statut:"Terminé",winnerId:x.akaId}))};
 assert.deepEqual(calculateFinalsPodium(complete).pool.podium,{firstId:"A",secondId:"C",thirdId:"B"});
});

test("two pools of two competitors do not generate automatic finals",()=>{
 const a={...p("a",["A","B"],[m("A","B","A")]),statut:"Terminée",podium:{firstId:"A",secondId:"B"}};
 const b={...p("b",["C","D"],[m("C","D","C")]),statut:"Terminée",podium:{firstId:"C",secondId:"D"}};
 assert.equal(synchronizeTwoPoolFinals([a,b]).length,2);
});

test("Kata individuel: seuil strict de sept, deux poules équilibrées sur la même aire",()=>{
 for (const n of [3,6,7,9,13]) {
  const cat={id:"kata-"+n,nom:"Kata 2",discipline:"kata_individuel",kataGroup:"Kata 2",competitorIds:Array.from({length:n},(_,i)=>"c"+i)};
  const pools=buildPoolsForCategory(cat,{tatamiCount:3,startIndex:1});
  assert.equal(pools.length,n>6?2:1);
  assert.equal(new Set(pools.flatMap(p=>p.competitorIds)).size,n);
  assert.equal(pools.reduce((sum,p)=>sum+p.matches.length,0),n*2);
  assert.ok(pools.every(p=>p.tatami===2));
  assert.equal(hasTwoPoolFinals(pools),n>6);
  assert.equal(estimateCategoryDuration(pools),n*4+(n>6?8:0));
 }
});
test("Kata: qualifications automatiques et podium distinct pour chaque finale",()=>{
 const a={id:"a",categoryId:"k",discipline:"kata_individuel",competitorIds:["A","B","E","G"],tatami:2,statut:"Terminée",podium:{firstId:"A",secondId:"B"},matches:[{kataGroup:"Kata 2"}]};
 const b={...a,id:"b",competitorIds:["C","D","F"],podium:{firstId:"C",secondId:"D"}};
 assert.equal(synchronizeTwoPoolFinals([a,{...b,podium:null}]).length,2);
 const pools=synchronizeTwoPoolFinals([a,b]);
 const f=pools.find(p=>p.isFinalsPool);
 assert.deepEqual(f.matches.map(m=>[m.finalType,m.competitorId]),[["bronze","B"],["bronze","D"],["gold","A"],["gold","C"]]);
 assert.equal(restoreMissingKataSecondRound(f),f);
 assert.equal(synchronizeTwoPoolFinals(pools).length,3);
 const complete={...f,matches:f.matches.map(m=>({...m,statut:"Terminé",finalScore:{A:20,C:21,B:28,D:27}[m.competitorId]}))};
 assert.deepEqual(calculateFinalsPodium(complete).pool.podium,{firstId:"C",secondId:"A",thirdId:"B"});
 const tied={...complete,matches:complete.matches.map(m=>({...m,finalScore:20}))};
 assert.equal(calculateFinalsPodium(tied).tieGroups.length,2);
 assert.deepEqual(calculateFinalsPodium({...tied,kataFlagOrder:["A","C","D","B"]}).pool.podium,{firstId:"A",secondId:"C",thirdId:"D"});
});
