export const FFK_SEASON_START_YEAR = 2026;

// FFK 2026–2027, règlement des compétitions, pages 18–20.
export const FFK_BIRTH_YEAR_CATEGORIES_2026_2027 = [
  { id: "mini-poussins", label: "Mini-poussins", from: 2020, to: 2021 },
  { id: "poussins", label: "Poussins", from: 2018, to: 2019 },
  { id: "pupilles", label: "Pupilles", from: 2016, to: 2017 },
  { id: "benjamins", label: "Benjamins", from: 2014, to: 2015 },
  { id: "minimes", label: "Minimes", from: 2012, to: 2013 },
  { id: "cadets", label: "Cadets", from: 2010, to: 2011 },
  { id: "juniors", label: "Juniors", from: 2008, to: 2009 },
  // Senior is the default adult division; Espoirs and Vétérans overlap it.
  { id: "seniors", label: "Seniors", from: null, to: 2007 },
];
export const FFK_CATEGORY_OPTIONS = [...FFK_BIRTH_YEAR_CATEGORIES_2026_2027.map(c => c.label), "Espoirs", "Vétérans", "Catégorie à vérifier"];

export function ffkCategoryRank(label) {
  const rank = FFK_CATEGORY_OPTIONS.indexOf(label);
  return rank === -1 ? FFK_CATEGORY_OPTIONS.length : rank;
}


export function categoryFromBirthYear(dateNaissance, fallbackAge = null) {
  const rawDate = String(dateNaissance || "").trim();
  const yearMatch = rawDate.match(/^(\d{4})(?:$|[-/])/ ) || rawDate.match(/(?:^|[-/])(\d{4})$/);
  const birthYear = yearMatch ? Number(yearMatch[1]) : NaN;
  if (Number.isFinite(birthYear) && birthYear > 1900) {
    return FFK_BIRTH_YEAR_CATEGORIES_2026_2027.find(({ from, to }) =>
      (from === null || birthYear >= from) && (to === null || birthYear <= to)
    )?.label || "Catégorie à vérifier";
  }
  const age = Number(fallbackAge);
  if (fallbackAge === null || fallbackAge === undefined || fallbackAge === "" || !Number.isFinite(age) || age < 4) return "Catégorie à vérifier";
  if (age <= 5) return "Mini-poussins";
  if (age <= 7) return "Poussins";
  if (age <= 9) return "Pupilles";
  if (age <= 11) return "Benjamins";
  if (age <= 13) return "Minimes";
  if (age <= 15) return "Cadets";
  if (age <= 17) return "Juniors";
  return "Seniors";
}

export const CHILD_DISCIPLINE_MAX_AGE = 11;

export function categoryCompetitionRule(ageGroup) {
  if (["Mini-poussins", "Poussins"].includes(ageGroup)) return { ageGroup, kataGroup: "Kata 0", combatDisciplines: ["randori"] };
  if (["Pupilles", "Benjamins"].includes(ageGroup)) return { ageGroup, kataGroup: "Kata 1", combatDisciplines: ["randori"] };
  if (["Minimes", "Cadets", "Juniors", "Espoirs", "Seniors", "Vétérans"].includes(ageGroup)) return { ageGroup, kataGroup: "Kata 2", combatDisciplines: ["ju_randori"] };
  return null;
}

export function registrationDisciplinesForCategory(ageGroup) {
  const rule = categoryCompetitionRule(ageGroup);
  if (!rule) return [];
  return [rule.kataGroup, rule.combatDisciplines[0] === "randori" ? "Randori" : "Ju Randori"];
}

export function ageCompetitionRule(age) {
  const numericAge = Number(age);
  if (!Number.isFinite(numericAge)) return null;
  if (numericAge >= 5 && numericAge <= 7) return categoryCompetitionRule("Poussins");
  if (numericAge >= 8 && numericAge <= 9) return categoryCompetitionRule("Pupilles");
  if (numericAge >= 10 && numericAge <= 11) return categoryCompetitionRule("Benjamins");
  if (numericAge >= 12 && numericAge <= 13) return categoryCompetitionRule("Minimes");
  if (numericAge >= 14 && numericAge <= 15) return categoryCompetitionRule("Cadets");
  if (numericAge >= 16 && numericAge <= 17) return categoryCompetitionRule("Juniors");
  if (numericAge >= 18 && numericAge <= 39) return categoryCompetitionRule("Seniors");
  if (numericAge >= 40) return categoryCompetitionRule("Vétérans");
  return null;
}

export function competitorAge(competitor = {}) {
  if (competitor.age !== "" && competitor.age !== undefined && competitor.age !== null) return Number(competitor.age);
  if (!competitor.dateNaissance) return null;
  const birth = new Date(competitor.dateNaissance);
  if (Number.isNaN(birth.getTime())) return null;
  const reference = new Date();
  let age = reference.getFullYear() - birth.getFullYear();
  const monthDifference = reference.getMonth() - birth.getMonth();
  if (monthDifference < 0 || (monthDifference === 0 && reference.getDate() < birth.getDate())) age -= 1;
  return age;
}

