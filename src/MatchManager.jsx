import { useEffect, useMemo, useRef, useState } from "react";
import { competitionRulesEngine } from "./rules/competitionRulesEngine";
import { determineIndividualMatchWinner } from "./competitionLogic";
import { applyMaiWarning } from "./maiRules";
import { isJuRandoriDisqualified, juRandoriNegativeTotal, normalizeJuRandoriPenalties } from "./juRandoriPenaltyRules";
import { DraftRecoveryNotice, useArbitrationDraft } from "./arbitrationDrafts";
import { directFlagRowResult, isFullDirectFlagMatchResolved, isShortRandoriResolved, normalizeDirectFlagRows, scoreDirectFlagRows, setDirectFlagCount } from "./directFlagScoring";

const FUKUSHIN = ["Fukushin 1", "Fukushin 2", "Fukushin 3"];
const DECISIONS = ["AKA", "SHIRO", "HIKIWAKE"];
const FINAL_DECISIONS = ["AKA", "SHIRO"];
const ASSAULTS = ["Tsuki 1", "Tsuki 2", "Mae Geri 1", "Mae Geri 2", "Mawashi 1", "Mawashi 2", "Dernier Tsuki"];
const TIE_BREAK_ASSAULTS = ["Tsuki", "Mae Geri", "Mawashi Geri"];
const PENALTIES = [
  { id: "keikoku", label: "Keikoku", value: 0 },
  { id: "fujubun", label: "Fujubun (-1)", value: 1 },
  { id: "chui", label: "Chui (-2)", value: 2 },
  { id: "hansoku_chui", label: "Hansoku Chui (-3)", value: 3 },
  { id: "shikaku", label: "Shikaku", value: 0, disqualification: true },
];
const PENALTY_BY_ID = Object.fromEntries(PENALTIES.map((penalty) => [penalty.id, penalty]));
const MANUAL_PENALTIES = PENALTIES.filter((penalty) => penalty.id !== "shikaku");

function relabelVotes(rows, labels) { return labels.map((label, index) => ({ ...(rows?.[index] || { votes: ["", "", ""] }), label })); }
function voteResult(votes, allowDraw = true) { const counts = votes.reduce((totals, vote) => ({ ...totals, [vote]: (totals[vote] || 0) + 1 }), {}); if (counts.AKA >= 2) return "AKA"; if (counts.SHIRO >= 2) return "SHIRO"; return allowDraw && votes.every(Boolean) ? "HIKIWAKE" : ""; }
function normalizePenalties(penalties = []) { return normalizeJuRandoriPenalties(penalties).map((penalty) => ({ ...PENALTY_BY_ID[penalty.id], ...penalty })); }
function penaltyTotal(penalties) { return juRandoriNegativeTotal(penalties); }
function isDisqualified(penalties) { return isJuRandoriDisqualified(penalties); }
function groupedPenalties(penalties) { const counts = normalizePenalties(penalties).reduce((totals, penalty) => ({ ...totals, [penalty.id]: (totals[penalty.id] || 0) + 1 }), {}); return PENALTIES.map((penalty) => ({ ...penalty, count: counts[penalty.id] || 0 })).filter((penalty) => penalty.count > 0); }
export function removePenaltyFromChain(penalties, penaltyId) { const directIndex = penalties.findIndex((penalty) => penalty.id === penaltyId); if (directIndex >= 0) return penalties.filter((_, itemIndex) => itemIndex !== directIndex); if (penaltyId !== "fujubun") return penalties; let remaining = 3; return penalties.filter((penalty) => { if (remaining > 0 && penalty.id === "keikoku") { remaining -= 1; return false; } return true; }); }

function createScoreSheetState(match) {
  return { kataAka: match?.kataAka || ["", "", ""], kataShiro: match?.kataShiro || ["", "", ""], assaults: normalizeDirectFlagRows(match?.assaults, ASSAULTS), tieBreakAssaults: relabelVotes(match?.tieBreakAssaults, TIE_BREAK_ASSAULTS), finalFlags: match?.finalFlags || ["", "", ""], penalties: match?.penalties || { aka: [], shiro: [] }, maiWarnings: match?.maiWarnings || { aka: [], shiro: [] }, penaltyEvents: match?.penaltyEvents || [] };
}

