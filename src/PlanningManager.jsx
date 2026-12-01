import { useMemo, useState } from "react";
import { setPoolTatami } from "./competitionLogic";
import { balancedTatamiAssignments, buildPlanning, isKata, minutesToTime, PLANNING_TATAMIS } from "./planningLogic";
import { downloadPdfWithDejaVu } from "./pdfExport";
import { sortArbitrationMatches } from "./arbitrationSorting";

function PlanningManager({ competition, onUpdateCompetition }) {
  const [planningNotice, setPlanningNotice] = useState("");
  const [manualOpen, setManualOpen] = useState(false);
  const [manualCategory, setManualCategory] = useState("");
  const [manualCategoryName, setManualCategoryName] = useState("");
  const [manualAka, setManualAka] = useState("");
  const [manualShiro, setManualShiro] = useState("");
  const [manualTatami, setManualTatami] = useState(1);
  const planning = useMemo(() => buildPlanning(competition), [competition]);
  const competitors = new Map((competition.competitors || []).map((item) => [String(item.id), item]));
  const passageRows = useMemo(() => {
    const rows = [];
    const planningByCategory = new Map(planning.entries.map((entry) => [String(entry.categoryId), entry]));
    (competition.pools || []).forEach((pool, poolIndex) => {
      const entry = planningByCategory.get(String(pool.categoryId || pool.id));
      if (!entry) return;
      (pool.matches || []).forEach((match) => rows.push({
        entry,
        pool,
        match,
        planningStart: entry.start,
        planningOrder: entry.order,
        poolOrder: poolIndex,
      }));
    });
    return rows.sort(sortArbitrationMatches);
  }, [planning, competition.pools]);
  const change = (entry, patch) => { const planningAdjustments = { ...(competition.planningAdjustments || {}), [entry.categoryId]: { ...(competition.planningAdjustments?.[entry.categoryId] || {}), ...patch } }; if (patch.order != null) { const peers = planning.entries.filter(e => e.tatami === entry.tatami && isKata(e.discipline) === isKata(entry.discipline) && !e.pools?.some(p=>p.isManualFinal)).sort((a,b)=>a.order-b.order); const index=peers.findIndex(e=>e.categoryId===entry.categoryId); if(index<0)return; const target=Math.max(0,Math.min(peers.length-1,Math.trunc(patch.order)-1)); if(!Number.isFinite(target)||target===index)return; peers.splice(index,1);peers.splice(target,0,entry); peers.forEach((e,i)=>{ const previous={...(planningAdjustments[e.categoryId]||{})}; if(i>=Math.min(index,target)&&i<=Math.max(index,target))delete previous.start; planningAdjustments[e.categoryId]={...previous,order:i+1}; }); } const pools = patch.tatami ? (competition.pools || []).map((pool) => String(pool.categoryId || pool.id) === entry.categoryId ? setPoolTatami(pool, Number(patch.tatami)) : pool) : competition.pools; onUpdateCompetition({ ...competition, pools, planningAdjustments }); };
  const recalculate = (reset = false) => {
    if (reset && !window.confirm("Réinitialiser les horaires et les affectations des tatamis ? Les résultats seront conservés.")) return;
    const assignments = balancedTatamiAssignments(competition.categories || [], PLANNING_TATAMIS.length);
    const pools = (competition.pools || []).map((pool) => setPoolTatami(pool, assignments.get(String(pool.categoryId || pool.id)) || pool.tatami || 1));
    const planningAdjustments = {};
    onUpdateCompetition({ ...competition, pools, planningAdjustments });
    setPlanningNotice(reset ? "Planning réinitialisé : horaires et tatamis rééquilibrés. Résultats conservés." : "Planning recalculé : horaires et tatamis rééquilibrés. Résultats conservés.");
  };
  const manualCategories = (competition.categories || []).filter((category) => !isKata(category.discipline));
  const selectedCategory = manualCategories.find((category) => String(category.id) === manualCategory);
  const manualCompetitors = competition.competitors || [];
  const addManualFinal = () => {
    if (!manualCategoryName.trim() || !manualAka || !manualShiro || manualAka === manualShiro) {
      setPlanningNotice("Saisis le nom de la catégorie et choisis deux compétiteurs différents.");
      return;
    }
    const id = "manual-final-" + Date.now();
    const discipline = selectedCategory?.discipline || "ju_randori";
    const match = { id: id + "-match", categoryId: id, discipline, finalType: "gold", manualFinal: true, akaId: manualAka, shiroId: manualShiro, tatami: manualTatami, ordre: 1, horaire: "", statut: "À jouer", akaScore: null, shiroScore: null, winnerId: null };
    const pool = { id, categoryId: id, discipline, nom: "Finale manuelle · " + manualCategoryName.trim(), isManualFinal: true, competitorIds: [manualAka, manualShiro], tatami: manualTatami, matches: [match], statut: "En cours", podium: null };
    onUpdateCompetition({ ...competition, pools: [...(competition.pools || []), pool] });
    setManualOpen(false);
    setManualCategoryName("");
    setPlanningNotice("Finale manuelle ajoutée sans modifier les résultats existants.");
  };
  const exportPlanningPdf = async () => {
    const safeName = String(competition.nom || "Competition")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "");

    const lines = [
      `DÉROULEMENT DÉTAILLÉ · ${competition.nom || "Compétition"}`,
      `${competition.lieu || "Lieu à définir"} · ${competition.date || "Date à définir"}`,
      "",
    ];

    const appendDetailedRunningOrder = () => {
      lines.push("FEUILLES DE DÉROULEMENT · PASSAGES ET CONFRONTATIONS", "");
      PLANNING_TATAMIS.forEach((tatami) => {
        lines.push(`================ TATAMI ${tatami} ================`, "");
        const rows = passageRows.filter(({ entry }) => entry.tatami === tatami);
        let previousPoolId = null;
        rows.forEach(({ entry, pool, match }) => {
          if (String(pool.id) !== previousPoolId) {
            lines.push(`${minutesToTime(entry.start)} · ${entry.name} · ${entry.disciplineLabel}`);
            lines.push(`${pool.nom || "Poule"}`);
            previousPoolId = String(pool.id);
          }
          const aka = competitors.get(String(match.competitorId || match.akaId));
          const shiro = competitors.get(String(match.shiroId));
          if (isKata(entry.discipline)) {
            lines.push(`#${match.ordre || "-"} · ${aka?.nom || "Inconnu"} ${aka?.prenom || ""}`);
          } else {
            lines.push(`#${match.ordre || "-"} · AKA: ${aka?.nom || "Inconnu"} ${aka?.prenom || ""}  vs  SHIRO: ${shiro?.nom || "Inconnu"} ${shiro?.prenom || ""}`);
          }
          const nextRow = rows[rows.indexOf(rows.find((row) => row.match.id === match.id)) + 1];
          if (!nextRow || String(nextRow.pool.id) !== String(pool.id)) lines.push("");
        });
        planning.entries.filter(e=>e.teamBoutId && e.tatami===tatami).forEach(e=>lines.push(`${minutesToTime(e.start)} · ${e.name} · ${e.duration} min`));
        lines.push("");
      });
    };

    appendDetailedRunningOrder();

    await downloadPdfWithDejaVu({
      lines,
      filename: `Deroulement_${safeName || "Competition"}.pdf`,
      landscape: true,
    });
  };
  if (!planning.entries.length) return <div className="empty-state"><h3>Planning indisponible</h3><p>Générez et validez d’abord les poules : le planning apparaîtra automatiquement, sans ressaisie.</p></div>;
  const kataEntries = planning.entries.filter((entry) => isKata(entry.discipline));
  const combatEntries = planning.entries.filter((entry) => !isKata(entry.discipline));
  return <section className="planning-manager"><div className="manager-header planning-heading"><div><p className="surtitle">PROGRAMME AUTOMATIQUE</p><h2>Planning</h2><p>Les Kata sont terminés en premier sur l’ensemble des tatamis. Une pause méridienne de 1 h 30 commence après la fin du dernier Kata sur les trois tatamis. Les Randori / Ju-Randori reprennent après cette pause.</p></div><div className="planning-actions"><button type="button" onClick={() => setManualOpen((open) => !open)}>+ Finale manuelle</button><button className="primary" onClick={() => recalculate(false)}>Recalculer automatiquement le planning</button><button onClick={() => recalculate(true)}>Réinitialiser le planning</button><button onClick={exportPlanningPdf}>Exporter / imprimer le déroulement détaillé</button><button onClick={() => window.print()}>Imprimer le planning</button></div></div>
    {manualOpen && <section className="card" style={{ padding: 16, marginBottom: 16 }}>
      <h3>Ajouter une finale manuelle</h3>
      <label>Catégorie <input type="text" value={manualCategoryName} placeholder="Ex. Open seniors" onChange={(e) => setManualCategoryName(e.target.value)} /></label>
      <label>AKA <select value={manualAka} onChange={(e) => setManualAka(e.target.value)}><option value="">Choisir</option>{manualCompetitors.map((c) => <option key={c.id} value={String(c.id)}>{c.prenom} {c.nom}</option>)}</select></label>
      <label>SHIRO <select value={manualShiro} onChange={(e) => setManualShiro(e.target.value)}><option value="">Choisir</option>{manualCompetitors.map((c) => <option key={c.id} value={String(c.id)}>{c.prenom} {c.nom}</option>)}</select></label>
      <label>Tatami <select value={manualTatami} onChange={(e) => setManualTatami(Number(e.target.value))}>{PLANNING_TATAMIS.map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
      <button className="primary" type="button" onClick={addManualFinal}>Ajouter au planning</button>
    </section>}
    {planningNotice && <p role="status" className="beta-note">{planningNotice}</p>}
    <Session title="PHASE 1 · KATA" entries={kataEntries} competitors={competitors} onChange={change} />
    <div className="planning-break"><strong>FIN DES KATA</strong><span>{minutesToTime(planning.kataEnd)} · PAUSE MÉRIDIENNE (1 h 30) · Reprise à {minutesToTime(planning.combatStart)}</span></div>
    <Session title="PHASE 2 · RANDORI / JU-RANDORI" entries={combatEntries} competitors={competitors} onChange={change} />
    <div className="planning-ceremony">{minutesToTime(planning.ceremonyStart)} · REMISE DES MÉDAILLES / CÉRÉMONIE</div></section>;
}
function Session({ title, entries, competitors, onChange }) { return <><div className="planning-session-label">{title}</div><div className="planning-grid">{PLANNING_TATAMIS.map((tatami) => <div className="tatami-column" key={tatami}><h3>TATAMI {tatami}</h3>{entries.filter((e) => e.tatami === tatami).map((entry) => <article className="planning-card" key={entry.categoryId}><div className="planning-card-top"><strong>{minutesToTime(entry.start)} – {minutesToTime(entry.end)}</strong><span>{entry.duration} min</span></div><h4>{entry.name}</h4><p>{entry.disciplineLabel}</p><div className="planning-controls"><label>Tatami<select value={entry.tatami} onChange={(e) => onChange(entry, { tatami: +e.target.value })}>{PLANNING_TATAMIS.map((n) => <option key={n}>{n}</option>)}</select></label><label>Début<PlanningTimeInput key={entry.categoryId} start={entry.start} onCommit={(start) => onChange(entry, { start })} /></label><label>Ordre<select disabled={entry.pools?.some(p=>p.isManualFinal)} value={entry.order} onChange={(e) => onChange(entry, { order: +e.target.value })}>{entries.filter(e=>e.tatami===tatami && !e.pools?.some(p=>p.isManualFinal)).map((_,i)=><option key={i+1} value={i+1}>{i+1}</option>)}{entry.pools?.some(p=>p.isManualFinal)&&<option value={entry.order}>{entry.order}</option>}</select></label></div><table><thead><tr><th>Club</th><th>Nom</th><th>Prénom</th></tr></thead><tbody>{entry.competitors.map((id) => { const c = competitors.get(String(id)); return <tr key={id}><td>{c?.club || "—"}</td><td>{c?.nom || "Inconnu"}</td><td>{c?.prenom || "—"}</td></tr>; })}</tbody></table>{entry.finals?.length > 0 && <section className="planning-finals" aria-label="Tableau final"><h4>TABLEAU FINAL · Après les deux poules</h4><table><thead><tr><th>Horaire</th><th>Rencontre</th><th>Participants</th></tr></thead><tbody>{entry.finals.map((finalMatch, index) => <tr key={finalMatch.label}><td>{minutesToTime(entry.end - entry.finals.length * 6 + index * 6)}</td><td><strong>{finalMatch.label}</strong></td><td>{finalMatch.match ? [finalMatch.match.akaId, finalMatch.match.shiroId].map((id) => { const c = competitors.get(String(id)); return c ? `${c.prenom || ""} ${c.nom || ""}`.trim() : "À déterminer"; }).join(" contre ") : finalMatch.participants}</td></tr>)}</tbody></table></section>}</article>)}</div>)}</div></>; }
// Mount dropdowns only during an explicit edit; commit only on OK.
function PlanningTimeInput({ start, onCommit }) {
  const formatted = `${String(Math.floor(start / 60)).padStart(2, "0")}:${String(start % 60).padStart(2, "0")}`;
  const [draft, setDraft] = useState(null);
  const close = () => setDraft(null);
  const commit = () => {
    if (draft === null) return;
    const next = draft.h * 60 + draft.m;
    close();
    if (next !== start) onCommit(next);
  };
  if (draft === null) return <button type="button" aria-label={`Modifier l’heure de début : ${formatted}`} onClick={() => setDraft({ h: Math.floor(start / 60) % 24, m: start % 60 })}>{formatted}</button>;
  return <span onKeyDown={(e) => { if (e.key === "Escape") close(); }}>
    <select aria-label="Heures" value={draft.h} onChange={(e) => setDraft(d => ({ ...d, h: Number(e.target.value) }))}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, "0")}</option>)}</select>
    <span>:</span>
    <select aria-label="Minutes" value={draft.m} onChange={(e) => setDraft(d => ({ ...d, m: Number(e.target.value) }))}>{Array.from({ length: 60 }, (_, m) => <option key={m} value={m}>{String(m).padStart(2, "0")}</option>)}</select>
    <button type="button" onClick={commit}>OK</button><button type="button" onClick={close}>Annuler</button>
  </span>;
}
export default PlanningManager;
