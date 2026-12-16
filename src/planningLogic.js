import { disciplineLabel, normalizeTeamCombatPool } from "./competitionLogic.js";

export const PLANNING_TATAMIS = [1, 2, 3];
export const isKata = (discipline = "") => String(discipline).startsWith("kata");
export const minutesToTime = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}h${String(Math.round(minutes) % 60).padStart(2, "0")}`;

const hasAutomaticFinals = (pools = []) => { const qualifiers = pools.filter(pool => !pool.isFinalsPool && !pool.isManualFinal); return qualifiers.length === 2 && qualifiers.every(pool => new Set(pool.competitorIds || []).size >= 3) && new Set(qualifiers.flatMap(pool => pool.competitorIds || [])).size >= 6; };

// Two passes of 2 minutes per registered athlete or team.
export const kataDuration = (count) => count * 4;

// Calibrage SUD TEST : Randori 2m52, Ju-Randori 4m44, marge de transition incluse.
export const combatPassageMinutes = (discipline) => discipline === "randori" ? 3.5 : 5.5;

export function estimateCategoryDuration(pools = []) {
  if (isKata(pools[0]?.discipline)) return kataDuration(new Set(pools.filter(pool => !pool.isFinalsPool).flatMap(pool => (pool.competitorIds || []).map(String))).size);
  const matches = pools.filter((pool) => !pool.isFinalsPool).reduce((total, pool) => total + (pool.matches?.length || 0), 0);
  const passageMinutes = combatPassageMinutes(pools[0]?.discipline);
  const finalsMinutes = !isKata(pools[0]?.discipline) && hasAutomaticFinals(pools) ? 2 * passageMinutes : 0;
  return Math.max(5, Math.ceil((matches * passageMinutes + finalsMinutes + 2) / 5) * 5);
}

function categoryLoad(category) {
  if (Number.isFinite(category.duration)) return category.duration;
  const count = category.competitorIds?.length || 0;
  return isKata(category.discipline) ? kataDuration(count) : Math.max(15, count * (count - 1) / 2 * combatPassageMinutes(category.discipline)) + 2;
}

function assignPhase(categories, tatamiCount, result) {
  const loads = Array.from({ length: tatamiCount }, () => 0);
  [...categories]
    .sort((a, b) => categoryLoad(b) - categoryLoad(a))
    .forEach((category) => {
      const index = loads.indexOf(Math.min(...loads));
      result.set(String(category.id), index + 1);
      loads[index] += categoryLoad(category);
    });
}

function combatDisciplinePriority(discipline = "") {
  return discipline === "randori" ? 0 : 1;
}

export function buildPlanning(competition) {
  competition = normalizeTeamCombatPool(competition);
  const groups = new Map();
  // Duplicate unplayed pools can survive synchronization under different IDs.
  // Count each identical category/participant set once, preferring recorded progress.
  const uniquePools = new Map();
  for (const pool of competition.pools || []) {
    const key = pool.isManualFinal || pool.isFinalsPool ? String(pool.id) : JSON.stringify([String(pool.categoryId || pool.id), pool.discipline, [...new Set((pool.competitorIds || []).map(String))].sort()]);
    const current = uniquePools.get(key);
    const progress = p => (p?.matches || []).filter(m => m.statut === "Terminé").length;
    if (!current || progress(pool) > progress(current) || (progress(pool) === progress(current) && /Poule unique$/.test(pool.nom || ""))) uniquePools.set(key, pool);
  }
  const teamCombatBouts = (competition.teamBouts || []).some(bout => bout.kind === "ju_randori_equipe");
  [...uniquePools.values()].filter((pool) => !pool.isManualFinal && !(teamCombatBouts && pool.discipline === "ju_randori_equipe" && !(pool.matches || []).some(match => match.statut === "Terminé"))).forEach((pool) => { const key = String(pool.categoryId || pool.id); groups.set(key, [...(groups.get(key) || []), pool]); });
  const adjustments = competition.planningAdjustments || {};
  const categories = [...groups].map(([categoryId, allPools], sourceOrder) => { const pools = allPools.filter((pool) => !pool.isFinalsPool); const finalsPool = allPools.find((pool) => pool.isFinalsPool); return ({ categoryId, pools, sourceOrder,
    name: pools[0].nom?.replace(/ · Poule \d+$/, "") || "Catégorie", discipline: pools[0].discipline,
    competitors: [...new Set(pools.flatMap((pool) => pool.competitorIds || []))], duration: estimateCategoryDuration(pools), finalMinutes: combatPassageMinutes(pools[0].discipline),
    tatami: Number(adjustments[categoryId]?.tatami || pools[0].tatami || 1),
    finals: !isKata(pools[0].discipline) && hasAutomaticFinals(pools) ? [
      { label: "PETITE FINALE — 3e et 4e places", participants: "2e Poule 1 contre 2e Poule 2", match: finalsPool?.matches?.find((match) => match.finalType === "bronze") },
      { label: "FINALE — 1re et 2e places", participants: "1re Poule 1 contre 1re Poule 2", match: finalsPool?.matches?.find((match) => match.finalType === "gold") },
    ] : [],
    requestedOrder: adjustments[categoryId]?.order == null ? null : Number(adjustments[categoryId].order),
    requestedStart: adjustments[categoryId]?.start == null ? null : Number(adjustments[categoryId].start) }); });
  for (const bout of competition.teamBouts || []) {
    if (bout.kind === "ju_randori_equipe" || (bout.kind === "kata_equipe" && !bout.kataPool)) continue;
    const teamIds = bout.teamIds || bout.kataPool?.competitorIds;
    const teams = (competition.teamEntries || []).filter(t => teamIds ? teamIds.map(String).includes(String(t.id)) : t.id === bout.akaId || t.id === bout.shiroId);
    const categoryId = "team-planning-" + bout.id;
    const fallbackAdjustment = isKata(bout.kind) ? adjustments["team-planning-kata-group-" + (bout.kataGroup || "Kata")] : null;
    const adjustment = { ...fallbackAdjustment, ...adjustments[categoryId] };
    const label = isKata(bout.kind) ? (bout.kataGroup || "Kata") + " par équipe" : "Ju-Randori par équipe";
    categories.push({categoryId, pools: [], sourceOrder: categories.length, name: label + " · " + teams.map(t=>t.name).join(" / "), discipline: bout.kind, teamBoutId: bout.id, teamNames: teams.map(t=>t.name), competitors: [...new Set(teams.flatMap(t=>t.memberIds || []))], duration: isKata(bout.kind) ? kataDuration(teams.length) : 10, tatami: Number(adjustment.tatami || 1), finals: [], requestedOrder: adjustment.order ?? null, requestedStart: adjustment.start ?? null});
  }
  const combatTeams = (competition.teamEntries || []).filter(t => t.kind === "ju_randori_equipe");
  const combatBouts = (competition.teamBouts || []).filter(b => b.kind === "ju_randori_equipe");
  if (combatTeams.length || combatBouts.length) {
    const categoryId = "team-planning-ju-randori-pool";
    const fallback = combatBouts.map(b=>adjustments["team-planning-"+b.id]).find(Boolean) || {};
    const adjustment = {...fallback,...adjustments[categoryId]};
    categories.push({categoryId,pools:[],sourceOrder:categories.length,name:"Ju-Randori par équipe · Poule unique",discipline:"ju_randori_equipe",teamBoutIds:combatBouts.map(b=>b.id),teamBoutId:combatBouts.length===1?combatBouts[0].id:undefined,teamNames:combatTeams.map(t=>t.name),competitors:[...new Set(combatTeams.flatMap(t=>t.memberIds||[]))],duration:combatBouts.length*10,tatami:Number(adjustment.tatami||1),finals:[],requestedOrder:adjustment.order??null,requestedStart:adjustment.start??null});
  }
  // Registered Kata teams must remain visible even before their sequential event
  // is generated (including competitions containing legacy team confrontations).
  const scheduledKataTeamIds = new Set((competition.teamBouts || [])
    .filter(bout => bout.kind === "kata_equipe" && bout.kataPool)
    .flatMap(bout => (bout.teamIds || bout.kataPool.competitorIds || []).map(String)));
  const pendingKataGroups = new Map();
  for (const team of competition.teamEntries || []) {
    if (team.kind !== "kata_equipe" || scheduledKataTeamIds.has(String(team.id))) continue;
    const group = team.kataGroup || "Kata";
    pendingKataGroups.set(group, [...(pendingKataGroups.get(group) || []), team]);
  }
  for (const [group, teams] of pendingKataGroups) {
    const categoryId = "team-planning-kata-group-" + group;
    const adjustment = adjustments[categoryId] || {};
    categories.push({ categoryId, pools: [], sourceOrder: categories.length,
      name: group + " par équipe · " + teams.map(t => t.name).join(" / "),
      discipline: "kata_equipe", teamNames: teams.map(t => t.name),
      competitors: [...new Set(teams.flatMap(t => t.memberIds || []))],
      duration: kataDuration(teams.length),
      tatami: Number(adjustment.tatami || 1), finals: [],
      requestedOrder: adjustment.order ?? null, requestedStart: adjustment.start ?? null });
  }
  const busy = new Map();
  const session = (items, sessionStart, priority = () => 0) => {
    const cursors = { 1: sessionStart, 2: sessionStart, 3: sessionStart };
    const defaultOrders = new Map();
    PLANNING_TATAMIS.forEach((tatami) => {
      [...items]
        .filter((item) => (PLANNING_TATAMIS.includes(item.tatami) ? item.tatami : 1) === tatami)
        .sort((a, b) => priority(a) - priority(b) || a.sourceOrder - b.sourceOrder)
        .forEach((item, index) => defaultOrders.set(item.categoryId, index + 1));
    });
    const orderFor = (item) => item.requestedOrder ?? defaultOrders.get(item.categoryId) ?? 1;
    const displayOrders = { 1: 0, 2: 0, 3: 0 };
    return [...items].sort((a, b) => orderFor(a) - orderFor(b) || priority(a) - priority(b) || a.sourceOrder - b.sourceOrder).map((item) => {
      const tatami = PLANNING_TATAMIS.includes(item.tatami) ? item.tatami : 1;
      let start = Math.max(cursors[tatami], item.requestedStart ?? sessionStart), end = start + item.duration, conflict;
      do { conflict = item.competitors.flatMap((id) => busy.get(String(id)) || []).find((slot) => start < slot.end && end > slot.start); if (conflict) { start = conflict.end; end = start + item.duration; } } while (conflict);
      item.competitors.forEach((id) => busy.set(String(id), [...(busy.get(String(id)) || []), { start, end }])); cursors[tatami] = end;
      const order = ++displayOrders[tatami];
      return { ...item, tatami, order, start, end, disciplineLabel: item.teamNames ? (isKata(item.discipline) ? "Kata par équipe" : "Ju-Randori par équipe") : disciplineLabel(item.discipline) };
    });
  };
  const youthFirst = competition.planningMode === "youth_first";
  const ages = new Map((competition.competitors || []).map(c => [String(c.id), c.age == null || c.age === "" ? NaN : Number(c.age)]));
  const isYouth = item => item.competitors.some(id => ages.get(String(id)) <= 12);
  const kataEntries = session(categories.filter(item => youthFirst ? isYouth(item) : isKata(item.discipline)), 540);
  const kataEnd = Math.max(540, ...kataEntries.map((item) => item.end));
  const lunchBreakMinutes = 90;
  const combatStart = kataEnd + lunchBreakMinutes;
  const combatEntries = session(categories.filter(item => youthFirst ? !isYouth(item) : !isKata(item.discipline)), combatStart, (item) => youthFirst ? 0 : combatDisciplinePriority(item.discipline));
  const manualFinalEntries = (competition.pools || []).filter((pool) => pool.isManualFinal).map((pool, index) => {
    const tatami = Number(pool.tatami) || 1;
    const prior = combatEntries.filter((entry) => entry.tatami === tatami);
    const earlierManual = (competition.pools || []).filter((p) => p.isManualFinal && Number(p.tatami || 1) === tatami).findIndex((p) => p.id === pool.id);
    const start = Math.max(combatStart, ...prior.map((entry) => entry.end)) + earlierManual * 10;
    return { categoryId: String(pool.id), pools: [pool], name: pool.nom, discipline: pool.discipline,
      disciplineLabel: "FINALE MANUELLE", competitors: pool.competitorIds || [],
      tatami, start, end: start + 10, duration: 10, finalMinutes: 10, order: prior.length + earlierManual + 1,
      finals: [{ label: "FINALE MANUELLE", participants: "AKA contre SHIRO", match: pool.matches?.[0] }] };
  });
  combatEntries.push(...manualFinalEntries);
  const ceremonyStart = Math.max(combatStart, ...combatEntries.map((item) => item.end));
  const reserved = competition.withdrawalPlanning;
  if (reserved) {
    const entries = [...kataEntries, ...combatEntries];
    const byId = new Map(entries.map(entry => [String(entry.categoryId), entry]));
    const restore = slots => (slots || []).flatMap(slot => {
      const current = byId.get(slot.categoryId);
      if (!current) return [];
      byId.delete(slot.categoryId);
      return [{ ...current, ...slot }];
    });
    const morning = restore(reserved.morning);
    const afternoon = restore(reserved.afternoon);
    // New categories can be added later; they must not replace reserved slots.
    for (const entry of byId.values()) (kataEntries.includes(entry) ? morning : afternoon).push(entry);
    const morningEnd = Math.max(reserved.kataEnd, ...morning.map(e => e.end));
    const afternoonEnd = Math.max(reserved.ceremonyStart, ...afternoon.map(e => e.end));
    return { entries: [...morning, ...afternoon], morningEntries: morning, afternoonEntries: afternoon, youthFirst,
      kataEnd: morningEnd, combatStart: reserved.combatStart, lunchBreakMinutes, morningEnd, afternoonStart: reserved.combatStart, ceremonyStart: afternoonEnd };
  }
  return { entries: [...kataEntries, ...combatEntries], morningEntries: kataEntries, afternoonEntries: combatEntries, youthFirst, kataEnd, combatStart, lunchBreakMinutes, morningEnd: kataEnd, afternoonStart: combatStart, ceremonyStart };
}

export function balancedTatamiAssignments(categories, tatamiCount = 3) {
  const result = new Map();
  assignPhase(categories.filter((category) => isKata(category.discipline)), tatamiCount, result);
  assignPhase(categories.filter((category) => !isKata(category.discipline)), tatamiCount, result);
  return result;
}