function MatchManager({ match, onSave, onSwapFighters }) {
  const [swappingFighters, setSwappingFighters] = useState(false);
  async function swapFighters() {
    if (swappingFighters) return;
    setSwappingFighters(true);
    try { await onSwapFighters(); } finally { setSwappingFighters(false); }
  }
  const initialScoreSheet = createScoreSheetState(match);
  const [kataAka, setKataAka] = useState(initialScoreSheet.kataAka); const [kataShiro, setKataShiro] = useState(initialScoreSheet.kataShiro); const [assaults, setAssaults] = useState(initialScoreSheet.assaults); const [penalties, setPenalties] = useState(initialScoreSheet.penalties); const [maiWarnings, setMaiWarnings] = useState(initialScoreSheet.maiWarnings); const [penaltyEvents, setPenaltyEvents] = useState(initialScoreSheet.penaltyEvents); const [maiHistory, setMaiHistory] = useState(() => (match?.matchHistory || []).filter((event) => ["mai", "mai_conversion", "mai_removed"].includes(event.type)));
  const draftPayload = useMemo(() => ({ kataAka, kataShiro, assaults, penalties, maiWarnings, maiHistory, penaltyEvents }), [kataAka, kataShiro, assaults, penalties, maiWarnings, maiHistory, penaltyEvents]);
  const draft = useArbitrationDraft(match, draftPayload, (saved) => { setKataAka(saved.kataAka || ["", "", ""]); setKataShiro(saved.kataShiro || ["", "", ""]); setAssaults(normalizeDirectFlagRows(saved.assaults, ASSAULTS)); setPenalties(saved.penalties || { aka: [], shiro: [] }); setMaiWarnings(saved.maiWarnings || { aka: [], shiro: [] }); setMaiHistory(saved.maiHistory || []); setPenaltyEvents(saved.penaltyEvents || []); });
  const draftMounted = useRef(false); const initialDraftSnapshotRef = useRef("");
  const isKata = competitionRulesEngine.isKataDiscipline(match.discipline); const hasMai = match.discipline === "randori" || match.discipline === "ju_randori" || match.discipline === "ju_randori_equipe"; const isLocked = false;
  const sum = (values) => values.reduce((total, value) => total + Number(value || 0), 0); const kataScoreAka = sum(kataAka); const kataScoreShiro = sum(kataShiro); const kataReady = kataAka.every((value) => value !== "") && kataShiro.every((value) => value !== "") && kataScoreAka !== kataScoreShiro;

  const randoriScore = useMemo(() => { const main = scoreDirectFlagRows(assaults); const akaNegative = penaltyTotal(penalties.aka); const shiroNegative = penaltyTotal(penalties.shiro); const akaDisqualified = isDisqualified(penalties.aka); const shiroDisqualified = isDisqualified(penalties.shiro); const akaTotal = main.akaPositive - akaNegative; const shiroTotal = main.shiroPositive - shiroNegative; const fullAssaultsResolved = isFullDirectFlagMatchResolved(assaults); const shortRandoriResolved = match.discipline === "randori" && isShortRandoriResolved(assaults); const winner = determineIndividualMatchWinner({ akaTotal, shiroTotal, akaDisqualified, shiroDisqualified }); return { ...main, akaNegative, shiroNegative, akaTotal, shiroTotal, phase: "main", winner, complete: fullAssaultsResolved || shortRandoriResolved, fullAssaultsResolved, shortRandoriResolved }; }, [assaults, penalties, match.discipline]);

  function setFlagCount(rowIndex, side, value) { if (isLocked) return; setAssaults((current) => setDirectFlagCount(current, rowIndex, side, value)); }
  function addPenalty(side, penalty) { if (isLocked || penalty.id === "shikaku") return; const at = new Date().toISOString(); setPenalties((current) => ({ ...current, [side]: [...current[side], { ...penalty, at }] })); setPenaltyEvents((events) => [...events, { penaltyId: penalty.id, side, action: "add", automatic: false, source: "manual", at }]); }
  function removePenalty(side, penaltyId) { if (isLocked) return; const at = new Date().toISOString(); setPenalties((current) => ({ ...current, [side]: removePenaltyFromChain(current[side], penaltyId) })); setPenaltyEvents((events) => [...events, { penaltyId, side, action: "remove", automatic: false, source: "correction", at }]); }
  function addMai(side, assaultIndex) { if (isLocked || !hasMai || assaultIndex < 0 || assaultIndex >= assaults.length) return; const at = new Date().toISOString(); const warning = { assaultIndex, assaultLabel: assaults[assaultIndex]?.label || ASSAULTS[assaultIndex], at }; const { activeWarnings, conversion } = applyMaiWarning(maiWarnings[side], warning); const conversions = conversion ? [{ ...conversion, at }] : []; setMaiWarnings((current) => ({ ...current, [side]: activeWarnings })); setPenalties((current) => ({ ...current, [side]: [...current[side], ...conversions.map((item) => ({ ...PENALTY_BY_ID.fujubun, at, automatic: true, source: "mai", maiConversion: item }))] })); setMaiHistory((current) => [...current, { type: "mai", label: `Maai ${side.toUpperCase()}`, detail: warning.assaultLabel, at }, ...conversions.map((item) => ({ type: "mai_conversion", label: `Conversion Maai ${side.toUpperCase()}`, detail: `${item.consumed.map((mai) => mai.assaultLabel).join(" + ")} → Fujubun`, consumedCount: item.consumed.length, at }))]); setPenaltyEvents((events) => [...events, { penaltyId: "mai", side, action: "add", automatic: false, source: "mai", assaultIndex, assaultLabel: warning.assaultLabel, at }, ...conversions.map(() => ({ penaltyId: "fujubun", side, action: "add", automatic: true, source: "mai_conversion", at }))]); }
  function removeLastMai(side) { if (isLocked || !hasMai || !maiWarnings[side].length) return; const removed = maiWarnings[side][maiWarnings[side].length - 1]; const at = new Date().toISOString(); setMaiWarnings((current) => ({ ...current, [side]: current[side].slice(0, -1) })); setMaiHistory((current) => [...current, { type: "mai_removed", label: `Maai retiré ${side.toUpperCase()}`, detail: removed.assaultLabel, at }]); setPenaltyEvents((events) => [...events, { penaltyId: "mai", side, action: "remove", automatic: false, source: "correction", assaultIndex: removed.assaultIndex, assaultLabel: removed.assaultLabel, at }]); }
  function buildHistory(winner) { return [{ type: "start", label: "Début du combat", detail: `${match.aka?.nom || "AKA"} vs ${match.shiro?.nom || "SHIRO"}` }, ...assaults.map((row) => ({ type: "assault", label: row.label, detail: directFlagRowResult(row) || "En attente", akaFlags: row.akaFlags || 0, shiroFlags: row.shiroFlags || 0 })), ...maiHistory, ...["aka", "shiro"].flatMap((side) => normalizePenalties(penalties[side]).map((penalty) => ({ type: "penalty", label: `Pénalité ${side.toUpperCase()}`, detail: penalty.label }))), { type: "final", label: "Résultat final", detail: winner ? winner.toUpperCase() : "Égalité" }]; }
  async function save() { if (isKata) { if (!kataReady) return alert("Saisissez toutes les notes et départagez le match avant de valider."); return draft.finalize(() => onSave({ kataAka, kataShiro, scoreAka: kataScoreAka, scoreShiro: kataScoreShiro, vainqueur: kataScoreAka > kataScoreShiro ? "aka" : "shiro" })); } if (isLocked) return; const penaltyDisqualification = isDisqualified(penalties.aka) || isDisqualified(penalties.shiro); if (!randoriScore.complete && !penaltyDisqualification) return alert(match.discipline === "randori" ? "Pour valider un Randori, saisissez soit les 7 attaques, soit au minimum Tsuki 1, Mae Geri 1 et Mawashi 1." : "Saisissez le résultat des sept assauts avant de valider."); return draft.finalize(() => onSave({ assaults, penalties: { aka: normalizePenalties(penalties.aka), shiro: normalizePenalties(penalties.shiro) }, penaltyEvents, maiWarnings, akaNegative: randoriScore.akaNegative, shiroNegative: randoriScore.shiroNegative, scoreAka: randoriScore.akaTotal, scoreShiro: randoriScore.shiroTotal, akaScore: randoriScore.akaTotal, shiroScore: randoriScore.shiroTotal, vainqueur: randoriScore.winner, matchHistory: buildHistory(randoriScore.winner) })); }

  useEffect(() => { const scrollToTop = () => { window.scrollTo({ top: 0, left: 0, behavior: "auto" }); if (document.scrollingElement) document.scrollingElement.scrollTop = 0; }; scrollToTop(); const frame = window.requestAnimationFrame(scrollToTop); return () => window.cancelAnimationFrame(frame); }, [match.id]);
  useEffect(() => { const next = createScoreSheetState(match); setKataAka(next.kataAka); setKataShiro(next.kataShiro); setAssaults(next.assaults); setPenalties(next.penalties); setMaiWarnings(next.maiWarnings); setPenaltyEvents(next.penaltyEvents || []); setMaiHistory((match?.matchHistory || []).filter((event) => ["mai", "mai_conversion", "mai_removed"].includes(event.type))); }, [match.id]);
  useEffect(() => { const snapshot = JSON.stringify(draftPayload); if (!draftMounted.current) { draftMounted.current = true; initialDraftSnapshotRef.current = snapshot; return; } if (snapshot !== initialDraftSnapshotRef.current) draft.markChanged(); }, [draftPayload]);

  const akaDisqualified = isDisqualified(penalties.aka); const shiroDisqualified = isDisqualified(penalties.shiro); const penaltyDisqualification = akaDisqualified || shiroDisqualified; const disqualifiedSide = akaDisqualified && !shiroDisqualified ? "aka" : shiroDisqualified && !akaDisqualified ? "shiro" : null; const disqualifiedCompetitor = disqualifiedSide ? match[disqualifiedSide] : null; const winnerCompetitor = randoriScore.winner ? match[randoriScore.winner] : null;
  if (draft.pendingDraft) return <section className="match-manager"><DraftRecoveryNotice draft={draft.pendingDraft} onResume={draft.resume} onAbandon={draft.abandon} /></section>;
  if (isKata) return <section className="match-manager"><div className="manager-header"><div><p className="surtitle">KATA</p><h2>Feuille officielle de notation Kata</h2><p>{match.categoryName}</p></div></div><div className="assauts"><h3>Notes Kata</h3>{[0,1,2].map((index) => <div className="juge" key={index}><span>Juge {index + 1}</span><input type="number" step="0.1" value={kataAka[index]} onChange={(event) => setKataAka(kataAka.map((value, i) => i === index ? event.target.value : value))} placeholder="AKA" /><input type="number" step="0.1" value={kataShiro[index]} onChange={(event) => setKataShiro(kataShiro.map((value, i) => i === index ? event.target.value : value))} placeholder="SHIRO" /></div>)}</div><div className="match-result"><h3>Vainqueur</h3><p>{kataScoreAka > kataScoreShiro ? `AKA · ${match.aka?.nom} ${match.aka?.prenom}` : kataScoreShiro > kataScoreAka ? `SHIRO · ${match.shiro?.nom} ${match.shiro?.prenom}` : "Égalité / à départager"}</p><button className="primary" onClick={save} disabled={!kataReady}>Valider le résultat</button></div></section>;
  const canSwapFighters = Boolean(onSwapFighters && /^ju_randori/.test(match.discipline) && match.akaId && match.shiroId && match.statut !== "Terminé" && draft.editingEnabled && !assaults.some((row) => row.akaFlags || row.shiroFlags || row.torimasen) && !penalties.aka.length && !penalties.shiro.length && !maiWarnings.aka.length && !maiWarnings.shiro.length && !penaltyEvents.length && !maiHistory.length);
  return <section className="match-manager randori-sheet">{onSwapFighters && /^ju_randori/.test(match.discipline) && match.statut !== "Terminé" && <div style={{ display: "flex", justifyContent: "center", margin: "8px 0 12px" }}><button type="button" className="manage-button" disabled={!canSwapFighters || swappingFighters} onClick={swapFighters} title={canSwapFighters ? "Échanger les deux compétiteurs" : "Inversion disponible avant la saisie des points et pénalités"}>⇄ Inverser AKA / SHIRO</button></div>}<ControlPanel match={match} score={randoriScore} penalties={penalties} maiWarnings={maiWarnings} maiHistory={maiHistory} hasMai={hasMai} onAddPenalty={addPenalty} onRemovePenalty={removePenalty} onRemoveMai={removeLastMai} disabled={isLocked} />{penaltyDisqualification && <div className="match-result winner-highlight" role="alert"><h3>⛔ DISQUALIFICATION — COMBAT TERMINÉ</h3>{disqualifiedSide ? <><p><strong>{disqualifiedSide.toUpperCase()} · {disqualifiedCompetitor?.nom} {disqualifiedCompetitor?.prenom}</strong> : PERDANT par disqualification</p><p><strong>{randoriScore.winner?.toUpperCase()} · {winnerCompetitor?.nom} {winnerCompetitor?.prenom}</strong> : VAINQUEUR</p></> : <p>Disqualification détectée. Vérifiez les sanctions avant validation.</p>}</div>}<DirectFlagAssaults rows={assaults} disabled={isLocked || penaltyDisqualification} hasMai={hasMai} maiWarnings={maiWarnings} onAddMai={addMai} onFlag={setFlagCount} /><div className={`match-result ${randoriScore.winner ? "winner-highlight" : ""}`}><h3>{penaltyDisqualification ? "Fin du combat par disqualification" : "Résultat du combat"}</h3><p>{randoriScore.winner === "aka" ? `AKA · ${match.aka?.nom} ${match.aka?.prenom}` : randoriScore.winner === "shiro" ? `SHIRO · ${match.shiro?.nom} ${match.shiro?.prenom}` : "Égalité"}</p><button className="primary kata-validate" onClick={save} disabled={isLocked || (!randoriScore.complete && !penaltyDisqualification)}>{penaltyDisqualification ? "Valider la fin du combat" : "Valider le combat"}</button></div></section>;
}

