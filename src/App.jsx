import { useEffect, useRef, useState } from "react";
import "./style.css";
import CompetitionManager from "./CompetitionManager";
import PublicRegistration from "./PublicRegistration";
import { competitionPublicSlug, currentRoute, publicRegistrationSlug } from "./routing";
import { persistCompetitions } from "./registrationProcessing";
import { excludeWithdrawnMatches } from "./competitorWithdrawal.js";
import { isSupabaseConfigured, loadCompetitions, removeCompetition, saveCompetition } from "./supabase";
import { OFFLINE_QUEUE_CHANGED_EVENT, pendingMatchResultCount, syncPendingMatchResults } from "./offlineResultQueue";

const LOCAL_COMPETITIONS_KEY = "nanbudo_competitions";
const LIVE_REFRESH_MS = 2000;

function prepareCompetitions(items) {
  return items.map((competition) => ({
    ...competition,
    slug: competitionPublicSlug(competition),
  }));
}

function readLocalCompetitions() {
  try {
    return prepareCompetitions(JSON.parse(localStorage.getItem(LOCAL_COMPETITIONS_KEY) || "[]"));
  } catch {
    return [];
  }
}

function snapshot(items) {
  return JSON.stringify(items);
}

function isFinishedMatch(match) {
  return match?.statut === "Terminé";
}

function mergeMatches(localMatches = [], remoteMatches = []) {
  const localById = new Map(localMatches.map((match) => [String(match.id), match]));
  const remoteById = new Map(remoteMatches.map((match) => [String(match.id), match]));
  const ids = [...new Set([...localById.keys(), ...remoteById.keys()])];

  return ids.map((id) => {
    const localMatch = localById.get(id);
    const remoteMatch = remoteById.get(id);
    if (!localMatch) return remoteMatch;
    if (!remoteMatch) return localMatch;

    // A completed result must never disappear because another tatami saved
    // an older whole-competition snapshot at nearly the same time.
    if (isFinishedMatch(localMatch) && !isFinishedMatch(remoteMatch)) return localMatch;
    if (isFinishedMatch(remoteMatch) && !isFinishedMatch(localMatch)) return remoteMatch;

    // If both versions are completed, Supabase is authoritative. This avoids
    // a stale tablet undoing a deliberate later correction of the same match.
    return remoteMatch;
  });
}

function mergePools(localPools = [], remotePools = []) {
  const localById = new Map(localPools.map((pool) => [String(pool.id), pool]));
  const remoteById = new Map(remotePools.map((pool) => [String(pool.id), pool]));
  const ids = [...new Set([...localById.keys(), ...remoteById.keys()])];

  const merged = ids.map((id) => {
    const localPool = localById.get(id);
    const remotePool = remoteById.get(id);
    if (!localPool) return remotePool;
    if (!remotePool) return localPool;

    const localHasResultMissingRemotely = (localPool.matches || []).some((localMatch) => {
      if (!isFinishedMatch(localMatch)) return false;
      const remoteMatch = (remotePool.matches || []).find((match) => String(match.id) === String(localMatch.id));
      return !isFinishedMatch(remoteMatch);
    });

    const basePool = localHasResultMissingRemotely ? localPool : remotePool;
    return {
      ...basePool,
      matches: mergeMatches(localPool.matches || [], remotePool.matches || []),
    };
  });
  // A manually merged pool supersedes its original, unplayed pools.
  // Keep any pool with recorded progress rather than silently deleting results.
  // A newer complete partition replaces its previous unplayed single pool.
  // Never discard recorded results or a partial/overlapping partition.
  const superseded = new Set(merged.filter(pool => {
    if (!/ · Poule unique$/.test(pool.nom || "") || pool.podium || (pool.matches || []).some(m => m.statut !== "À jouer")) return false;
    const original = new Set((pool.competitorIds || []).map(String));
    const parts = merged.filter(p => String(p.categoryId) === String(pool.categoryId) && p.discipline === pool.discipline && / · Poule \d+$/.test(p.nom || "") &&
      Number(String(p.id).split("-")[0]) > (Number(String(pool.id).split("-")[0]) || 0));
    const members = parts.flatMap(p => (p.competitorIds || []).map(String));
    return parts.length >= 2 && members.length === original.size && new Set(members).size === original.size && members.every(id => original.has(id));
  }).map(p => String(p.id)));
  const uniquePools = merged.filter((pool) => !superseded.has(String(pool.id)) && String(pool.id).endsWith("-fusion") && / · Poule unique$/.test(pool.nom || ""));
  return merged.filter((pool) => {
    if (superseded.has(String(pool.id))) return false;
    if (pool.podium || (pool.matches || []).some((match) => match.statut !== "À jouer")) return true;
    return !uniquePools.some((replacement) => {
      if (String(replacement.id) === String(pool.id) || String(replacement.categoryId) !== String(pool.categoryId) || replacement.discipline !== pool.discipline) return false;
      if (String(pool.id).endsWith("-fusion")) return false;
      const ids = new Set((replacement.competitorIds || []).map(String));
      return (pool.competitorIds || []).length > 0 && pool.competitorIds.every((id) => ids.has(String(id)));
    });
  });
}

