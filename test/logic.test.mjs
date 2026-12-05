// Draai met: node --test test/
import test from "node:test";
import assert from "node:assert/strict";
import { parseIngredient, formatAmount, matches, buildList, listText } from "../js/logic.js";
import { builtInRecipes, TAGS } from "../js/store.js";

test("ingrediënten ontleden", () => {
  assert.deepEqual(parseIngredient("400 g rundergehakt"), { name: "rundergehakt", amount: 400, unit: "g" });
  assert.deepEqual(parseIngredient("2 tenen knoflook"), { name: "knoflook", amount: 2, unit: "teen" });
  assert.deepEqual(parseIngredient("½ komkommer"), { name: "komkommer", amount: 0.5, unit: "" });
  assert.deepEqual(parseIngredient("olijfolie"), { name: "olijfolie", amount: 0, unit: "" });
  assert.deepEqual(parseIngredient("1,5 l melk"), { name: "melk", amount: 1.5, unit: "l" });
});

test("namen vergelijken", () => {
  assert.ok(matches("Tomaten", "tomaat"));
  assert.ok(matches("Geraspte kaas", "kaas"));
  assert.ok(matches("Rundergehakt", "gehakt"));
  assert.ok(matches("Eieren", "ei"));
  assert.ok(matches("Uien", "ui"));
  assert.ok(!matches("Kaas", "kip"));
  assert.ok(!matches("Melk", "Kokosmelk"));
});

test("hoeveelheden netjes afronden", () => {
  assert.equal(formatAmount(410, "g"), "425 g");
  assert.equal(formatAmount(1200, "g"), "1,2 kg");
  assert.equal(formatAmount(1.2, "el"), "1,5 el");
  assert.equal(formatAmount(2.2, ""), "3");
  assert.equal(formatAmount(0, "g"), "");
});

const recipe = (id, servings, ingredients) => ({ id, name: id, minutes: 20, servings, tags: [], steps: [], ingredients });

test("lijst: voorraad eraf, schalen naar personen, bijna op erbij", () => {
  const r = recipe("Pasta", 4, [
    { name: "spaghetti", amount: 400, unit: "g" },
    { name: "tomaten", amount: 4, unit: "" },
    { name: "geraspte kaas", amount: 50, unit: "g" },
    { name: "olijfolie", amount: 0, unit: "" },
  ]);
  const inventory = [
    { name: "Kaas", location: "KOELKAST", level: "VOL" },
    { name: "Melk", location: "KOELKAST", level: "BIJNA_OP" },
  ];
  const list = buildList([{ recipe: r, persons: 2 }], inventory, ["olijfolie"], []);
  const byName = Object.fromEntries(list.map((i) => [i.name, i]));
  assert.equal(byName.Spaghetti.amount, "200 g");
  assert.equal(byName.Tomaten.amount, "2");
  assert.ok(!("Geraspte kaas" in byName), "kaas is in huis");
  assert.ok(!("Olijfolie" in byName), "altijd in huis");
  assert.equal(byName.Melk.reason, "Bijna op (koelkast)");
});

test("lijst: zelfde ingrediënt uit twee recepten wordt opgeteld", () => {
  const a = recipe("A", 4, [{ name: "kipfilet", amount: 300, unit: "g" }]);
  const b = recipe("B", 4, [{ name: "kipfilet", amount: 0.4, unit: "kg" }]);
  const list = buildList([{ recipe: a, persons: 4 }, { recipe: b, persons: 4 }], [], [], []);
  assert.equal(list.length, 1);
  assert.equal(list[0].amount, "700 g");
  assert.equal(list[0].reason, "A, B");
});

test("lijst: zelf toegevoegde en afgevinkte items blijven staan", () => {
  const existing = [
    { id: "1", name: "Wc-papier", manual: true, checked: false },
    { id: "2", name: "Oude automatische", manual: false, checked: false },
    { id: "3", name: "Brood", manual: false, checked: true },
  ];
  const list = buildList([], [], [], existing);
  assert.deepEqual(list.map((i) => i.name), ["Wc-papier", "Brood"]);
  assert.equal(listText(list), "Boodschappenlijst\n- Wc-papier");
});

test("350 recepten, uniek en compleet", () => {
  assert.equal(builtInRecipes.length, 350);
  assert.equal(new Set(builtInRecipes.map((r) => r.id)).size, 350);
  assert.equal(new Set(builtInRecipes.map((r) => r.name.toLowerCase())).size, 350);
  for (const r of builtInRecipes) {
    assert.ok(r.ingredients.length >= 2 && r.steps.length >= 1 && r.minutes > 0, r.name);
    for (const t of r.tags) assert.ok(t in TAGS, `${r.name}: ${t}`);
  }
});

test("geen varkensvlees", () => {
  const pork = /\b(spek|spekjes|ham|hamblokjes|varkens\w*|chorizo|salami|rookworst|speklap\w*|karbonade|ribbetjes|pancetta|prosciutto|bacon|ontbijtspek|schnitzel|slavink|frikandel|braadworst|cervelaat|metworst)\b/i;
  const allowed = /(kip|kalkoen|rund|vegetarisch|vega)\w*\s*(spek|spekjes|ham|rookworst|bacon|schnitzel|braadworst|salami|chorizo)|(spek|ham|rookworst|worst)\s*(van\s*)?(kip|kalkoen|rund)|runderrookworst|kipspek|kipfilet|kalkoenham|kipham/i;
  for (const r of builtInRecipes) {
    for (const text of [r.name, ...r.ingredients.map((i) => i.name)]) {
      if (pork.test(text)) assert.ok(allowed.test(text), `${r.name}: ${text}`);
    }
  }
});

test("mix past bij het gezin", () => {
  const n = builtInRecipes.length;
  assert.ok(builtInRecipes.filter((r) => r.minutes <= 30).length / n >= 0.6);
  assert.ok(builtInRecipes.filter((r) => r.tags.includes("GEZOND") || r.tags.includes("KINDVRIENDELIJK")).length / n >= 0.7);
  for (const t of Object.keys(TAGS)) assert.ok(builtInRecipes.filter((r) => r.tags.includes(t)).length >= 10, t);
});