export function ControlPanel({ match, score, penalties, maiWarnings, maiHistory, hasMai, onAddPenalty, onRemovePenalty, onRemoveMai, disabled }) { return <div className="randori-control-zone">{["aka","shiro"].map((side) => <CompetitorControlCard key={side} side={side} competitor={match[side]} score={score} penalties={penalties[side]} maiWarnings={maiWarnings[side]} maiHistory={maiHistory} hasMai={hasMai} onAddPenalty={(p) => onAddPenalty(side,p)} onRemovePenalty={(id) => onRemovePenalty(side,id)} onRemoveMai={() => onRemoveMai(side)} disabled={disabled} />)}</div>; }
function CompetitorControlCard({ side, competitor, score, penalties, maiWarnings, maiHistory, hasMai, onAddPenalty, onRemovePenalty, onRemoveMai, disabled }) { const visible = groupedPenalties(penalties); return <article className={`control-card ${side}`}><div className="control-fighter"><h2>{side.toUpperCase()} <span>{side === "aka" ? "Rouge" : "Blanc"}</span></h2><p><strong>{competitor?.nom || "-"} {competitor?.prenom || ""}</strong><span>{competitor?.club || "Club non renseigné"}</span></p><span className="fighter-present-callout">SE PRÉSENTE</span></div><div className="control-score-values"><p><span>Points +</span><strong>{score[`${side}Positive`]}</strong></p><p><span>Points -</span><strong>{score[`${side}Negative`]}</strong></p><p><span>Total</span><strong>{score[`${side}Total`]}</strong></p></div><div className="penalty-actions"><span className="penalty-title">Pénalités</span>{MANUAL_PENALTIES.map((p) => <button key={p.id} className={`penalty-button ${p.id}`} type="button" disabled={disabled} onClick={() => onAddPenalty(p)}>{p.label}</button>)}</div><div className="penalty-list">{hasMai && <MaiTimeline events={maiHistory} side={side} activeCount={maiWarnings.length} disabled={disabled} onRemoveMai={onRemoveMai} />}{visible.map((p) => <button key={p.id} type="button" disabled={disabled} onClick={() => onRemovePenalty(p.id)}>{p.label} ×{p.count} [-]</button>)}</div></article>; }


