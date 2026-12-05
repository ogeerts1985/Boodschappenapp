// Ingrediënten ontleden, productnamen vergelijken en de boodschappenlijst samenstellen.
// Zelfde regels als de Android-app; draait ook in Node voor de tests.

const UNITS = new Set([
  "g", "gr", "gram", "kg", "ml", "cl", "l", "liter", "el", "tl", "stuk", "stuks",
  "blik", "blikje", "zak", "zakje", "pak", "pakje", "pot", "potje", "fles", "teen", "tenen",
  "bos", "bosje", "krop", "plakje", "plakjes", "sneetje", "sneetjes", "snufje", "doos",
  "stengel", "stengels", "blaadjes", "takje", "takjes", "vel", "vellen", "rol",
]);

const UNIT_ALIASES = {
  gr: "g", gram: "g", liter: "l", stuks: "stuk", tenen: "teen", plakje: "plakjes",
  sneetje: "sneetjes", blikje: "blik", zakje: "zak", pakje: "pak", potje: "pot", bosje: "bos",
};

export function newId() {
  return (globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2));
}

function parseNumber(s) {
  if (s === "½") return 0.5;
  if (s.includes("/")) {
    const [a, b] = s.split("/").map(Number);
    return Number.isFinite(a) && Number.isFinite(b) && b !== 0 ? a / b : null;
  }
  const n = Number(s.replace(",", "."));
  return s.trim() !== "" && Number.isFinite(n) ? n : null;
}

/** "400 g gehakt" -> {name: "gehakt", amount: 400, unit: "g"}; "olijfolie" -> naar smaak. */
export function parseIngredient(text) {
  const parts = text.trim().split(/\s+/);
  const amount = parts.length ? parseNumber(parts[0]) : null;
  if (amount == null) return { name: text.trim(), amount: 0, unit: "" };
  let rest = parts.slice(1);
  let unit = "";
  if (rest.length > 1 && UNITS.has(rest[0].toLowerCase())) {
    const u = rest[0].toLowerCase();
    unit = UNIT_ALIASES[u] ?? u;
    rest = rest.slice(1);
  }
  return { name: rest.join(" "), amount, unit };
}

/** Zet hoeveelheden om naar een vaste basiseenheid zodat ze op te tellen zijn. */
export function toBase(amount, unit) {
  switch (unit) {
    case "kg": return [amount * 1000, "g"];
    case "l": return [amount * 1000, "ml"];
    case "cl": return [amount * 10, "ml"];
    default: return [amount, unit];
  }
}

function trimNum(d) {
  return Number.isInteger(d) ? String(d) : d.toFixed(1).replace(".", ",");
}

export function formatAmount(amount, unit) {
  if (!(amount > 0)) return "";
  if (unit === "g" || unit === "ml") {
    const step = amount < 500 ? 25 : 50;
    const rounded = Math.ceil(amount / step - 1e-9) * step;
    if (rounded >= 1000) return `${trimNum(rounded / 1000)} ${unit === "g" ? "kg" : "l"}`;
    return `${rounded} ${unit}`;
  }
  if (unit === "el" || unit === "tl") return `${trimNum(Math.ceil(amount * 2 - 1e-9) / 2)} ${unit}`;
  if (unit === "") return trimNum(Math.ceil(amount - 1e-9));
  return `${trimNum(Math.ceil(amount - 1e-9))} ${unit}`;
}

// ---- Namen vergelijken ("geraspte kaas" ~ "kaas", "tomaten" ~ "tomaat") ----

const ADJECTIVES = new Set([
  "verse", "vers", "geraspte", "gerookte", "biologische", "bio", "magere", "volle",
  "halfvolle", "grote", "kleine", "rode", "groene", "gele", "witte", "bruine", "jonge",
  "belegen", "oude", "diepvries", "bevroren", "gesneden", "hele", "kruimige", "vastkokende",
]);

/** Voorvoegsels van samenstellingen die hetzelfde product aanduiden (rundergehakt ~ gehakt). */
const COMPOUND_PREFIXES = [
  "runder", "varkens", "kalfs", "kippen", "lams", "volkoren", "room", "cherry", "snoep",
  "trostomaat", "kris", "ijsberg", "spits",
];

const IRREGULAR = { eier: "ei", kipp: "kip", uien: "ui" };

