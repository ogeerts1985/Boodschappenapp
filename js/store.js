// Gegevens van de app: alles staat in localStorage van deze browser.

import { BUILT_IN_RECIPES } from "./recipes.js";

export const TAGS = {
  KINDVRIENDELIJK: "Kindvriendelijk",
  GEZOND: "Gezond",
  VEGETARISCH: "Vegetarisch",
  VIS: "Vis",
  BUDGET: "Budget",
  OVENSCHOTEL: "Ovenschotel",
  SOEP: "Soep",
  PASTA: "Pasta",
  WERELDKEUKEN: "Wereldkeuken",
  HOLLANDS: "Hollands/Belgisch",
  ONTBIJT_LUNCH: "Ontbijt & lunch",
};

export const STORES = { ALBERT_HEIJN: "Albert Heijn", COLRUYT: "Colruyt Collect&Go" };

export const DEFAULT_STAPLES = [
  "Melk", "Brood", "Eieren", "Boter", "Kaas", "Yoghurt", "Bananen", "Appels",
  "Koffie", "Thee", "Beleg", "Hagelslag", "Pindakaas", "Wc-papier", "Keukenrol",
  "Afwasmiddel", "Wasmiddel", "Tandpasta", "Luiers", "Fruitsap",
];

export const DEFAULT_PANTRY = [
  "zout", "peper", "olie", "olijfolie", "zonnebloemolie", "water", "suiker",
  "bloem", "azijn", "bouillonblokje",
];

const DEFAULT_SETTINGS = {
  apiKey: "",
  ai: "CLAUDE",
  geminiApiKey: "",
  geminiModel: "gemini-flash-latest",
  familyWishes: "Geen varkensvlees (ook geen spek, ham of rookworst van varken).",
  store: "ALBERT_HEIJN",
  // Albert Heijn via Home Assistant (integratie HA Appie)
  haUrl: "",
  haToken: "",
  haEntity: "todo.ha_appie_boodschappenlijst",
  defaultPersons: 4,
  staples: DEFAULT_STAPLES,
  pantryBasics: DEFAULT_PANTRY,
};

const KEY = "boodschappen-v1";

export const builtInRecipes = BUILT_IN_RECIPES.map((r) => ({
  ...r,
  ingredients: r.ingredients.map(([name, amount, unit]) => ({ name, amount, unit })),
}));

export function load() {
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(KEY) ?? "{}");
  } catch {
    saved = {};
  }
  return {
    inventory: saved.inventory ?? [],
    shopping: saved.shopping ?? [],
    planned: saved.planned ?? [],
    favorites: saved.favorites ?? [],
    customRecipes: saved.customRecipes ?? [],
    settings: { ...DEFAULT_SETTINGS, ...(saved.settings ?? {}) },
  };
}

export function save(data) {
  localStorage.setItem(KEY, JSON.stringify(data));
}

export function allRecipes(data) {
  return [...builtInRecipes, ...data.customRecipes];
}
