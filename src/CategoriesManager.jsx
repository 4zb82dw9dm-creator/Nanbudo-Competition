import { useState } from "react";
import { buildAutomaticCategories, disciplineLabel, generateMatches, renameCompetitionCategory } from "./competitionLogic";
import { KATA_GROUP_OPTIONS } from "./constants/katas";
import { competitionRulesEngine } from "./rules/competitionRulesEngine";
import { categorySexes } from "./categoryRules";

function CategoriesManager({ competition, onUpdateCompetition }) {
  const competitors = competition.competitors || [];
  const categories = competition.categories || [];
  const [selectedIds, setSelectedIds] = useState([]);
  const [categoryName, setCategoryName] = useState("");

  function getCompetitor(id) { return competitors.find((competitor) => competitor.id === id); }
  function regenerate() { onUpdateCompetition({ ...competition, categories: buildAutomaticCategories(competitors), pools: [], statut: "Catégories générées" }); }
  function deleteCategory(id) { onUpdateCompetition({ ...competition, categories: categories.filter((category) => category.id !== id), pools: (competition.pools || []).filter((pool) => pool.categoryId !== id) }); }
  function toggle(id) { setSelectedIds((current) => current.some((item) => String(item) === String(id)) ? current.filter((item) => String(item) !== String(id)) : [...current, id]); }
  function updateKataGroup(categoryId, kataGroup) {
    const category = categories.find((item) => item.id === categoryId);
    if (!category || !KATA_GROUP_OPTIONS.includes(kataGroup)) return;
    const affectedPools = (competition.pools || []).filter(pool => String(pool.categoryId) === String(categoryId));
    if (affectedPools.some(pool => pool.podium || (pool.matches || []).some(match => match.statut !== "À jouer"))) return alert("Impossible de modifier le niveau Kata après le début de l’épreuve.");
    const renameLevel = name => String(name || "").replace(/^Kata (?:[012]|à définir)\b/, kataGroup);
    onUpdateCompetition({
      ...competition,
      categories: categories.map(item => item.id === categoryId ? { ...item, kataGroup, nom: item.customName || renameLevel(item.nom) } : item),
      pools: (competition.pools || []).map(pool => String(pool.categoryId) === String(categoryId) ? {
        ...pool, nom: category.customName ? pool.nom : renameLevel(pool.nom),
        matches: (pool.matches || []).map(match => ({ ...match, kataGroup, kataName: "" }))
      } : pool)
    });
  }
  function mergeSelected() {
    if (selectedIds.length < 2) return alert("Sélectionnez au moins deux catégories à fusionner.");
    const selected = categories.filter((category) => selectedIds.some((id) => String(id) === String(category.id)));
    if (new Set(selected.map((category) => category.discipline)).size > 1) return alert("La fusion manuelle doit conserver la même discipline.");
    const competitorIds = [...new Set(selected.flatMap((category) => category.competitorIds))];
    const discipline = selected[0].discipline;
    const kataRules = [...new Set(selected.map(category => category.kataGroup || ""))];
    const selectedCategoryIds = new Set(selectedIds.map(String));
    const affectedPools = (competition.pools || []).filter(pool => selectedCategoryIds.has(String(pool.categoryId)));
    if (affectedPools.some(pool => pool.podium || (pool.matches || []).some(match => match.statut !== "À jouer"))) return alert("Impossible de fusionner des catégories dont les épreuves ont commencé.");
    if (!window.confirm("Confirmer la fusion manuelle ? Les règles automatiques d’âge, de sexe, de grade, de poids et de niveau peuvent être dépassées. Vérifiez la sécurité des compétiteurs et la liste de katas applicable.")) return;
    const kataGroup = competitionRulesEngine.isKataDiscipline(discipline) && kataRules.length === 1 && KATA_GROUP_OPTIONS.includes(kataRules[0]) ? kataRules[0] : "";
    const mergedSexes = [...new Set(selected.flatMap((category) => categorySexes(category, competitors)))];
    const manualMixed = mergedSexes.length > 1;
    const merged = { id: Date.now(), nom: categoryName.trim() || `Fusion · ${selected.map((category) => category.nom).join(" + ")}`, discipline, kataGroup, competitorIds, sexe: manualMixed ? "Mixte" : mergedSexes[0] || selected[0].sexe, statut: "Prête", manual: true, manualMixed };
    // Only replace pools belonging to the selected categories. If neither
    // category had a pool, keep the merged category unassigned until requested.
    const unaffectedPools = (competition.pools || []).filter(pool => !selectedCategoryIds.has(String(pool.categoryId)));
    const tatami = affectedPools[0]?.tatami || 1;
    if (affectedPools.length && competitionRulesEngine.isKataDiscipline(discipline) && !kataGroup) return alert("Choisissez le même niveau Kata pour les catégories avant de fusionner leurs poules.");
    const mergedPools = affectedPools.length ? [{
      id: `${Date.now()}-${merged.id}-fusion`,
      categoryId: merged.id,
      discipline: merged.discipline,
      nom: `${merged.nom} · Poule unique`,
      competitorIds,
      tatami,
      matches: generateMatches(competitorIds, merged, 0, tatami),
      statut: "Tableau généré",
      rankingLocked: [],
      podium: null,
    }] : [];
    onUpdateCompetition({ ...competition, categories: [...categories.filter((category) => !selectedCategoryIds.has(String(category.id))), merged], pools: [...unaffectedPools, ...mergedPools] });
    setSelectedIds([]); setCategoryName("");
  }
  function splitCompetitor(category, competitorId) {
    const competitor = getCompetitor(competitorId);
    const split = { ...category, customName: undefined, id: Date.now(), nom: `${category.nom} · ${competitor?.nom || "Séparé"}`, competitorIds: [competitorId], sexe: competitor?.sexe || category.sexe, statut: "À fusionner", manual: true, manualMixed: false };
    onUpdateCompetition({ ...competition, categories: categories.flatMap((item) => item.id === category.id ? [{ ...item, competitorIds: item.competitorIds.filter((id) => id !== competitorId) }, split].filter((cat) => cat.competitorIds.length > 0) : [item]), pools: [] });
  }

  return <div className="categories-manager"><div className="manager-header"><div><p className="surtitle">CATÉGORIES AUTOMATIQUES</p><h2>Catégories</h2><p>Kata : regroupement par niveau et sexe, sans limite d’âge. Randori et Ju-Randori : regroupement par âge, sexe et grade. Les catégories hommes/femmes restent séparées. Une catégorie mixte ne peut être créée que par fusion manuelle.</p></div><div className="category-total"><strong>{categories.length}</strong><span>catégories</span></div></div><div className="test-tools"><button className="manage-button" onClick={regenerate}>Recréer automatiquement</button><input value={categoryName} onChange={(event) => setCategoryName(event.target.value)} placeholder="Nom de la catégorie fusionnée" /><button className="primary" onClick={mergeSelected}>Fusionner la sélection</button></div>{categories.length === 0 ? <div className="empty-state"><h3>Aucune catégorie</h3><p>Clôturez les inscriptions pour générer les catégories.</p></div> : <div className="competition-list">{categories.map((category) => { if (category.teamCompetition) return <article className="competition" key={category.id}><div><strong>{category.nom}</strong><p>{category.competitorIds.length} compétiteurs inscrits · Catégorie unique, toutes catégories d’âge et grades</p><div className="competitor-events">{category.competitorIds.map(id=>{const c=competitors.find(p=>String(p.id)===String(id));return <span key={id}>{c?.nom} {c?.prenom}</span>;})}</div><p>Confrontations gérées entre équipes dans l’onglet Équipes.</p></div></article>; const kataOptions = KATA_GROUP_OPTIONS; return <article className="competition" key={category.id}><div><label className="checkbox-line category-merge-choice" style={{ display: "inline-flex", alignItems: "center", gap: 12, cursor: "pointer", padding: "8px 12px", borderRadius: 10, background: selectedIds.some((id) => String(id) === String(category.id)) ? "#e6f0ff" : "transparent", border: selectedIds.some((id) => String(id) === String(category.id)) ? "2px solid #0758b9" : "2px solid transparent" }}><input type="checkbox" style={{ appearance: "auto", WebkitAppearance: "checkbox", width: 23, height: 23, minWidth: 23, minHeight: 23, margin: 0, padding: 0, accentColor: "#0758b9", cursor: "pointer", flexShrink: 0 }} checked={selectedIds.some((id) => String(id) === String(category.id))} onChange={() => toggle(category.id)} /> <strong>{category.nom}</strong></label><p>{disciplineLabel(category.discipline)} · {category.statut}{category.manualMixed ? " · Mixte créé manuellement" : ""}{category.manual ? " · Catégorie créée manuellement" : ""}</p>{competitionRulesEngine.isKataDiscipline(category.discipline) && <label>Liste de katas<select value={KATA_GROUP_OPTIONS.includes(category.kataGroup) ? category.kataGroup : ""} onChange={(event) => updateKataGroup(category.id, event.target.value)}><option value="" disabled>Choisir le niveau Kata</option>{kataOptions.map((kataGroup) => <option key={kataGroup} value={kataGroup}>{kataGroup}</option>)}</select></label>}<div className="competitor-events">{category.competitorIds.map((id) => { const competitor = getCompetitor(id); return <span key={id}>{competitor?.nom} {competitor?.prenom} <button className="link-button" onClick={() => splitCompetitor(category, id)}>Séparer</button></span>; })}</div></div><div><button className="manage-button" onClick={() => { const name = window.prompt("Nouveau nom de la catégorie :", category.nom); if (name?.trim()) onUpdateCompetition(renameCompetitionCategory(competition, category.id, name)); }}>Renommer</button><button className="delete-button" onClick={() => deleteCategory(category.id)}>Supprimer</button></div></article>; })}</div>}</div>;
}
export default CategoriesManager;
