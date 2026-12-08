// Test de koppeling met Home Assistant (HA Appie) met nagemaakte antwoorden.
import test from "node:test";
import assert from "node:assert/strict";
import { sendToAhList, testConnection, HaError } from "../js/homeassistant.js";
import { matches } from "../js/logic.js";

const settings = { haUrl: "https://ha.example.com/", haToken: "tok", haEntity: "todo.ha_appie_boodschappenlijst" };

function mockHa(onList = ["AH Halfvolle melk"], status = 200) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init, body: init.body ? JSON.parse(init.body) : null });
    if (status !== 200) return new Response("", { status });
    if (url.endsWith("/api/")) return new Response(JSON.stringify({ message: "API running." }));
    if (url.includes("todo/get_items")) {
      return new Response(JSON.stringify({ changed_states: [], service_response: {
        "todo.ha_appie_boodschappenlijst": { items: onList.map((summary) => ({ summary, status: "needs_action" })) } } }));
    }
    return new Response("[]");
  };
  return calls;
}

test("zet nieuwe producten op de AH-lijst en slaat dubbele over", async () => {
  const calls = mockHa();
  const items = [
    { name: "Melk", amount: "", reason: "Bijna op (koelkast)", checked: false },
    { name: "Kipreepjes", amount: "500 g", reason: "Fajitas", checked: false },
    { name: "Brood", amount: "", reason: "", checked: true },
  ];
  const { added, skipped } = await sendToAhList(settings, items, matches);
  assert.deepEqual(added, ["Kipreepjes"]);
  assert.deepEqual(skipped, ["Melk"]);
  const add = calls.find((c) => c.url.endsWith("/api/services/todo/add_item"));
  assert.equal(add.url, "https://ha.example.com/api/services/todo/add_item");
  assert.equal(add.init.headers.Authorization, "Bearer tok");
  assert.deepEqual(add.body, { entity_id: "todo.ha_appie_boodschappenlijst", item: "Kipreepjes", description: "500 g · Fajitas" });
});

test("verbinding testen telt de producten", async () => {
  mockHa(["AH Courgette", "Kaas"]);
  assert.equal(await testConnection(settings), 2);
});

test("duidelijke foutmeldingen", async () => {
  mockHa([], 401);
  await assert.rejects(testConnection(settings), (e) => e instanceof HaError && /token/.test(e.message));
  mockHa([], 400);
  await assert.rejects(testConnection(settings), /kent de lijst/);
  await assert.rejects(testConnection({ ...settings, haToken: "" }), /Vul eerst/);
  globalThis.fetch = async () => { throw new TypeError("Failed to fetch"); };
  await assert.rejects(testConnection(settings), /cors_allowed_origins/);
});