function mergeCompetition(localCompetition, remoteCompetition) {
  const activeCategories = new Map((remoteCompetition.categories || []).map((category) => [String(category.id), category]));
  const pools = excludeWithdrawnMatches(mergePools(localCompetition?.pools || [], remoteCompetition.pools || []), remoteCompetition.withdrawnCompetitorIds).filter((pool) => {
    // Never resurrect an unplayed pool belonging to a removed or merged category.
    // Preserve recorded progress for explicit review rather than losing results.
    if (pool.podium || (pool.matches || []).some((match) => match.statut !== "À jouer")) return true;
    const category = activeCategories.get(String(pool.categoryId));
    if (!category) return false;
    const ids = new Set((category.competitorIds || []).map(String));
    return (pool.competitorIds || []).every((id) => ids.has(String(id)));
  });
  return { ...remoteCompetition, pools };
}

function mergeCompetitionLists(localItems, remoteItems) {
  const localById = new Map(localItems.map((competition) => [String(competition.id), competition]));

  // Supabase is authoritative for the existence of competitions. We only merge
  // local match progress into competitions that still exist remotely. A stale
  // localStorage entry can therefore never recreate a competition that was deleted.
  return remoteItems.map((remoteCompetition) => (
    mergeCompetition(localById.get(String(remoteCompetition.id)), remoteCompetition)
  ));
}

export default function App() {
  const [publicSlug, setPublicSlug] = useState(() => publicRegistrationSlug(currentRoute()));
  useEffect(() => {
    const listener = () => {
      const nextRoute = currentRoute();
      const nextPublicSlug = publicRegistrationSlug(nextRoute);
      if (nextPublicSlug) setPublicSlug(nextPublicSlug);
    };
    addEventListener("hashchange", listener);
    return () => removeEventListener("hashchange", listener);
  }, []);

  if (publicSlug) return <PublicRegistration slug={publicSlug} />;
  return <CommissionApp />;
}