function MaiTimeline({ events, side, activeCount, disabled, onRemoveMai }) {
  const entries = [];
  const pending = [];
  for (const event of events) {
    if (!event.label?.endsWith(side.toUpperCase())) continue;
    if (event.type === "mai") {
      const entry = { type: "mai", label: event.detail, status: "active", number: pending.length + 1 };
      entries.push(entry);
      pending.push(entry);
    } else if (event.type === "mai_removed") {
      const removed = pending.pop();
      if (removed) removed.status = "removed";
    } else if (event.type === "mai_conversion") {
      const count = event.consumedCount || (event.detail?.split(" → ")[0]?.split(" + ").length || pending.length);
      for (const entry of pending.splice(-count)) entry.status = "converted";
      entries.push({ type: "conversion", label: "Fujubun −1" });
    }
  }
  if (!entries.length) return null;
  return <div className="mai-timeline" aria-label={`Historique Maai ${side.toUpperCase()}`}>
    <strong>Historique Maai</strong>
    <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", marginTop: "6px" }}>
      {entries.map((entry, index) => <span key={index} style={{
        display: "inline-block", padding: "5px 8px", borderRadius: "6px",
        background: entry.type === "conversion" ? "#ffedd5" : entry.status === "active" ? "#dbeafe" : "#e5e7eb",
        color: entry.type === "conversion" ? "#9a3412" : entry.status === "active" ? "#1e40af" : "#6b7280",
        textDecoration: entry.status === "converted" || entry.status === "removed" ? "line-through" : "none"
      }}>{entry.type === "conversion" ? entry.label : `${entry.number} Maai · ${entry.label}`}</span>)}
    </div>
    {activeCount > 0 && <button type="button" disabled={disabled} onClick={onRemoveMai} style={{ marginTop: "6px" }}>Retirer le dernier Maai actif (−)</button>}
  </div>;
}

