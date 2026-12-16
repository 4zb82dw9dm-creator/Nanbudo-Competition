import { buildPlanning } from "./planningLogic.js";
import { calculatePoolPodium } from "./competitionLogic.js";

const key = value => String(value);
const same = (value, id) => value != null && key(value) === key(id);
const involves = (match, id) => [match.competitorId, match.akaId, match.shiroId, match.winnerId].some(value => same(value, id));
const started = match => match.statut === "Terminé" || Boolean(match.startedAt) || match.finalScore != null || match.akaScore != null || match.shiroScore != null;
const removeId = (ids, id) => (ids || []).filter(value => !same(value, id));
const cleanOfficials = (assignments, id) => Object.fromEntries(Object.entries(assignments || {}).map(([slot, assignment]) => [
  slot, same(assignment?.refereeId, id) ? { refereeId: "", manualName: "" } : assignment
]));

export function captureWithdrawalPlanning(competition) {
  const plan = buildPlanning(competition);
  if (!plan.entries.length) return undefined;
  const slot = entry => ({ categoryId: String(entry.categoryId), tatami: entry.tatami, order: entry.order, start: entry.start, end: entry.end, duration: entry.duration });
  return { morning: plan.morningEntries.map(slot), afternoon: plan.afternoonEntries.map(slot),
    kataEnd: plan.kataEnd, combatStart: plan.combatStart, ceremonyStart: plan.ceremonyStart };
}

// Do not erase scored passages, including recorded team results.
export function withdrawCompetitor(competition, id) {
  const person = (competition.competitors || []).find(c => same(c.id, id));
  if (!person) return competition;
  const pools = competition.pools || [];
  const teams = competition.teamEntries || [];
  const affectedTeams = teams.filter(t => (t.memberIds || []).some(member => same(member, id)));
  const teamIds = new Set(affectedTeams.map(t => key(t.id)));
  const teamBouts = competition.teamBouts || [];
  if (pools.some(p => (p.matches || []).some(m => involves(m, id) && started(m))) ||
      teamBouts.some(b => {
        if (b.kataPool) return (b.kataPool.matches || []).some(m => [...teamIds].some(t => involves(m, t)) && started(m));
        return [b.akaId, b.shiroId].some(t => teamIds.has(key(t))) && (b.status === "termine" || b.rounds?.length);
      })) {
    throw new Error("Ce compétiteur (ou son équipe) a déjà des résultats enregistrés. La suppression est bloquée pour les préserver.");
  }
  const withdrawnCompetitorIds = [...new Set([...(competition.withdrawnCompetitorIds || []).map(key), key(id)])];
  return {
    ...competition,
    withdrawnCompetitorIds,
    withdrawalPlanning: captureWithdrawalPlanning(competition),
    competitors: competition.competitors.filter(c => !same(c.id, id)),
    categories: (competition.categories || []).map(c => ({ ...c, competitorIds: removeId(c.competitorIds, id) })),
    pools: pools.map(p => {
      const affected = (p.competitorIds || []).some(member => same(member, id)) || (p.matches || []).some(m => involves(m, id));
      const matches = (p.matches || []).filter(m => !involves(m, id)).map(m => m.refereeOverrides ? { ...m, refereeOverrides: cleanOfficials(m.refereeOverrides, id) } : m);
      if (!affected) return matches.every((m, i) => m === p.matches[i]) ? p : { ...p, matches };
      const next = { ...p, competitorIds: removeId(p.competitorIds, id), matches,
        rankingLocked: [], podium: null, poolTieBreakOrder: removeId(p.poolTieBreakOrder, id),
        kataFlagOrder: removeId(p.kataFlagOrder, id), statut: matches.length ? "En cours" : "Sans passage" };
      return p.isFinalsPool || p.isManualFinal ? next : calculatePoolPodium(next).pool;
    }),
    teamEntries: teams.map(t => teamIds.has(key(t.id)) ? { ...t, memberIds: removeId(t.memberIds, id), compositionConfirmed: false } : t),
    refereeAssignments: Object.fromEntries(Object.entries(competition.refereeAssignments || {}).map(([tatami, assignments]) => [tatami, cleanOfficials(assignments, id)])),
  };
}

// A stale tatami snapshot may still contain deleted matches. Never restore them.
export function excludeWithdrawnMatches(pools, ids = []) {
  if (!ids.length) return pools;
  return pools.map(pool => {
    const matches = (pool.matches || []).filter(m => !ids.some(id => involves(m, id)));
    const competitorIds = (pool.competitorIds || []).filter(member => !ids.some(id => same(member, id)));
    return matches.length === (pool.matches || []).length && competitorIds.length === (pool.competitorIds || []).length ? pool : { ...pool, matches, competitorIds };
  });
}