export function stem(word) {
  let w = word;
  if (w.length > 4) {
    if (w.endsWith("tjes")) w = w.slice(0, -4);
    else if (w.endsWith("jes")) w = w.slice(0, -3);
    else if (w.endsWith("en")) w = w.slice(0, -2);
    else if (w.endsWith("s") && !w.endsWith("ss")) w = w.slice(0, -1);
  }
  // Lange klinker terugbrengen: tomaat/tomat(en), banaan/banan(en), kaas/kaz(en)
  w = w.replace(/([aeou])\1/g, "$1");
  return IRREGULAR[w] ?? w;
}

const normCache = new Map();

export function normalize(name) {
  let n = normCache.get(name);
  if (n === undefined) {
    n = name.toLowerCase().normalize("NFD").replace(/\p{Mn}+/gu, "")
      .replace(/[^a-z0-9 -]/g, " ")
      .split(/[\s-]+/)
      .filter((w) => w && !ADJECTIVES.has(w))
      .map(stem)
      .join(" ");
    normCache.set(name, n);
  }
  return n;
}

function compoundMatch(long, short) {
  if (short.length < 3 || !long.endsWith(short) || long === short) return false;
  const prefix = long.slice(0, long.length - short.length);
  return COMPOUND_PREFIXES.some((p) => prefix === p || prefix === stem(p));
}

export function matches(a, b) {
  const na = normalize(a);
  const nb = normalize(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const headA = na.slice(na.lastIndexOf(" ") + 1);
  const headB = nb.slice(nb.lastIndexOf(" ") + 1);
  if (headA === headB && headA.length >= 3) return true;
  return compoundMatch(headA, headB) || compoundMatch(headB, headA);
}

// ---- Boodschappenlijst ----

export const LOCATIONS = { KOELKAST: "Koelkast", DIEPVRIES: "Diepvries", VOORRAADKAST: "Voorraadkast" };
export const LEVELS = { VOL: "Genoeg", HALF: "Half", BIJNA_OP: "Bijna op" };

const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Alles wat de geplande recepten nodig hebben, min wat er nog in huis is, plus wat bijna op is.
 * planned: [{recipe, persons}]; ingrediënten als {name, amount, unit}.
 * Zelf toegevoegde en afgevinkte items op de bestaande lijst blijven staan.
 */
export function buildList(planned, inventory, pantryBasics, existing) {
  const inStock = inventory.filter((i) => i.level !== "BIJNA_OP");
  const needs = [];
  for (const { recipe, persons } of planned) {
    const factor = persons / Math.max(1, recipe.servings);
    for (const ing of recipe.ingredients) {
      if (pantryBasics.some((p) => matches(p, ing.name))) continue;
      const [amount, unit] = toBase((ing.amount || 0) * factor, ing.unit || "");
      const same = needs.find((n) => n.unit === unit && matches(n.name, ing.name));
      if (same) {
        same.amount += amount;
        same.reasons.add(recipe.name);
      } else {
        needs.push({ name: ing.name, amount, unit, reasons: new Set([recipe.name]) });
      }
    }
  }

  const generated = needs
    .filter((n) => !inStock.some((i) => matches(i.name, n.name)))
    .map((n) => ({
      id: newId(), name: capitalize(n.name), amount: formatAmount(n.amount, n.unit),
      reason: [...n.reasons].join(", "), checked: false, manual: false,
    }));

  for (const item of inventory.filter((i) => i.level === "BIJNA_OP")) {
    if (!generated.some((g) => matches(g.name, item.name))) {
      generated.push({
        id: newId(), name: capitalize(item.name), amount: "",
        reason: `Bijna op (${(LOCATIONS[item.location] ?? "").toLowerCase()})`, checked: false, manual: false,
      });
    }
  }

  const kept = existing.filter((i) => i.manual || i.checked);
  return [...kept, ...generated.filter((g) => !kept.some((k) => matches(k.name, g.name)))];
}

/** Tekst om te delen of te kopiëren. */
export function listText(items) {
  return ["Boodschappenlijst", ...items.filter((i) => !i.checked)
    .map((i) => `- ${i.name}${i.amount ? ` (${i.amount})` : ""}`)].join("\n");
}

/** Hoeveel ingrediënten van een recept al in huis zijn (bijna-op telt niet). */
export function haveCount(recipe, inventory) {
  const inStock = inventory.filter((i) => i.level !== "BIJNA_OP");
  return recipe.ingredients.filter((ing) => inStock.some((i) => matches(i.name, ing.name))).length;
}
