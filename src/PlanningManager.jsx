import { useMemo, useState, useRef, useLayoutEffect } from "react";
import { setPoolTatami, renameCompetitionCategory } from "./competitionLogic";
import { balancedTatamiAssignments, buildPlanning, isKata, minutesToTime, PLANNING_TATAMIS } from "./planningLogic";
import { downloadPdfWithDejaVu, createPlanningPdfFile } from "./pdfExport";
import { sortArbitrationMatches } from "./arbitrationSorting";

function PlanningManager({ competition, onUpdateCompetition }) {
  const [pdfBusy, setPdfBusy] = useState(false);
  const [preparedPdf, setPreparedPdf] = useState(null);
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
  const change = (entry, patch) => { const planningAdjustments = { ...(competition.planningAdjustments || {}), [entry.categoryId]: { ...(competition.planningAdjustments?.[entry.categoryId] || {}), ...patch } }; if (patch.order != null) { const peers = planning.entries.filter(e => e.tatami === entry.tatami && (planning.youthFirst ? (e.start < planning.combatStart) === (entry.start < planning.combatStart) : isKata(e.discipline) === isKata(entry.discipline)) && !e.pools?.some(p=>p.isManualFinal)).sort((a,b)=>a.order-b.order); const index=peers.findIndex(e=>e.categoryId===entry.categoryId); if(index<0)return; const target=Math.max(0,Math.min(peers.length-1,Math.trunc(patch.order)-1)); if(!Number.isFinite(target)||target===index)return; peers.splice(index,1);peers.splice(target,0,entry); peers.forEach((e,i)=>{ const previous={...(planningAdjustments[e.categoryId]||{})}; if(i>=Math.min(index,target)&&i<=Math.max(index,target))delete previous.start; planningAdjustments[e.categoryId]={...previous,order:i+1}; }); } const pools = patch.tatami ? (competition.pools || []).map((pool) => String(pool.categoryId || pool.id) === entry.categoryId ? setPoolTatami(pool, Number(patch.tatami)) : pool) : competition.pools; onUpdateCompetition({ ...competition, pools, planningAdjustments }); };
  const recalculate = (reset = false) => {
    if (planning.youthFirst) {
      const planningAdjustments = Object.fromEntries(planning.entries.map(e => [e.categoryId, {...competition.planningAdjustments?.[e.categoryId], tatami: e.tatami, order: e.order, start: e.start}]));
      onUpdateCompetition({...competition, planningAdjustments});
      setPlanningNotice("Planning enfants recalculé sans modifier les tatamis.");
      return;
    }
    if (reset && !window.confirm("Réinitialiser les horaires et les affectations des tatamis ? Les résultats seront conservés.")) return;
    const assignments = balancedTatamiAssignments(planning.entries.map(entry => ({...entry, id: entry.categoryId})), PLANNING_TATAMIS.length);
    const pools = (competition.pools || []).map((pool) => setPoolTatami(pool, assignments.get(String(pool.categoryId || pool.id)) || pool.tatami || 1));
    const planningAdjustments = Object.fromEntries(planning.entries.filter(entry => entry.teamNames).map(entry => [entry.categoryId, {tatami: assignments.get(entry.categoryId) || entry.tatami}]));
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
        planning.entries.filter(e=>e.teamNames && e.tatami===tatami).forEach(e=>lines.push(`${minutesToTime(e.start)} · ${e.name} · ${e.duration} min`));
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
  const downloadFile = (file) => {
    const url = URL.createObjectURL(file);
    const a = document.createElement("a"); a.href=url; a.download=file.name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),60000);
  };
  const preparePlanning = async (share) => {
    setPdfBusy(true); setPreparedPdf(null);
    try {
      const name = id => { const c=competitors.get(String(id)); return c ? [c.club,c.nom,c.prenom].filter(Boolean).join(" · ") : "À déterminer"; };
      const phase = (title, entries, footer) => ({
        title, footer, columns: PLANNING_TATAMIS.map(tatami=>({
          title: "TATAMI "+tatami,
          cards: entries.filter(e=>e.tatami===tatami).map(e=>({
            heading: minutesToTime(e.start)+" – "+minutesToTime(e.end)+" · "+e.name,
            lines: [e.disciplineLabel+" · "+e.duration+" min", ...(e.competitors||[]).map(name), ...(e.finals||[]).map((f,i)=>minutesToTime(Math.round(e.end-e.finals.length*(e.finalMinutes || 6)+i*(e.finalMinutes || 6)))+" · "+f.label+" · "+(f.match?[f.match.akaId,f.match.shiroId].map(name).join(" contre "):String(f.participants||"À déterminer")))]
          }))
        }))
      });
      const file=await createPlanningPdfFile({
        title: "PLANNING · "+(competition.nom||"Compétition"),
        subtitle: [competition.lieu,competition.date].filter(Boolean).join(" · "),
        filename: "Planning_"+String(competition.nom||"Competition").replace(/[^a-zA-Z0-9_-]+/g,"_")+".pdf",
        phases: [phase(planning.youthFirst ? "MATIN · ÉPREUVES ENFANTS" : "PHASE 1 · KATA",planning.morningEntries,minutesToTime(planning.kataEnd)+" · PAUSE MÉRIDIENNE (1 h 30) · Reprise à "+minutesToTime(planning.combatStart)),phase(planning.youthFirst ? "APRÈS-MIDI · ÉPREUVES RESTANTES" : "PHASE 2 · RANDORI / JU-RANDORI",planning.afternoonEntries,minutesToTime(planning.ceremonyStart)+" · REMISE DES MÉDAILLES / CÉRÉMONIE")]
      });
      if(share) { setPreparedPdf({file,competition}); setPlanningNotice("PDF prêt : touche Partager le PDF maintenant."); }
      else downloadFile(file);
    } catch(error){ console.error(error); setPlanningNotice("Impossible de générer le PDF. Utilise Imprimer le planning en attendant."); }
    finally {setPdfBusy(false);}
  };
  const sharePrepared = async () => {
    if(!preparedPdf || preparedPdf.competition!==competition) return;
    const file=preparedPdf.file;
    try {
      if(navigator.canShare?.({files:[file]})) await navigator.share({files:[file],title:"Planning de compétition"});
      else {downloadFile(file);setPlanningNotice("PDF téléchargé : partage-le depuis Fichiers.");}
    } catch(error){if(error.name!=="AbortError")setPlanningNotice("Partage impossible : utilise Télécharger le planning PDF.");}
  };
  if (!planning.entries.length) return <div className="empty-state"><h3>Planning indisponible</h3><p>Générez et validez d’abord les poules : le planning apparaîtra automatiquement, sans ressaisie.</p></div>;
  const kataEntries = planning.morningEntries;
  const combatEntries = planning.afternoonEntries;
  return <section className="planning-manager"><div className="manager-header planning-heading"><div><p className="surtitle">PROGRAMME AUTOMATIQUE</p><h2>Planning</h2><p>{planning.youthFirst ? "Priorité aux enfants de 6 à 12 ans : Kata, Randori et épreuves par équipe avant la pause de 1 h 30, puis les épreuves restantes." : "Les Kata sont terminés en premier sur l’ensemble des tatamis. Une pause méridienne de 1 h 30 commence après la fin du dernier Kata sur les trois tatamis. Les Randori / Ju-Randori reprennent après cette pause."}</p></div><div className="planning-actions"><button type="button" onClick={() => setManualOpen((open) => !open)}>+ Finale manuelle</button><button className="primary" onClick={() => recalculate(false)}>Recalculer automatiquement le planning</button><button onClick={() => recalculate(true)}>Réinitialiser le planning</button><button disabled={pdfBusy} onClick={()=>preparePlanning(false)}>Télécharger le planning PDF</button><button disabled={pdfBusy} onClick={()=>preparePlanning(true)}>Partager le planning</button>{preparedPdf?.competition===competition && <button className="primary" onClick={sharePrepared}>Partager le PDF maintenant</button>}<button onClick={exportPlanningPdf}>Exporter / imprimer le déroulement détaillé</button><button onClick={() => window.print()}>Imprimer le planning</button></div></div>
    {manualOpen && <section className="card" style={{ padding: 16, marginBottom: 16 }}>
      <h3>Ajouter une finale manuelle</h3>
      <label>Catégorie <input type="text" value={manualCategoryName} placeholder="Ex. Open seniors" onChange={(e) => setManualCategoryName(e.target.value)} /></label>
      <label>AKA <select value={manualAka} onChange={(e) => setManualAka(e.target.value)}><option value="">Choisir</option>{manualCompetitors.map((c) => <option key={c.id} value={String(c.id)}>{c.prenom} {c.nom}</option>)}</select></label>
      <label>SHIRO <select value={manualShiro} onChange={(e) => setManualShiro(e.target.value)}><option value="">Choisir</option>{manualCompetitors.map((c) => <option key={c.id} value={String(c.id)}>{c.prenom} {c.nom}</option>)}</select></label>
      <label>Tatami <select value={manualTatami} onChange={(e) => setManualTatami(Number(e.target.value))}>{PLANNING_TATAMIS.map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
      <button className="primary" type="button" onClick={addManualFinal}>Ajouter au planning</button>
    </section>}
    {planningNotice && <p role="status" className="beta-note">{planningNotice}</p>}
    <Session title={planning.youthFirst ? "MATIN · ÉPREUVES ENFANTS" : "PHASE 1 · KATA"} entries={kataEntries} competitors={competitors} onChange={change} categoryIds={(competition.categories || []).map(c => String(c.id))} onRename={(entry) => { const name = window.prompt("Nouveau nom de la catégorie :", entry.name); if (name?.trim()) onUpdateCompetition(renameCompetitionCategory(competition, entry.categoryId, name)); }} />
    <div className="planning-break"><strong>{planning.youthFirst ? "FIN DES ÉPREUVES ENFANTS · MÉDAILLES" : "FIN DES KATA"}</strong><span>{minutesToTime(planning.kataEnd)} · PAUSE MÉRIDIENNE (1 h 30) · Reprise à {minutesToTime(planning.combatStart)}</span></div>
    <Session title={planning.youthFirst ? "APRÈS-MIDI · ÉPREUVES RESTANTES" : "PHASE 2 · RANDORI / JU-RANDORI"} entries={combatEntries} competitors={competitors} onChange={change} categoryIds={(competition.categories || []).map(c => String(c.id))} onRename={(entry) => { const name = window.prompt("Nouveau nom de la catégorie :", entry.name); if (name?.trim()) onUpdateCompetition(renameCompetitionCategory(competition, entry.categoryId, name)); }} />
    <div className="planning-ceremony">{minutesToTime(planning.ceremonyStart)} · REMISE DES MÉDAILLES / CÉRÉMONIE</div></section>;
}
function Session({ title, entries, competitors, onChange, onRename, categoryIds }) { return <><div className="planning-session-label">{title}</div><div className="planning-grid">{PLANNING_TATAMIS.map((tatami) => <div className="tatami-column" key={tatami}><h3>TATAMI {tatami}</h3>{entries.filter((e) => e.tatami === tatami).map((entry) => <article className="planning-card" key={entry.categoryId}><div className="planning-card-top"><strong>{minutesToTime(entry.start)} – {minutesToTime(entry.end)}</strong><span>{entry.duration} min</span></div><h4>{entry.name}</h4>{categoryIds.includes(String(entry.categoryId)) && entry.pools?.length > 0 && !entry.pools.some(p => p.isManualFinal) && <button className="manage-button" onClick={() => onRename(entry)}>Renommer</button>}<p>{entry.disciplineLabel}</p><div className="planning-controls"><label>Tatami<select value={entry.tatami} onChange={(e) => onChange(entry, { tatami: +e.target.value })}>{PLANNING_TATAMIS.map((n) => <option key={n}>{n}</option>)}</select></label><div>Début<PlanningTimeInput key={entry.categoryId} start={entry.start} onCommit={(start) => onChange(entry, { start })} /></div><label>Ordre<select disabled={entry.pools?.some(p=>p.isManualFinal)} value={entry.order} onChange={(e) => onChange(entry, { order: +e.target.value })}>{entries.filter(e=>e.tatami===tatami && !e.pools?.some(p=>p.isManualFinal)).map((_,i)=><option key={i+1} value={i+1}>{i+1}</option>)}{entry.pools?.some(p=>p.isManualFinal)&&<option value={entry.order}>{entry.order}</option>}</select></label></div><table><thead><tr><th>Club</th><th>Nom</th><th>Prénom</th></tr></thead><tbody>{entry.competitors.map((id) => { const c = competitors.get(String(id)); return <tr key={id}><td>{c?.club || "—"}</td><td>{c?.nom || "Inconnu"}</td><td>{c?.prenom || "—"}</td></tr>; })}</tbody></table>{entry.finals?.length > 0 && <section className="planning-finals" aria-label="Tableau final"><h4>TABLEAU FINAL · Après les deux poules</h4><table><thead><tr><th>Horaire</th><th>Rencontre</th><th>Participants</th></tr></thead><tbody>{entry.finals.map((finalMatch, index) => <tr key={finalMatch.label}><td>{minutesToTime(Math.round(entry.end - entry.finals.length * (entry.finalMinutes || 6) + index * (entry.finalMinutes || 6)))}</td><td><strong>{finalMatch.label}</strong></td><td>{finalMatch.match ? [finalMatch.match.akaId, finalMatch.match.shiroId].map((id) => { const c = competitors.get(String(id)); return c ? `${c.prenom || ""} ${c.nom || ""}`.trim() : "À déterminer"; }).join(" contre ") : finalMatch.participants}</td></tr>)}</tbody></table></section>}</article>)}</div>)}</div></>; }
// One explicit editor with two simultaneous scroll wheels and a single commit.
function PlanningTimeInput({ start, onCommit }) {
  const formatted = minutesToTime(start);
  const [draft, setDraft] = useState(null);
  const hours = useRef(null);
  const minutes = useRef(null);
  const rowHeight = 40;
  useLayoutEffect(() => {
    if (draft === null || !hours.current || !minutes.current) return;
    hours.current.scrollTop = draft.h * rowHeight;
    minutes.current.scrollTop = draft.m * rowHeight;
  }, [draft !== null]);
  const close = () => setDraft(null);
  const read = (ref, max) => Math.max(0, Math.min(max, Math.round(ref.current.scrollTop / rowHeight)));
  const commit = () => {
    const next = read(hours, 23) * 60 + read(minutes, 59);
    close();
    if (next !== start) onCommit(next);
  };
  const wheel = (ref, key, count) => <div ref={ref} tabIndex={0} role="spinbutton" aria-label={key === "h" ? "Heures" : "Minutes"} aria-valuemin={0} aria-valuemax={count-1} aria-valuenow={draft[key]} onScroll={() => { const value = read(ref, count-1); setDraft(d => d && d[key] !== value ? {...d, [key]:value} : d); }} onKeyDown={e => { if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); ref.current.scrollTop = Math.max(0, Math.min(count-1, read(ref,count-1)+(e.key === "ArrowDown" ? 1 : -1))) * rowHeight; } }} style={{height:200,width:88,overflowY:"auto",scrollSnapType:"y mandatory",overscrollBehavior:"contain",touchAction:"pan-y",WebkitOverflowScrolling:"touch",padding:"80px 0",boxSizing:"border-box",fontVariantNumeric:"tabular-nums"}}>
    {Array.from({length:count},(_,i)=><div key={i} onClick={()=>{ref.current.scrollTop=i*rowHeight;}} style={{height:rowHeight,display:"flex",alignItems:"center",justifyContent:"center",scrollSnapAlign:"center",fontSize:24,fontWeight:draft[key]===i?700:400,opacity:draft[key]===i?1:0.55,cursor:"pointer"}}>{String(i).padStart(2,"0")}</div>)}
  </div>;
  return <><button type="button" aria-label={`Modifier l’heure de début : ${formatted}`} onClick={() => setDraft({h:Math.floor(start/60)%24,m:start%60})}>{formatted}</button>{draft !== null && <div role="dialog" aria-modal="true" aria-label="Modifier l’horaire" onKeyDown={e=>{if(e.key==="Escape")close();}} onClick={close} style={{position:"fixed",inset:0,zIndex:10000,background:"rgba(0,0,0,.45)",display:"flex",alignItems:"center",justifyContent:"center"}}><div onClick={e=>e.stopPropagation()} style={{background:"Canvas",color:"CanvasText",borderRadius:16,padding:20,boxShadow:"0 8px 32px rgba(0,0,0,.25)",textAlign:"center",width:280,maxWidth:"90vw"}}><strong>Choisir l’heure</strong><div style={{display:"flex",justifyContent:"center",alignItems:"center",position:"relative",margin:"12px 0"}}><div aria-hidden="true" style={{position:"absolute",top:80,height:40,left:12,right:12,background:"currentColor",opacity:.08,borderRadius:8,pointerEvents:"none"}}/>{wheel(hours,"h",24)}<span style={{fontSize:26,fontWeight:700}}>:</span>{wheel(minutes,"m",60)}</div><div style={{display:"flex",justifyContent:"space-between",gap:12}}><button type="button" onClick={close}>Annuler</button><button type="button" className="primary" onClick={commit}>OK</button></div></div></div>}</>;
}
export default PlanningManager;