function CommissionApp() {
  const [section, setSection] = useState("accueil");
  const [competitions, setCompetitions] = useState(readLocalCompetitions);
  const [selectedCompetitionId, setSelectedCompetitionId] = useState(null);
  const [supabaseLoaded, setSupabaseLoaded] = useState(!isSupabaseConfigured);
  const [isOnline, setIsOnline] = useState(() => navigator.onLine);
  const [pendingSyncCount, setPendingSyncCount] = useState(() => pendingMatchResultCount());
  const remoteSnapshotRef = useRef("");
  const refreshRunningRef = useRef(false);
  const deletingCompetitionIdsRef = useRef(new Set());

  useEffect(() => {
    let stopped = false;
    const refreshStatus = () => {
      if (stopped) return;
      setIsOnline(navigator.onLine);
      setPendingSyncCount(pendingMatchResultCount());
    };
    const syncNow = async () => {
      refreshStatus();
      if (!navigator.onLine) return;
      await syncPendingMatchResults();
      refreshStatus();
    };
    addEventListener("online", syncNow);
    addEventListener("offline", refreshStatus);
    addEventListener(OFFLINE_QUEUE_CHANGED_EVENT, refreshStatus);
    syncNow();
    const interval = setInterval(syncNow, 5000);
    return () => {
      stopped = true;
      clearInterval(interval);
      removeEventListener("online", syncNow);
      removeEventListener("offline", refreshStatus);
      removeEventListener(OFFLINE_QUEUE_CHANGED_EVENT, refreshStatus);
    };
  }, []);

  useEffect(() => {
    persistCompetitions(competitions);
    if (!isSupabaseConfigured || !supabaseLoaded) return;

    const currentSnapshot = snapshot(competitions);
    if (currentSnapshot === remoteSnapshotRef.current) return;

    Promise.all(competitions.map(saveCompetition))
      .then(() => { remoteSnapshotRef.current = currentSnapshot; })
      .catch((error) => console.error("Synchronisation impossible", error));
  }, [competitions, supabaseLoaded]);

  useEffect(() => {
    if (!isSupabaseConfigured) return undefined;

    const refresh = async () => {
      if (refreshRunningRef.current || document.visibilityState === "hidden") return;
      refreshRunningRef.current = true;
      try {
        const loadedItems = prepareCompetitions(await loadCompetitions());
        const remoteItems = loadedItems.filter(
          (competition) => !deletingCompetitionIdsRef.current.has(String(competition.id))
        );

        setCompetitions((current) => {
          const mergedItems = prepareCompetitions(mergeCompetitionLists(current, remoteItems));
          const remoteSnapshot = snapshot(remoteItems);
          const mergedSnapshot = snapshot(mergedItems);

          // Remember exactly what Supabase contained. If the merge rescued a
          // match result from this tablet, the normal save effect writes the
          // converged version back for the other tatamis.
          remoteSnapshotRef.current = remoteSnapshot;
          return snapshot(current) === mergedSnapshot ? current : mergedItems;
        });
      } catch (error) {
        console.error("Chargement Supabase impossible", error);
      } finally {
        setSupabaseLoaded(true);
        refreshRunningRef.current = false;
      }
    };

    refresh();
    const interval = setInterval(refresh, LIVE_REFRESH_MS);
    const focusListener = () => refresh();
    const visibilityListener = () => { if (document.visibilityState === "visible") refresh(); };
    addEventListener("focus", focusListener);
    document.addEventListener("visibilitychange", visibilityListener);
    return () => {
      clearInterval(interval);
      removeEventListener("focus", focusListener);
      document.removeEventListener("visibilitychange", visibilityListener);
    };
  }, []);

  useEffect(() => {
    const listener = (event) => { if (Array.isArray(event.detail)) setCompetitions(prepareCompetitions(event.detail)); };
    addEventListener("nanbudo:competitions-updated", listener);
    return () => removeEventListener("nanbudo:competitions-updated", listener);
  }, []);

  function showCompetitions(competitionId = null) {
    if (competitionId) {
      const competition = competitions.find((item) => String(item.id) === String(competitionId));
      if (competition?.categoryMode === "world_championship_2026") {
        const code = window.prompt("🔒 World Championship 2026 — Entrez le code d’accès");
        if (code === null) return;
        if (code !== "2409") {
          alert("Code incorrect.");
          return;
        }
      }
    }
    setSelectedCompetitionId(competitionId);
    setSection("competitions");
  }

  async function createCompetition(competition) {
    // Save remotely first so the next live refresh cannot interpret a freshly
    // created local competition as a stale/deleted one.
    if (isSupabaseConfigured) await saveCompetition(competition);
    setCompetitions((current) => current.some((item) => String(item.id) === String(competition.id))
      ? current
      : [...current, competition]);
  }

  async function deleteCompetition(id) {
    const key = String(id);
    deletingCompetitionIdsRef.current.add(key);
    try {
      if (isSupabaseConfigured) await removeCompetition(id);
    } finally {
      deletingCompetitionIdsRef.current.delete(key);
    }
  }

  return <div className={`app ${section === "accueil" ? "home-screen" : ""}`}>
    <header className="header" role="button" tabIndex={0} aria-label="Retour à l’accueil" title="Retour à l’accueil" onClick={() => setSection("accueil")} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setSection("accueil"); } }} style={{ cursor: "pointer" }}><img src={`${import.meta.env.BASE_URL}assets/logo-afdp.png`} alt="AFDP Nanbudo" className="header-logo" /><div className="header-text"><p className="surtitle">AFDP NANBUDO</p><h1><span className="brand-nanbudo">Nanbudo</span> <span className="brand-competition">Competition</span> <span className="brand-os">OS</span></h1><p className="subtitle">Cycle complet des compétitions : inscriptions, catégories, poules, arbitrage et résultats.</p></div></header>
    <nav className="navigation"><button className={section === "accueil" ? "active" : ""} onClick={() => setSection("accueil")}>Accueil</button><button className={section === "competitions" ? "active" : ""} onClick={() => showCompetitions()}>Compétitions</button></nav>
    <main className="content">{section === "accueil" ? <Home competitions={competitions} onSelect={showCompetitions} onCreate={() => showCompetitions()} /> : <CompetitionManager competitions={competitions} setCompetitions={setCompetitions} initialCompetitionId={selectedCompetitionId} onCreateCompetition={createCompetition} onDeleteCompetition={deleteCompetition} />}</main>
    <footer><strong>AFDP Nanbudo France · Commission Compétition</strong><span>Compétitions uniquement</span><span className={`sync-status ${!isOnline ? "offline" : pendingSyncCount ? "pending" : "synced"}`}>{!isOnline ? `Hors ligne · ${pendingSyncCount} résultat${pendingSyncCount > 1 ? "s" : ""} en attente` : pendingSyncCount ? `Synchronisation · ${pendingSyncCount} en attente` : "Synchronisé"}</span></footer>
  </div>;
}

