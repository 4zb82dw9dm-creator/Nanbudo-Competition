import { useEffect, useMemo, useRef, useState } from "react";
import MatchManager, { PoolTieBreakManager } from "./MatchManager";
import TeamEventsManager from "./TeamEventsManager";
import KataSheet from "./KataSheet";
import CompetitionControl from "./CompetitionControl";
import { kataScore, calculatePoolPodium, calculateFinalsPodium, synchronizeTwoPoolFinals, createKataTieBreakMatches, restoreMissingKataSecondRound, normalizeKataTieBreakRounds, disciplineLabel, isPoolComplete } from "./competitionLogic";
import { competitionRulesEngine } from "./rules/competitionRulesEngine";
import { findNextArbitrationPassage, sortArbitrationMatches } from "./arbitrationSorting";
import { arbitrationSheetKey, loadArbitrationDraft } from "./arbitrationDraftStorage";
import { saveMatchResult } from "./supabase";
import { queueMatchResult } from "./offlineResultQueue";
import { buildPlanning } from "./planningLogic";
import { effectiveRefereeAssignments, refereeSlotsForDiscipline, replaceCompetitionReferee, TABLE_REFEREE_SLOTS } from "./refereeTeamRules";

const ALL_TATAMIS = "all";
const FAVORITE_TATAMI_STORAGE_KEY = "nanbudo-favorite-tatami";

function tatamiOrder(tatami) {
  return Number(tatami) || 0;
}