export function DirectFlagAssaults({ rows, onFlag, disabled=false, hasMai=false, maiWarnings={aka:[],shiro:[]}, onAddMai }) { return <div className="assaults-section direct-flags-section"><h3>Saisie directe des drapeaux</h3>{rows.map((row,rowIndex) => { const akaMai=(maiWarnings.aka||[]).filter((i)=>i.assaultIndex===rowIndex).length; const shiroMai=(maiWarnings.shiro||[]).filter((i)=>i.assaultIndex===rowIndex).length; return <article className="assault-card direct-flag-card" key={row.label}><div className="assault-card-header"><span className="assault-label">{row.label}</span></div>{hasMai && <div className="assault-mai-actions"><button className="penalty-button mai" type="button" disabled={disabled} onClick={()=>onAddMai?.("aka",rowIndex)}>AKA MAAI{akaMai?` ×${akaMai}`:""}</button><button className="penalty-button mai shiro" type="button" disabled={disabled} onClick={()=>onAddMai?.("shiro",rowIndex)}>SHIRO MAAI{shiroMai?` ×${shiroMai}`:""}</button></div>}<div className="direct-flag-grid">{["aka","shiro"].map((side)=>{const value=Number(row[side==="aka"?"akaFlags":"shiroFlags"]||0);return <section className={`direct-flag-side ${side}`} key={side}><h4>{side.toUpperCase()}</h4><div className="direct-flag-buttons">{[1,2,3].map((count)=><button key={count} type="button" disabled={disabled} aria-pressed={value===count} className={value===count?"selected":""} onClick={()=>onFlag(rowIndex,side,count)}><strong>{count}</strong><span>{count===1?"drapeau":"drapeaux"}</span></button>)}</div></section>})}</div><button type="button" disabled={disabled} aria-pressed={row.torimasen === true} onClick={() => onFlag(rowIndex, "torimasen", 0)} style={{width:"100%", minHeight:48, marginTop:12, borderRadius:10, fontWeight:800, border:"2px solid #64748b", background:row.torimasen ? "#166534" : "#f1f5f9", color:row.torimasen ? "#fff" : "#172554"}}>{row.torimasen ? "✓ " : ""}AKA-SHIRO TORIMASEN · 0 / 0</button></article>})}</div>; }