export function categoryCompetitors(category, competitors = []) {
  const ids = new Set((category.competitorIds || []).map(String));
  return competitors.filter((competitor) => ids.has(String(competitor.id)));
}

export function categoryMaxAge(category, competitors = []) {
  const ages = categoryCompetitors(category, competitors).map(competitorAge).filter((age) => Number.isFinite(age));
  return ages.length ? Math.max(...ages) : null;
}

export function categorySexes(category, competitors = []) {
  return [...new Set(categoryCompetitors(category, competitors).map((competitor) => competitor.sexe || "Non renseigné"))];
}

export function categoryAgeCompetitionRule(category, competitors = []) {
  return ageCompetitionRule(categoryMaxAge(category, competitors));
}

export function normalizeCategoryForAge(category, competitors = []) {
  const rule = categoryCompetitionRule(category.ageGroup) || categoryAgeCompetitionRule(category, competitors);
  if (!rule) return category;

  let normalized = { ...category };

  if (category.manual !== true && ["randori", "ju_randori"].includes(normalized.discipline) && !rule.combatDisciplines.includes(normalized.discipline)) {
    const discipline = rule.combatDisciplines[0];
    const registrationCategory = discipline === "ju_randori" ? "Ju Randori" : "Randori";
    normalized = {
      ...normalized,
      discipline,
      registrationCategory,
      nom: String(normalized.nom || "").replace(/^(Randori|Ju Randori)\b/, registrationCategory),
      ageRuleAdjusted: true,
    };
  }

  if (["kata_individuel", "kata_equipe"].includes(normalized.discipline) && normalized.kataGroup !== rule.kataGroup) {
    normalized = {
      ...normalized,
      kataGroup: rule.kataGroup,
      nom: String(normalized.nom || "").replace(/^Kata [012]\b/, rule.kataGroup),
      ageRuleAdjusted: true,
    };
  }

  return normalized;
}

const MINIMUM_POOL_SIZE = 3;

function categoryWithSex(category, sex, competitorIds, index, extra = {}) {
  const currentName = String(category.nom || "");
  const sexPattern = / · (Mixte|Homme|Femme|Non renseigné)(?= ·|$)/;
  return {
    ...category,
    id: `${category.id}-sex-${index}`,
    sexe: sex,
    competitorIds,
    nom: sexPattern.test(currentName)
      ? currentName.replace(sexPattern, ` · ${sex}`)
      : `${currentName} · ${sex}`,
    autoSexSplit: true,
    ...extra,
  };
}

export function splitCategoryBySex(category, competitors = []) {
  if (category.manualMixed === true) return [category];

  const members = categoryCompetitors(category, competitors);
  const groups = new Map();
  members.forEach((competitor) => {
    const sex = competitor.sexe || "Non renseigné";
    if (!groups.has(sex)) groups.set(sex, []);
    groups.get(sex).push(competitor.id);
  });
  if (groups.size <= 1) return [category];

  // Never mix sexes automatically, including undersized groups.
  return [...groups.entries()].map(([sex, competitorIds], index) =>
    categoryWithSex(category, sex, competitorIds, index)
  );
}

export function prepareCategoriesForPools(categories = [], competitors = []) {
  return categories.flatMap((category) => category.teamCompetition ? [category] : splitCategoryBySex(normalizeCategoryForAge(category, competitors), competitors));
}

// Derive the FFK label from the birth date, retaining an explicitly selected
// overlapping adult division when it is eligible.
export function competitorFfkCategory(competitor = {}) {
  const category = categoryFromBirthYear(competitor.dateNaissance, competitor.age);
  if (category === "Seniors") {
    const raw = String(competitor.dateNaissance || "").trim();
    const match = raw.match(/^(\d{4})(?:$|[-/])/) || raw.match(/(?:^|[-/])(\d{4})$/);
    const year = match ? Number(match[1]) : NaN;
    if (competitor.ageGroup === "Espoirs" && year >= 2005 && year <= 2007) return "Espoirs";
    if (competitor.ageGroup === "Vétérans" && year <= 1990) return "Vétérans";
  }
  return category;
}

export function ffkCategoryName(name, competitorIds = [], competitors = []) {
  const ids = new Set(competitorIds.map(String));
  const groups = [...new Set(competitors.filter(c => ids.has(String(c.id))).map(competitorFfkCategory))]
    .filter(label => label !== "Catégorie à vérifier").sort((a,b) => ffkCategoryRank(a)-ffkCategoryRank(b));
  if (!groups.length) return name;
  return String(name || "").replace(/(^| · )(\d{1,2}(?:\s*[-–—]\s*\d{1,2})?\s*ans)(?= · |$)/gi, (_, prefix) => prefix + groups.join(" / "));
}