function ArbitrationManager({ competition, onUpdateCompetition }) {
  const pools = competition.pools || [];
  const competitors = competition.competitors || [];
  const categories = competition.categories || [];
  const [teamBoutId,setTeamBoutId]=useState(null);
  const [selected, setSelected] = useState(null);
  const [resumePool, setResumePool] = useState(null);
  const resumePoolRef = useRef(null);
  const tieAlertRef = useRef(null);
  const [historyMatch, setHistoryMatch] = useState(null);
  const [pendingTieBreak, setPendingTieBreak] = useState(null);
  const [kataFlagTie, setKataFlagTie] = useState(null);
  const [kataFlagVotes, setKataFlagVotes] = useState(["", "", "", "", ""]);
  const [showControl, setShowControl] = useState(false);
  const [editingRefereeSlot, setEditingRefereeSlot] = useState(null);
  const [activeTatami, setActiveTatami] = useState(() => localStorage.getItem(FAVORITE_TATAMI_STORAGE_KEY) || ALL_TATAMIS);
  const lastDraftSyncRef = useRef("");
  const matchStartRef = useRef({});
  const callupRef = useRef(null);
  function getCompetitor(id) { return competitors.find((competitor) => id != null && String(competitor.id) === String(id)); }
  function getCategory(id) { return categories.find((category) => category.id === id); }
  const matchesByTatami = useMemo(() => {
    // L'arbitrage doit suivre exactement le planning bleu : phase KATA d'abord
    // sur les 3 tatamis, puis RANDORI / JU-RANDORI, catégorie par catégorie.
    const planning = buildPlanning(competition);
    const planningByCategory = new Map(
      planning.entries.map((entry) => [String(entry.categoryId), entry])
    );
    const grouped = new Map();
    pools.forEach((pool, poolIndex) => {
      (pool.matches || []).forEach((match) => {
        const tatami = String(match.tatami || "Non affecté");
        if (!grouped.has(tatami)) grouped.set(tatami, []);
        const planningEntry = planningByCategory.get(String(pool.categoryId || pool.id));
        grouped.get(tatami).push({
          pool,
          match,
          planningStart: planningEntry?.start ?? Number.MAX_SAFE_INTEGER,
          planningOrder: planningEntry?.order ?? Number.MAX_SAFE_INTEGER,
          poolOrder: poolIndex,
        });
      });
    });
    return Array.from(grouped.entries())
      .sort(([tatamiA], [tatamiB]) => tatamiOrder(tatamiA) - tatamiOrder(tatamiB) || String(tatamiA).localeCompare(String(tatamiB)))
      .map(([tatami, matches]) => ({ tatami, matches: matches.sort(sortArbitrationMatches) }));
  }, [competition, pools]);
  // Older saved competitions can contain only one Kata passage per competitor.
  // Upgrade those pools on opening arbitration; never discard completed first-round notes.
  useEffect(() => {
    const repairedPools = pools.map((pool) => normalizeKataTieBreakRounds(restoreMissingKataSecondRound(pool)));
    if (repairedPools.some((pool, index) => pool !== pools[index])) {
      onUpdateCompetition({ ...competition, pools: repairedPools });
    }
  }, [competition, onUpdateCompetition]);

  // A restored competition may already have finished its imposed Kata.
  // Offer flags rather than scheduling any further scored Kata.
  useEffect(() => {
    if (kataFlagTie || selected || showControl) return;
    const pool = pools.find((item) => item.matches?.some((match) => match.isKataTieBreak)
      && item.matches.every((match) => match.statut === "Terminé")
      && calculatePoolPodium(item).tieGroups.length);
    if (!pool) return;
    setKataFlagTie({ poolId: pool.id, ids: calculatePoolPodium(pool).tieGroups[0] });
    setKataFlagVotes(["", "", "", "", ""]);
  }, [pools, kataFlagTie, selected, showControl]);

  const tatamis = matchesByTatami.map((group) => group.tatami);

  useEffect(() => {
    if (activeTatami !== ALL_TATAMIS && !tatamis.includes(activeTatami)) {
      setActiveTatami(ALL_TATAMIS);
    }
  }, [activeTatami, tatamis]);

  function handleTatamiSelection(tatami) {
    setActiveTatami(tatami);
    if (tatami === ALL_TATAMIS) {
      localStorage.removeItem(FAVORITE_TATAMI_STORAGE_KEY);
    } else {
      localStorage.setItem(FAVORITE_TATAMI_STORAGE_KEY, tatami);
    }
  }

  const selectedPool = pools.find((pool) => pool.id === selected?.poolId);
  const selectedMatch = selectedPool?.matches.find((match) => match.id === selected?.matchId);
  const selectedTimingKey = selectedPool && selectedMatch ? `${selectedPool.id}:${selectedMatch.id}` : "";

  const resumedGroup = resumePool && matchesByTatami.find((group) => group.tatami === resumePool.tatami);
  const resumedMatches = resumedGroup?.matches.filter(({ pool }) => pool.id === resumePool.poolId) || [];
  useEffect(() => {
    if (!resumePool || selected || pendingTieBreak || kataFlagTie || historyMatch || showControl || teamBoutId) return undefined;
    const frame = requestAnimationFrame(() => {
      resumePoolRef.current?.scrollIntoView({ block: "start", behavior: "auto" });
    });
    return () => cancelAnimationFrame(frame);
  }, [resumePool, selected, pendingTieBreak, kataFlagTie, historyMatch, showControl, teamBoutId]);

  useEffect(() => {
    if (!pendingTieBreak) return undefined;
    const frame = requestAnimationFrame(() => tieAlertRef.current?.scrollIntoView({ block: "start", behavior: "auto" }));
    return () => cancelAnimationFrame(frame);
  }, [pendingTieBreak]);

  useEffect(() => {
    if (!selectedTimingKey || !selectedMatch || selectedMatch.statut === "Terminé") return;
    if (!matchStartRef.current[selectedTimingKey]) {
      matchStartRef.current[selectedTimingKey] = selectedMatch.startedAt || new Date().toISOString();
    }
  }, [selectedTimingKey, selectedMatch?.statut, selectedMatch?.startedAt]);

  useEffect(() => {
    if (!selectedTimingKey) return undefined;
    const frame = requestAnimationFrame(() => {
      callupRef.current?.scrollIntoView({ block: "start", behavior: "auto" });
    });
    return () => cancelAnimationFrame(frame);
  }, [selectedTimingKey]);

  useEffect(() => {
    lastDraftSyncRef.current = "";
    if (!selectedPool || !selectedMatch || selectedMatch.statut === "Terminé") return undefined;

    const identity = { ...selectedMatch, competitionId: competition.id, poolId: selectedPool.id };
    let stopped = false;

    const syncDraft = async () => {
      const draft = loadArbitrationDraft(localStorage, identity);
      if (!draft?.payload || stopped) return;

      let livePayload = draft.payload;
      if (competitionRulesEngine.isKataDiscipline(selectedMatch.discipline) && Array.isArray(draft.payload.notes)) {
        livePayload = { kataName: draft.payload.kataName || "", kataScores: draft.payload.notes };
      }

      const draftSnapshot = JSON.stringify(livePayload);
      if (draftSnapshot === lastDraftSyncRef.current) return;

      try {
        await saveMatchResult(competition.id, selectedPool.id, {
          ...selectedMatch,
          ...livePayload,
          statut: "En cours",
          startedAt: selectedMatch.startedAt || matchStartRef.current[selectedTimingKey] || new Date().toISOString(),
          liveDraftSavedAt: draft.savedAt,
        });
        if (!stopped) lastDraftSyncRef.current = draftSnapshot;
      } catch (error) {
        console.error("Synchronisation de la saisie en cours impossible", error);
      }
    };

    syncDraft();
    const interval = setInterval(syncDraft, 500);
    return () => {
      stopped = true;
      clearInterval(interval);
    };
  }, [competition.id, selectedPool?.id, selectedMatch?.id, selectedMatch?.statut, selectedMatch?.discipline, selectedMatch?.akaId, selectedMatch?.shiroId]);

  function nextPassageFor(pool, match) {
    const group = matchesByTatami.find((item) => item.tatami === String(match.tatami || "Non affecté"));
    if (!group) return null;
    return findNextArbitrationPassage(group.matches, pool.id, match.id);
  }

  function renderNextPassage(pool, match) {
    const next = nextPassageFor(pool, match);
    if (!next) return <div className="next-passage-callout finished" ref={callupRef}><div><strong>À SUIVRE · TATAMI {match.tatami}</strong><p>Dernier passage prévu sur ce tatami.</p></div><span className="callup-finished">FIN DU TATAMI</span></div>;
    const nextMatch = next.match;
    const category = getCategory(next.pool.categoryId);
    const isKata = competitionRulesEngine.isKataDiscipline(nextMatch.discipline);
    const competitor = getCompetitor(nextMatch.competitorId || nextMatch.akaId);
    return <div className="next-passage-callout" ref={callupRef}><div className="next-passage-details"><strong>À SUIVRE · TATAMI {nextMatch.tatami}</strong><p>{disciplineLabel(nextMatch.discipline)}{category?.nom ? ` · ${category.nom}` : ""}</p>{isKata ? <h3>{competitor?.nom || "-"} {competitor?.prenom || ""}{nextMatch.isKataTieBreak ? ` · DÉPARTAGE · ${nextMatch.kataTieBreakMode}` : ""}</h3> : <div className="next-fighters"><span className="aka">AKA · {getCompetitor(nextMatch.akaId)?.nom || "-"} {getCompetitor(nextMatch.akaId)?.prenom || ""}</span><span className="shiro">SHIRO · {getCompetitor(nextMatch.shiroId)?.nom || "-"} {getCompetitor(nextMatch.shiroId)?.prenom || ""}</span></div>}</div><div className="prepare-callout"><small>PROCHAIN PASSAGE</small><strong>SE PRÉPARE</strong></div></div>;
  }

  function refereeName(assignment) {
    if (!assignment) return "Non affecté";
    if (assignment.manualName) return assignment.manualName;
    const referee = getCompetitor(assignment.refereeId);
    return referee ? `${referee.nom || ""} ${referee.prenom || ""}`.trim() : "Non affecté";
  }

  const referees = competitors
    .filter((competitor) => competitor.typeInscription === "Arbitre" || competitor.typeInscription === "Compétiteur + Arbitre")
    .sort((a, b) => `${a.nom || ""} ${a.prenom || ""}`.localeCompare(`${b.nom || ""} ${b.prenom || ""}`, "fr"));

  function occupiedPosition(assignments, tatami, slot, refereeId) {
  const id = String(refereeId || "");
  if (!id) return null;
  for (const [otherTatami, team] of Object.entries(assignments || {})) {
    for (const [otherSlot, assignment] of Object.entries(team || {})) {
      if (String(otherTatami) === String(tatami) && otherSlot === slot) continue;
      if (String(assignment?.refereeId || "") === id) return { tatami: otherTatami, slot: otherSlot };
    }
  }
  return null;
}

  function updateTatamiReferee(tatami, slot, refereeId) {
    const selectedId = String(refereeId || "");
    const assignments = competition.refereeAssignments || {};
    const alreadyAssigned = selectedId && Object.entries(assignments).some(([otherTatami, team]) =>
      Object.entries(team || {}).some(([otherSlot, assignment]) =>
        !(String(otherTatami) === String(tatami) && otherSlot === slot) &&
        String(assignment?.refereeId || "") === selectedId
      )
    );
    if (alreadyAssigned) {
      window.alert("Cet arbitre est déjà affecté à un autre poste. Libérez son affectation avant de le déplacer.");
      return;
    }
    onUpdateCompetition({
      ...competition,
      refereeAssignments: replaceCompetitionReferee(assignments, tatami, slot, selectedId),
    });
    setEditingRefereeSlot(null);
  }

  function renderRefereeTeam(tatami, discipline, editable = false) {
    const team = competition.refereeAssignments?.[tatami] || {};
    const refereeSlots = refereeSlotsForDiscipline(discipline);
    const tableCount = TABLE_REFEREE_SLOTS.filter((slot) => refereeName(team[slot]) !== "Non affecté").length;
    const tableStatus = tableCount >= 3 ? "Table complète · 3 arbitres" : tableCount >= 2 ? "Table opérationnelle · 2 arbitres minimum" : `Table incomplète · ${tableCount}/2 minimum`;
    return <div style={{ margin: "12px 0 18px", padding: "14px 16px", border: "2px solid #d7dde5", borderRadius: "12px", background: "#ffffff" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "12px", flexWrap: "wrap", alignItems: "center" }}><strong>ÉQUIPE D’ARBITRAGE · TATAMI {tatami}</strong><span style={{ fontWeight: 700 }}>{editable ? `${tableStatus} · Cliquez sur un nom pour modifier l’équipe fixe` : tableStatus}</span></div>
      <div className="match-referee-grid">{refereeSlots.map((slot) => { const assignment = team[slot] || {}; const editingKey = `tatami-${tatami}:${slot}`; const isEditing = editable && editingRefereeSlot === editingKey; return <div className="match-referee-slot" key={slot}><div className="match-referee-role">{slot}</div>{isEditing ? <select autoFocus value={String(assignment.refereeId || "")} onChange={(event) => updateTatamiReferee(tatami, slot, event.target.value)}><option value="">— Non affecté —</option>{referees.map((referee) => { const occupied = occupiedPosition(competition.refereeAssignments, tatami, slot, referee.id); return <option key={referee.id} value={String(referee.id)} disabled={Boolean(occupied)}>{referee.nom} {referee.prenom}{referee.club ? ` · ${referee.club}` : ""}{occupied ? ` · déjà affecté : Tatami ${occupied.tatami} / ${occupied.slot}` : ""}</option>; })}</select> : editable ? <button type="button" className="match-referee-name" onClick={() => setEditingRefereeSlot(editingKey)}>{refereeName(assignment)}<small>Modifier pour les prochains matchs</small></button> : <div className="match-referee-static">{refereeName(assignment)}</div>}</div>; })}</div>
    </div>;
  }

  async function swapSelectedFighters() {
    if (!selectedMatch || selectedMatch.statut === "Terminé" || !selectedMatch.akaId || !selectedMatch.shiroId) return;
    const swapped = { ...selectedMatch, akaId: selectedMatch.shiroId, shiroId: selectedMatch.akaId };
    onUpdateCompetition({ ...competition, pools: pools.map((pool) => pool.id === selectedPool.id ? { ...pool, matches: pool.matches.map((match) => match.id === swapped.id ? swapped : match) } : pool) });
    try {
      await saveMatchResult(competition.id, selectedPool.id, swapped);
    } catch (error) {
      console.warn("Inversion AKA/SHIRO conservée localement", error);
    }
  }

  async function saveMatch(result) {
    const isKataMatch = competitionRulesEngine.isKataDiscipline(selectedMatch.discipline);
    const winnerId = isKataMatch ? selectedMatch.akaId : result.vainqueur === "aka" ? selectedMatch.akaId : result.vainqueur === "shiro" ? selectedMatch.shiroId : null;
    const now = new Date().toISOString();
    const timingKey = `${selectedPool.id}:${selectedMatch.id}`;
    const preserveTiming = selectedMatch.statut === "Terminé" && selectedMatch.startedAt && selectedMatch.endedAt;
    const startedAt = preserveTiming ? selectedMatch.startedAt : selectedMatch.startedAt || matchStartRef.current[timingKey] || now;
    const endedAt = preserveTiming ? selectedMatch.endedAt : now;
    const durationSeconds = preserveTiming && selectedMatch.durationSeconds
      ? selectedMatch.durationSeconds
      : Math.max(0, Math.round((new Date(endedAt).getTime() - new Date(startedAt).getTime()) / 1000));
    const refereeTeam = effectiveRefereeAssignments(competition.refereeAssignments?.[selectedMatch.tatami] || {}, selectedMatch.refereeOverrides || {});
    const refereeTeamSnapshot = Object.fromEntries(Object.entries(refereeTeam).map(([slot, assignment]) => [slot, refereeName(assignment)]));
    const shushinName = refereeTeamSnapshot.Shushin || refereeTeamSnapshot.Sushin || refereeTeamSnapshot.shushin || refereeTeamSnapshot.sushin || "Non renseigné";
    const completedMatch = {
      ...selectedMatch,
      ...result,
      akaScore: result.scoreAka,
      shiroScore: result.scoreShiro,
      winnerId,
      statut: "Terminé",
      startedAt,
      endedAt,
      durationSeconds,
      refereeSnapshot: { shushin: shushinName, team: refereeTeamSnapshot, tatami: selectedMatch.tatami },
      shushinName,
    };

    // Local-first: the result is committed to the competition state below even
    // when Supabase is unreachable. Remote sync is best-effort and retryable.
    try {
      const synced = await saveMatchResult(competition.id, selectedPool.id, completedMatch);
      if (!synced) queueMatchResult(competition.id, selectedPool.id, completedMatch);
    } catch (error) {
      console.warn("Résultat conservé localement, synchronisation différée", error);
      queueMatchResult(competition.id, selectedPool.id, completedMatch);
    }

    const updatedPools = pools.map((pool) => {
      if (pool.id !== selectedPool.id) return pool;
      let matches = pool.matches.map((match) => match.id === selectedMatch.id ? completedMatch : match);

      // Si une note du passage initial est modifiée, les anciens départages ne sont plus fiables.
      if (isKataMatch && !selectedMatch.isKataTieBreak && selectedMatch.statut === "Terminé") {
        matches = matches.filter((match) => !match.isKataTieBreak);
      }

      const changedPool = { ...pool, matches, poolTieBreakOrder: [], rankingLocked: [], podium: null };
      const calculation = changedPool.isFinalsPool ? calculateFinalsPodium(changedPool) : calculatePoolPodium(changedPool);

      if (calculation.tieGroups.length) {
        if (isKataMatch) {
          if (changedPool.matches.some((match) => match.isKataTieBreak)) {
            setKataFlagTie({ poolId: pool.id, ids: calculation.tieGroups[0] });
            setKataFlagVotes(["", "", "", "", ""]);
            return calculation.pool;
          }
          return createKataTieBreakMatches(calculation.pool, calculation.tieGroups);
        }
        setPendingTieBreak({ poolId: pool.id, tieGroups: calculation.tieGroups, groupIndex: 0, order: [] });
      }
      return calculation.pool;
    });
    onUpdateCompetition({ ...competition, pools: synchronizeTwoPoolFinals(updatedPools), statut: "Résultats disponibles" });
    if (!isKataMatch) {
      setResumePool({ poolId: selectedPool.id, matchId: completedMatch.id, tatami: String(selectedMatch.tatami || "Non affecté") });
    }
    setSelected(null);
    return true;
  }

  function completeTieGroup(groupOrder) {
    const pool = pools.find((item) => item.id === pendingTieBreak.poolId);
    const order = [...pendingTieBreak.order, ...groupOrder];
    if (pendingTieBreak.groupIndex + 1 < pendingTieBreak.tieGroups.length) {
      setPendingTieBreak({ ...pendingTieBreak, groupIndex: pendingTieBreak.groupIndex + 1, order });
      return;
    }
    const resolvedPool = calculatePoolPodium({ ...pool, poolTieBreakOrder: order }).pool;
    onUpdateCompetition({ ...competition, pools: synchronizeTwoPoolFinals(pools.map((item) => item.id === pool.id ? resolvedPool : item)), statut: "Résultats disponibles" });
    setPendingTieBreak(null);
  }

  function tatamiProgress(matches) {
    const finished = matches.filter(({ match }) => match.statut === "Terminé").length;
    return { finished, remaining: matches.length - finished, total: matches.length };
  }

  function groupPassagesByPool(matches) {
    const grouped = new Map();
    matches.forEach(({ pool, match }) => {
      if (!grouped.has(pool.id)) grouped.set(pool.id, { pool, matches: [] });
      grouped.get(pool.id).matches.push({ pool, match });
    });
    return Array.from(grouped.values());
  }

  function poolProgress(matches) {
    const finished = matches.filter(({ match }) => match.statut === "Terminé").length;
    const total = matches.length;
    return {
      finished,
      total,
      percentage: total ? Math.round((finished / total) * 100) : 0,
      label: finished === total ? "Terminée" : finished > 0 ? "En cours" : "À venir",
    };
  }

  function competitorLabel(id) {
    const person = getCompetitor(id);
    return person ? [person.nom, person.prenom].filter(Boolean).join(" ") : "Non renseigné";
  }

  function renderLastCombat(pool) {
    const match = pool?.matches?.find((item) => item.id === resumePool?.matchId);
    if (!match || match.statut !== "Terminé") return null;
    return <div style={{ margin: "10px 0", padding: "12px 16px", borderRadius: 10, background: "#f2f5fa" }}>
      <strong>Résultat du dernier combat</strong>
      <p style={{ margin: "6px 0" }}>AKA · {competitorLabel(match.akaId)} : {match.akaScore ?? "—"}<br />SHIRO · {competitorLabel(match.shiroId)} : {match.shiroScore ?? "—"}</p>
      <strong>{match.winnerId ? "Vainqueur : " + competitorLabel(match.winnerId) : "Égalité / vainqueur non déterminé"}</strong>
    </div>;
  }

  function renderCompletedCombatPool(pool) {
    if (!isPoolComplete(pool)) return <p role="status">Tous les combats de cette poule sur ce tatami sont terminés. Des combats restent à arbitrer.</p>;
    const category = getCategory(pool.categoryId);
    const categoryPools = pools.filter((item) => String(item.categoryId) === String(pool.categoryId) && item.discipline === pool.discipline);
    const qualifiers = categoryPools.filter((item) => !item.isFinalsPool && !item.isManualFinal);
    const needsFinals = !pool.isFinalsPool && !pool.isManualFinal && qualifiers.length === 2
      && qualifiers.every((item) => new Set(item.competitorIds || []).size >= 3)
      && new Set(qualifiers.flatMap((item) => item.competitorIds || [])).size >= 6;
    const poolOnly = !pool.isFinalsPool && !pool.isManualFinal && (needsFinals || categoryPools.filter((item) => !item.isFinalsPool && !item.isManualFinal).length > 1 || categoryPools.some((item) => item.isFinalsPool || item.isManualFinal));
    const calculation = pool.isManualFinal && pool.podium ? { pool, tieGroups: [] } : pool.isFinalsPool ? calculateFinalsPodium(pool) : calculatePoolPodium(pool);
    const result = calculation.pool;
    if (calculation.tieGroups.length || !result.podium?.firstId) return <section role="alert" style={{ margin: "12px 0", padding: 18, border: "2px solid #b45309", borderRadius: 12, background: "#fff7e6" }}>
      <h3 style={{ margin: "0 0 8px", color: "#92400e" }}>ATTENTION — {calculation.tieGroups.length ? "DÉPARTAGE NÉCESSAIRE" : "RÉSULTAT À COMPLÉTER"}</h3>
      <p>{category?.nom || pool.nom} · Aucun classement définitif ne peut être annoncé.</p>
      {renderLastCombat(pool)}
      {calculation.tieGroups.length > 0 && <><p>Compétiteurs à départager :</p><ul>{calculation.tieGroups.map((ids, index) => <li key={index}>{ids.map(competitorLabel).join(" / ")}</li>)}</ul><button className="primary" type="button" onClick={() => setPendingTieBreak({ poolId: pool.id, tieGroups: calculation.tieGroups, groupIndex: 0, order: [] })}>Arbitrer le départage</button></>}
      {!calculation.tieGroups.length && <p>Vérifiez le résultat des finales dans la liste des combats ci-dessous.</p>}
    </section>;
    const podiumIds = [result.podium.firstId, result.podium.secondId, result.podium.thirdId, result.podium.fourthId].filter((id) => id != null);
    const rows = !pool.isFinalsPool && !pool.isManualFinal && result.rankingLocked?.length
      ? result.rankingLocked
      : podiumIds.map((competitorId) => ({ competitorId }));
    const heading = poolOnly ? "CLASSEMENT DE LA POULE" : pool.isFinalsPool || pool.isManualFinal ? "PODIUM DE LA CATÉGORIE" : "CLASSEMENT DE LA CATÉGORIE";
    return <section aria-label={heading} style={{ margin: "12px 0", padding: 18, border: "2px solid #166534", borderRadius: 12, background: "#f0fdf4" }}>
      <p className="surtitle" style={{ color: "#166534" }}>{heading} · TERMINÉ</p>
      <h3 style={{ margin: "6px 0" }}>{disciplineLabel(pool.discipline)} · {category?.nom || pool.nom || "Catégorie"}</h3>
      {poolOnly && <p>{pool.nom} — {needsFinals ? "Le podium de la catégorie sera établi après les finales." : "Ce classement concerne uniquement cette poule."}</p>}
      {renderLastCombat(pool)}
      <ol style={{ listStyle: "none", padding: 0, margin: "12px 0 0", display: "grid", gap: 7 }}>
        {rows.map((entry, index) => <li key={entry.competitorId} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12, padding: "10px 12px", borderRadius: 8, background: index === 0 ? "#fef3c7" : "#ffffff", border: "1px solid #d5e5d8" }}>
          <strong style={{ minWidth: 42 }}>{index + 1}{index === 0 ? "er" : "e"}</strong>
          <span style={{ flex: "1 1 160px", fontWeight: index === 0 ? 800 : 400 }}>{competitorLabel(entry.competitorId)}{getCompetitor(entry.competitorId)?.club && <small style={{ display: "block", color: "#475569" }}>{getCompetitor(entry.competitorId).club}</small>}</span>
          {entry.victories != null && <span>{entry.victories} victoire{entry.victories === 1 ? "" : "s"} · {entry.negativePoints ?? 0} pts négatifs</span>}
        </li>)}
      </ol>
    </section>;
  }

  function renderMatchCard(pool, match, currentMatchId) {
    const category = getCategory(pool.categoryId);
    const isKata = competitionRulesEngine.isKataDiscipline(match.discipline);
    const competitor = getCompetitor(match.competitorId || match.akaId);
    const winner = match.winnerId ? getCompetitor(match.winnerId) : null;
    const isCurrent = match.id === currentMatchId;
    return <article className={`competition arbitration-match-card ${match.statut === "Terminé" ? "competition-terminee" : ""} ${isCurrent ? "competition-current" : ""}`} key={`${pool.id}-${match.id}`}><div className="match-card-main"><p className="surtitle">{match.isKataTieBreak ? `DÉPARTAGE KATA · ${match.kataTieBreakMode}` : `${disciplineLabel(match.discipline)}${isKata && Number(match.kataRound) === 2 ? " · 2e PASSAGE" : ""}`} · {category?.nom}</p><h3>#{match.ordre} Tatami {match.tatami} {match.horaire && `· ${match.horaire}`}</h3>{isKata ? <p>Passage : {competitor?.nom} {competitor?.prenom} · {competitor?.club || "Club non renseigné"}{kataScore(match) != null ? ` · Total ${kataScore(match).toFixed(1)}` : ""}{match.isKataTieBreak ? ` · Tour de départage ${match.kataTieBreakRound}` : ""}</p> : <p>AKA {getCompetitor(match.akaId)?.nom} {getCompetitor(match.akaId)?.prenom} vs SHIRO {getCompetitor(match.shiroId)?.nom} {getCompetitor(match.shiroId)?.prenom}</p>}{winner && !isKata && <p>Vainqueur : {winner.nom} {winner.prenom}</p>}{isCurrent && <span className="current-match-badge">{isKata ? "Kata en cours" : "Combat en cours"}</span>}</div><div className="arbitration-card-actions"><button className="manage-button" onClick={() => setSelected({ poolId: pool.id, matchId: match.id })}>{match.statut === "Terminé" ? "Modifier" : "Arbitrer"}</button>{!isKata && <button className="manage-button" onClick={() => setHistoryMatch({ poolId: pool.id, matchId: match.id })}>Historique</button>}</div></article>;
  }

  if (kataFlagTie) {
    const eligibleIds = kataFlagTie.voteIds || kataFlagTie.ids;
    const votes = kataFlagVotes.filter(Boolean);
    const counts = eligibleIds.map((id) => ({ id, count: votes.filter((vote) => vote === id).length }))
      .sort((a, b) => b.count - a.count);
    const complete = votes.length === 5;
    const tied = complete ? counts.filter((item) => counts.some((other) => other.id !== item.id && other.count === item.count)) : [];
    const decided = complete && tied.length === 0;
    function confirmFlagVote() {
      if (!complete) return;
      if (tied.length) {
        // Preserve all settled places and revote only between tied competitors.
        const tiedIds = tied.map((item) => item.id);
        const settled = counts.filter((item) => !tiedIds.includes(item.id));
        const prior = kataFlagTie.settled || [];
        setKataFlagTie({ ...kataFlagTie, voteIds: tiedIds, settled: [...prior, ...settled], voteNumber: (kataFlagTie.voteNumber || 1) + 1 });
        setKataFlagVotes(["", "", "", "", ""]);
        return;
      }
      const pool = pools.find((item) => item.id === kataFlagTie.poolId);
      const all = [...(kataFlagTie.settled || []), ...counts];
      const ordered = all.sort((a, b) => b.count - a.count).map((item) => item.id);
      const updated = { ...pool, kataFlagOrder: ordered };
      const result = calculatePoolPodium(updated);
      onUpdateCompetition({ ...competition, pools: pools.map((item) => item.id === pool.id ? result.pool : item) });
      setKataFlagTie(null);
    }
    return <section className="arbitration-manager match-manager"><h2>Départage Kata · décision aux drapeaux</h2><p>Vote {kataFlagTie.voteNumber || 1} : chaque juge choisit un drapeau. En cas d'égalité, un nouveau vote oppose uniquement les compétiteurs encore ex æquo, sans nouveau Kata.</p>
      {kataFlagVotes.map((vote, index) => <div key={index} className="match-meta"><strong>{index === 0 ? "Sushin" : `Fukushin ${index}`}</strong>{eligibleIds.map((id) => { const c = getCompetitor(id); const colorIndex = kataFlagTie.ids.indexOf(id); const color = ["#c62f36", "#ffffff", "#2465d4"][colorIndex] || "#777777"; return <button type="button" key={id} aria-pressed={vote === id} className={vote === id ? "primary" : "manage-button"} style={{ backgroundColor: color, color: color === "#ffffff" ? "#14213d" : "#ffffff", border: vote === id ? "3px solid #d4ad40" : "2px solid #8c96a8", fontWeight: 800 }} onClick={() => setKataFlagVotes((current) => current.map((value, i) => i === index ? id : value))}>{["ROUGE", "BLANC", "BLEU"][colorIndex] || "DRAPEAU"} · {c?.nom} {c?.prenom}</button>; })}</div>)}
      <div aria-live="polite" style={{ padding: "18px", margin: "18px 0", background: "#f2f5fa", borderRadius: "14px", border: "2px solid #c8d1df" }}>
        <h3 style={{ margin: "0 0 12px" }}>Résultat des drapeaux · {votes.length}/5 votes</h3>
        <div style={{ display: "flex", gap: "12px", flexWrap: "wrap" }}>{eligibleIds.map((id) => {
          const colorIndex = kataFlagTie.ids.indexOf(id);
          const color = ["#c62f36", "#ffffff", "#2465d4"][colorIndex] || "#777";
          const competitor = getCompetitor(id);
          return <div key={id} style={{ flex: "1 1 150px", padding: "12px", background: color, color: color === "#ffffff" ? "#14213d" : "#ffffff", border: "2px solid #9aa8ba", borderRadius: "10px", textAlign: "center" }}>
            <strong style={{ display: "block", fontSize: "1.6rem" }}>{counts.find((item) => item.id === id)?.count || 0}</strong>
            <span>{["ROUGE", "BLANC", "BLEU"][colorIndex] || "DRAPEAU"} · {competitor?.nom} {competitor?.prenom}</span>
          </div>;
        })}</div>
        {complete && <p style={{ margin: "12px 0 0", fontWeight: 700 }}>{tied.length ? "Égalité : nouveau vote nécessaire" : "Vote terminé : résultat prêt à valider"}</p>}
      </div>
      {complete && tied.length > 0 && <p role="alert">Égalité aux drapeaux : un nouveau vote sera organisé uniquement entre les compétiteurs ex æquo.</p>}
      <button type="button" className="primary" disabled={!complete} onClick={confirmFlagVote}>{complete && tied.length ? "Revoter avec les couleurs restantes" : "Valider la décision aux drapeaux"}</button>
    </section>;
  }
  if (pendingTieBreak) {
    const tiePool = pools.find((item) => item.id === pendingTieBreak.poolId);
    const names = pendingTieBreak.tieGroups[pendingTieBreak.groupIndex].map(competitorLabel);
    return <div className="arbitration-manager"><section ref={tieAlertRef} role="alert" style={{ scrollMarginTop: 80, padding: 18, marginBottom: 16, border: "3px solid #b45309", borderRadius: 12, background: "#fff7e6", color: "#78350f" }}>
      <h2 style={{ margin: "0 0 8px" }}>ATTENTION — DÉPARTAGE NÉCESSAIRE</h2>
      <p><strong>{getCategory(tiePool?.categoryId)?.nom || tiePool?.nom || "Catégorie"}</strong> · Classement non définitif</p>
      <p>Groupe {pendingTieBreak.groupIndex + 1} / {pendingTieBreak.tieGroups.length} : {names.join(" / ")}</p>
      {renderLastCombat(tiePool)}
    </section><PoolTieBreakManager key={`${pendingTieBreak.poolId}-${pendingTieBreak.groupIndex}`} competitorIds={pendingTieBreak.tieGroups[pendingTieBreak.groupIndex]} getCompetitor={getCompetitor} onComplete={completeTieGroup} /></div>;
  }
  if (historyMatch) {
    const pool = pools.find((item) => item.id === historyMatch.poolId);
    const match = pool?.matches.find((item) => item.id === historyMatch.matchId);
    return <div className="arbitration-manager"><button className="back-button" onClick={() => setHistoryMatch(null)}>← Retour aux matchs</button><section className="match-history-page"><div className="manager-header"><div><p className="surtitle">HISTORIQUE DU COMBAT</p><h2>{disciplineLabel(match?.discipline)} · {getCategory(pool?.categoryId)?.nom}</h2><p>AKA {getCompetitor(match?.akaId)?.nom} {getCompetitor(match?.akaId)?.prenom} vs SHIRO {getCompetitor(match?.shiroId)?.nom} {getCompetitor(match?.shiroId)?.prenom}</p></div></div>{match?.matchHistory?.length ? <ol className="history-timeline">{match.matchHistory.map((event, index) => <li key={`${event.type}-${index}`}><strong>{event.label}</strong><span>{event.detail}</span>{event.votes && <small>{event.votes.join(" · ")}</small>}</li>)}</ol> : <div className="empty-state"><h3>Aucun historique enregistré</h3><p>Validez le combat pour enregistrer les décisions chronologiques.</p></div>}</section></div>;
  }
  if (selectedPool && selectedMatch) {
    const category = getCategory(selectedPool.categoryId);
    const matchProps = { ...selectedMatch, aka: getCompetitor(selectedMatch.akaId), shiro: getCompetitor(selectedMatch.shiroId), competitor: getCompetitor(selectedMatch.competitorId || selectedMatch.akaId), categoryName: category?.nom, poolName: selectedPool.nom, poolId: selectedPool.id, competitionId: competition.id };
    const liveSheetKey = arbitrationSheetKey(matchProps);
    return <div className="arbitration-manager"><button className="back-button" onClick={() => setSelected(null)}>← Retour aux matchs</button><div className="match-meta arbitration-match-meta"><p><strong>Discipline</strong>{disciplineLabel(selectedMatch.discipline)}</p><p><strong>Catégorie</strong>{category?.nom || "Non renseignée"}</p><p><strong>Poule</strong>{selectedPool.nom || selectedPool.id || "Non renseignée"}</p></div>{renderRefereeTeam(selectedMatch.tatami, selectedMatch.discipline, true)}{selectedMatch.isKataTieBreak && <div style={{ margin: "12px 0 18px", padding: "14px 16px", border: "2px solid #caa52f", borderRadius: "12px", background: "#fff8dc" }}><strong>DÉPARTAGE KATA · TOUR {selectedMatch.kataTieBreakRound}</strong><div style={{ marginTop: "6px" }}>{selectedMatch.kataTieBreakMode}. Le podium restera bloqué jusqu'à la fin du départage.</div></div>}{renderNextPassage(selectedPool, selectedMatch)}{competitionRulesEngine.isKataDiscipline(selectedMatch.discipline) ? <KataSheet key={liveSheetKey} match={matchProps} onSave={saveMatch} /> : <MatchManager key={liveSheetKey} match={matchProps} onSave={saveMatch} onSwapFighters={swapSelectedFighters} />}</div>;
  }

  if (showControl) return <div className="arbitration-manager"><button className="back-button" type="button" onClick={() => setShowControl(false)}>← Vue arbitrage</button><CompetitionControl competition={competition} onUpdateCompetition={onUpdateCompetition} onOpenMatch={(poolId, matchId) => { setShowControl(false); setSelected({ poolId, matchId }); }} /></div>;

  const teamEntries=buildPlanning(competition).entries.flatMap(e=>e.teamBoutIds ? e.teamBoutIds.map((id,i)=>{const b=(competition.teamBouts||[]).find(x=>x.id===id);const teams=competition.teamEntries||[];return {...e,teamBoutId:id,start:e.start+i*10,name:"Ju-Randori par équipe · "+[b?.akaId,b?.shiroId].map(t=>teams.find(x=>x.id===t)?.name||"Équipe").join(" / ")};}) : e.teamBoutId ? [e] : []);
  if(teamBoutId) return <div className="arbitration-manager"><button className="back-button" onClick={()=>setTeamBoutId(null)}>← Retour aux matchs</button><TeamEventsManager key={teamBoutId} initialBoutId={teamBoutId} competition={competition} onUpdateCompetition={onUpdateCompetition}/></div>;
  if (resumePool && resumedMatches.length) {
    const pool = resumedMatches[0].pool;
    const progress = poolProgress(resumedMatches);
    const next = resumedMatches.find(({ match }) => match.statut !== "Terminé");
    return <div className="arbitration-manager" ref={resumePoolRef} style={{ scrollMarginTop: 80 }}>
      <button className="back-button" type="button" onClick={() => { handleTatamiSelection(resumePool.tatami); setResumePool(null); }}>← Retour au tatami {resumePool.tatami}</button>
      <section className="pool-passage-group">
        <div className="pool-passage-header"><div><p className="surtitle">{disciplineLabel(pool.discipline)} · TATAMI {resumePool.tatami}</p><h3>{pool.nom || getCategory(pool.categoryId)?.nom || "Poule"}</h3><p>{progress.finished} / {progress.total} combats terminés</p></div><span className={`pool-progress-status ${next || !pool.podium ? "current" : "complete"}`}>{next || !isPoolComplete(pool) ? "En cours" : pool.podium ? "Terminée" : "Résultat à confirmer"}</span><div className="pool-progress-track"><span style={{ width: `${progress.percentage}%` }} /></div></div>
        {next ? <div className="next-passage-callout"><div><strong>COMBAT SUIVANT</strong><p>#{next.match.ordre} · AKA {getCompetitor(next.match.akaId)?.nom} {getCompetitor(next.match.akaId)?.prenom} / SHIRO {getCompetitor(next.match.shiroId)?.nom} {getCompetitor(next.match.shiroId)?.prenom}</p></div><button className="primary" type="button" onClick={() => setSelected({ poolId: pool.id, matchId: next.match.id })}>Arbitrer le combat suivant</button></div> : renderCompletedCombatPool(pool)}
        <div className="competition-list">{resumedMatches.map(({ pool: matchPool, match }) => renderMatchCard(matchPool, match, next?.match.id))}</div>
      </section>
    </div>;
  }
  const displayedGroups = activeTatami === ALL_TATAMIS ? matchesByTatami : matchesByTatami.filter((group) => group.tatami === activeTatami);
  return <div className="arbitration-manager"><div className="manager-header"><div><p className="surtitle">ARBITRAGE DIRECT</p><h2>Arbitrage par tatami</h2><p>Sélectionnez un tatami pour suivre la compétition poule par poule. Le choix est mémorisé sur cette tablette.</p></div><div><button className="primary" type="button" onClick={() => setShowControl(true)}>Vue contrôle compétition</button></div></div>{teamEntries.length>0&&<section className="card"><h3>Épreuves par équipe programmées</h3>{teamEntries.filter(e=>activeTatami===ALL_TATAMIS||String(e.tatami)===String(activeTatami)).sort((a,b)=>a.start-b.start).map(e=><div key={e.teamBoutId}><button type="button" onClick={()=>setTeamBoutId(e.teamBoutId)}>{String(Math.floor(e.start/60)).padStart(2,"0")}h{String(e.start%60).padStart(2,"0")} · Tatami {e.tatami} · {e.name} · {competition.teamBouts.find(b=>b.id===e.teamBoutId)?.status==="termine"?"Terminé":"À arbitrer"}</button></div>)}<button type="button" onClick={()=>handleTatamiSelection(ALL_TATAMIS)}>Toutes les équipes</button></section>}{pools.length === 0 ? <div className="empty-state"><h3>Aucun match disponible</h3><p>Générez et validez les poules avant l'arbitrage.</p></div> : <><div className="tatami-tabs" role="tablist" aria-label="Sélection du tatami"><button className={activeTatami === ALL_TATAMIS ? "active" : ""} onClick={() => handleTatamiSelection(ALL_TATAMIS)}>Tous</button>{tatamis.map((tatami) => <button key={tatami} className={activeTatami === tatami ? "active" : ""} onClick={() => handleTatamiSelection(tatami)}>Tatami {tatami}</button>)}</div><div className="tatami-groups">{displayedGroups.map((group) => { const progress = tatamiProgress(group.matches); const current = group.matches.find(({ match }) => match.statut !== "Terminé"); const poolGroups = groupPassagesByPool(group.matches); return <section className="tatami-group" key={group.tatami}><div className="tatami-group-header"><div><p className="surtitle">TATAMI {group.tatami}</p><h3>{progress.finished} terminés · {progress.remaining} restants</h3></div><div className="tatami-progress" aria-label={`${progress.finished} passages terminés sur ${progress.total}`}><span style={{ width: `${progress.total ? (progress.finished / progress.total) * 100 : 0}%` }} /></div></div>{renderRefereeTeam(group.tatami, "", true)}<div className="pool-passage-groups">{poolGroups.map(({ pool, matches }) => { const poolState = poolProgress(matches); const category = getCategory(pool.categoryId); const globalCurrentBelongsToPool = matches.some(({ match }) => match.id === current?.match.id); const poolCurrent = poolState.label === "En cours" || globalCurrentBelongsToPool ? matches.find(({ match }) => match.statut !== "Terminé") : null; return <section className={`pool-passage-group ${poolState.label === "Terminée" ? "pool-passage-complete" : ""}`} key={pool.id}><div className="pool-passage-header"><div><p className="surtitle">{disciplineLabel(pool.discipline)} · TATAMI {group.tatami}</p><h3>{pool.nom || category?.nom || "Poule"}</h3><p>{poolState.finished} passage{poolState.finished > 1 ? "s" : ""} terminé{poolState.finished > 1 ? "s" : ""} sur {poolState.total}</p></div><span className={`pool-progress-status ${poolState.label === "Terminée" ? "complete" : poolState.label === "En cours" ? "current" : ""}`}>{poolState.label}</span><div className="pool-progress-track" aria-label={`Progression de la poule : ${poolState.percentage} %`}><span style={{ width: `${poolState.percentage}%` }} /></div></div><div className="competition-list">{matches.map(({ pool: matchPool, match }) => renderMatchCard(matchPool, match, poolCurrent?.match.id))}</div></section>; })}</div></section>; })}</div></>}</div>;
}
export default ArbitrationManager;