function DecisionButtons({ value, options=DECISIONS, onChange, disabled=false }) { return <div className="decision-buttons">{options.map((option)=>{const selected=value===option;return <button key={option} type="button" disabled={disabled} aria-pressed={selected} className={`vote-button ${selected?`selected ${option.toLowerCase()}`:""}`} onClick={()=>onChange(selected?"":option)}>{option}</button>})}</div>; }
function AssaultCards({ title, rows, onVote, disabled=false }) { return <div className="assaults-section"><h3>{title}</h3>{rows.map((row,rowIndex)=><article className="assault-card" key={row.label}><div className="assault-card-header"><span className="assault-label">{row.label}</span><strong className={`result-pill ${voteResult(row.votes).toLowerCase()}`}>{voteResult(row.votes)||"En attente"}</strong></div><div className="judge-vote-grid">{FUKUSHIN.map((judge,judgeIndex)=><div className="judge-vote-card" key={`${row.label}-${judge}`}><strong>{judge}</strong><DecisionButtons value={row.votes[judgeIndex]} disabled={disabled} onChange={(value)=>onVote(rowIndex,judgeIndex,value)} /></div>)}</div></article>)}</div>; }

export function PoolTieBreakManager({ competitorIds, getCompetitor, onComplete }) {
  const pairs=useMemo(()=>competitorIds.flatMap((akaId,index)=>competitorIds.slice(index+1).map((shiroId)=>({akaId,shiroId}))),[competitorIds]);
  const [pairIndex,setPairIndex]=useState(0);
  const [rows,setRows]=useState(()=>normalizeDirectFlagRows([],TIE_BREAK_ASSAULTS));
  const [penalties,setPenalties]=useState({aka:[],shiro:[]});
  const [maiWarnings,setMaiWarnings]=useState({aka:[],shiro:[]});
  const [maiHistory,setMaiHistory]=useState([]);
  const [decisions,setDecisions]=useState([]);
  const [flags,setFlags]=useState(["","",""]);
  const pair=pairs[pairIndex];
  const positive=scoreDirectFlagRows(rows);
  const score={...positive,akaNegative:penaltyTotal(penalties.aka),shiroNegative:penaltyTotal(penalties.shiro)};
  score.akaTotal=score.akaPositive-score.akaNegative;
  score.shiroTotal=score.shiroPositive-score.shiroNegative;
  const dqA=isDisqualified(penalties.aka),dqB=isDisqualified(penalties.shiro);
  const complete=rows.every(row=>Boolean(directFlagRowResult(row)));
  const winner=determineIndividualMatchWinner({akaTotal:score.akaTotal,shiroTotal:score.shiroTotal,akaDisqualified:dqA,shiroDisqualified:dqB});
  function addPenalty(side,p){setPenalties(old=>({...old,[side]:[...old[side],{...p,at:new Date().toISOString()}]}))}
  function removePenalty(side,id){setPenalties(old=>({...old,[side]:removePenaltyFromChain(old[side],id)}))}
  function addMai(side,index){
    const at=new Date().toISOString(),warning={assaultIndex:index,assaultLabel:rows[index].label,at};
    const {activeWarnings,conversion}=applyMaiWarning(maiWarnings[side],warning);
    setMaiWarnings(old=>({...old,[side]:activeWarnings}));
    if(conversion)setPenalties(old=>({...old,[side]:[...old[side],{...PENALTY_BY_ID.fujubun,at,automatic:true,source:"mai",maiConversion:conversion}]}));
    setMaiHistory(old=>[...old,{type:"mai",label:"Maai "+side.toUpperCase(),detail:warning.assaultLabel,at},...(conversion?[{type:"mai_conversion",label:"Conversion Maai "+side.toUpperCase(),detail:conversion.consumed.map(w=>w.assaultLabel).join(" + ")+" → Fujubun",consumedCount:conversion.consumed.length,at}]:[])]);
  }
  function removeMai(side){
    const removed=maiWarnings[side].at(-1);if(!removed)return;
    setMaiWarnings(old=>({...old,[side]:old[side].slice(0,-1)}));
    setMaiHistory(old=>[...old,{type:"mai_removed",label:"Maai retiré "+side.toUpperCase(),detail:removed.assaultLabel,at:new Date().toISOString()}]);
  }
  function finishPair(side){
    const next=[...decisions,{...pair,winnerId:side==="aka"?pair.akaId:pair.shiroId}];
    if(pairIndex+1<pairs.length){setDecisions(next);setPairIndex(pairIndex+1);setRows(normalizeDirectFlagRows([],TIE_BREAK_ASSAULTS));setPenalties({aka:[],shiro:[]});setMaiWarnings({aka:[],shiro:[]});setMaiHistory([]);setFlags(["","",""]);return;}
    const wins=new Map(competitorIds.map(id=>[id,0]));next.forEach(({winnerId})=>wins.set(winnerId,wins.get(winnerId)+1));
    const direct=new Map(next.map(({akaId,shiroId,winnerId})=>[[akaId,shiroId].sort().join("|"),winnerId]));
    onComplete([...competitorIds].sort((a,b)=>wins.get(b)-wins.get(a)||(direct.get([a,b].sort().join("|"))===a?-1:1)));
  }
  if(!pair)return null;
  const aka=getCompetitor(pair.akaId),shiro=getCompetitor(pair.shiroId),flagResult=voteResult(flags,false);
  return <section className="match-manager randori-sheet pool-tie-break">
    <div className="manager-header"><div><p className="surtitle">DÉPARTAGE DE LA POULE</p><h2>{competitorIds.map(id=>{const c=getCompetitor(id);return [c?.nom,c?.prenom].filter(Boolean).join(" ")}).join(" · ")}</h2><p>Comparaison {pairIndex+1} / {pairs.length}</p></div></div>
    <ControlPanel match={{aka,shiro}} score={score} penalties={penalties} maiWarnings={maiWarnings} maiHistory={maiHistory} hasMai onAddPenalty={addPenalty} onRemovePenalty={removePenalty} onRemoveMai={removeMai} disabled={false}/>
    <DirectFlagAssaults rows={rows} hasMai maiWarnings={maiWarnings} onAddMai={addMai} onFlag={(index,side,value)=>setRows(old=>setDirectFlagCount(old,index,side,value))} disabled={dqA||dqB}/>
    <div className="match-result"><h3>{dqA||dqB?"Disqualification": "Résultat du départage"}</h3>
      {dqA&&dqB?<p role="alert">Double disqualification : corriger les sanctions avant validation.</p>:winner&&(complete||dqA||dqB)?<button className="primary" onClick={()=>finishPair(winner)}>Valider la victoire {winner.toUpperCase()}</button>:complete?<div className="final-flags"><h3>Égalité après les trois attaques · décision aux drapeaux</h3><div className="final-flag-cards">{flags.map((vote,index)=><article className="final-flag-card" key={FUKUSHIN[index]}><strong>{FUKUSHIN[index]}</strong><DecisionButtons value={vote} options={FINAL_DECISIONS} onChange={value=>setFlags(old=>old.map((v,i)=>i===index?value:v))}/></article>)}</div><button className="primary" disabled={!flagResult||!flags.every(Boolean)} onClick={()=>finishPair(flagResult.toLowerCase())}>Valider la décision aux drapeaux</button></div>:<p>Renseigner les trois attaques pour valider.</p>}
    </div>
  </section>;
}
export default MatchManager;