function formatCompetitionDate(date) {
  if (!date) return "Date à définir";
  const parsedDate = new Date(`${date}T12:00:00`);
  return Number.isNaN(parsedDate.getTime()) ? date : new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long", year: "numeric" }).format(parsedDate);
}

function statusClass(status = "") {
  if (status.toLowerCase().includes("termin")) return "finished";
  if (status.toLowerCase().includes("cours")) return "ongoing";
  return "open";
}

function Home({ competitions, onSelect, onCreate }) { return <section className="hero hero-wallpaper home-competitions"><div className={`home-competition-grid ${competitions.length === 1 ? "single" : ""}`}>{competitions.length === 0 ? <div className="home-empty-state"><span className="home-empty-icon">🏆</span><h2>Aucune compétition disponible</h2><p>Créez une compétition pour commencer à recevoir des inscriptions.</p><button className="home-create-button" onClick={onCreate}>Créer une compétition</button></div> : competitions.map((competition) => <button className="home-competition-card" key={competition.id} onClick={() => onSelect(competition.id)}><span className="home-card-heading"><span>🏆</span><strong>{competition.nom}</strong></span><span className="home-card-details"><span>📅 {formatCompetitionDate(competition.date)}</span><span>📍 {competition.lieu || "Ville à définir"}</span><span>👥 {competition.competitors?.length || 0} compétiteur{competition.competitors?.length === 1 ? "" : "s"}</span></span><span className={`home-card-status ${statusClass(competition.statut)}`}><i />{competition.statut || "Inscriptions ouvertes"}</span><span className="home-card-action">Accéder à la compétition →</span></button>)}</div></section>; }
