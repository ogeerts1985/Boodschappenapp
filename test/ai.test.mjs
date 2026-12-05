// Test de AI-koppelingen met nagemaakte antwoorden (er gaat niets naar het internet).
import test from "node:test";
import assert from "node:assert/strict";
import { aiFor, AiError } from "../js/ai.js";

function mockFetch(handler) {
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const req = new Request(input, init);
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ url: req.url, headers: req.headers, body, method: req.method });
    const [status, json] = handler(req.url, body, calls.length);
    return new Response(JSON.stringify(json), { status, headers: { "content-type": "application/json" } });
  };
  return calls;
}

const claudeMessage = (text, stop_reason = "end_turn") => ({
  id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-5",
  content: [{ type: "text", text }], stop_reason, stop_details: null,
  usage: { input_tokens: 10, output_tokens: 10 },
});

test("Claude: foto-scan stuurt beeld, schema en fallback mee", async () => {
  const calls = mockFetch(() => [200, claudeMessage(JSON.stringify({ items: [{ name: "Melk", level: "BIJNA_OP", quantity: "1/2 pak" }] }))]);
  const items = await aiFor({ ai: "CLAUDE", apiKey: "sk-test" }).scanPhoto("QUJD", "KOELKAST");
  assert.deepEqual(items, [{ name: "Melk", level: "BIJNA_OP", quantity: "1/2 pak" }]);
  const { url, headers, body } = calls[0];
  assert.match(url, /\/v1\/messages/);
  assert.ok([headers.get("x-api-key"), headers.get("authorization")].some((v) => v?.includes("sk-test")));
  assert.equal(headers.get("anthropic-dangerous-direct-browser-access"), "true");
  assert.match(headers.get("anthropic-beta"), /server-side-fallback-2026-07-01/);
  assert.equal(body.model, "claude-opus-5-5");
  assert.equal(body.fallbacks, "default");
  assert.equal(body.output_config.effort, "low");
  assert.equal(body.output_config.format.type, "json_schema");
  assert.equal(body.output_config.format.schema.additionalProperties, false);
  assert.equal(body.messages[0].content[0].source.data, "QUJD");
});

test("Claude: recepten worden ingelezen", async () => {
  const recipe = { name: "Kip met rijst", minutes: 25, servings: 4, tags: ["GEZOND", "ONBEKEND"], ingredients: [{ name: "kipfilet", amount: 400, unit: "g" }], steps: ["Bak de kip."] };
  mockFetch(() => [200, claudeMessage(JSON.stringify({ recipes: [recipe] }))]);
  const [r] = await aiFor({ ai: "CLAUDE", apiKey: "sk-test" }).suggestRecipes({ inventory: ["Kipfilet"], wishes: ["GEZOND"], maxMinutes: 30, persons: 4, extra: "Geen varkensvlees" });
  assert.equal(r.name, "Kip met rijst");
  assert.deepEqual(r.tags, ["GEZOND"]);
  assert.ok(r.aiGenerated && r.id.startsWith("ai-"));
});

test("Claude: foute sleutel en weigering geven een duidelijke melding", async () => {
  mockFetch(() => [401, { type: "error", error: { type: "authentication_error", message: "invalid x-api-key" } }]);
  await assert.rejects(aiFor({ ai: "CLAUDE", apiKey: "fout" }).scanPhoto("QUJD", "KOELKAST"), (e) => e instanceof AiError && /sleutel klopt niet/.test(e.message));
  mockFetch(() => [200, claudeMessage("", "refusal")]);
  await assert.rejects(aiFor({ ai: "CLAUDE", apiKey: "sk" }).scanPhoto("QUJD", "KOELKAST"), /kon deze vraag niet beantwoorden/);
  await assert.rejects(aiFor({ ai: "CLAUDE", apiKey: "" }).scanPhoto("QUJD", "KOELKAST"), /Vul eerst/);
});

const geminiReply = (obj) => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] }, finishReason: "STOP" }] });

test("Gemini: foto-scan met schema zonder additionalProperties", async () => {
  const calls = mockFetch(() => [200, geminiReply({ items: [{ name: "Kaas", level: "VOL", quantity: "" }] })]);
  const items = await aiFor({ ai: "GEMINI", geminiApiKey: "AIza-test", geminiModel: "gemini-flash-latest" }).scanPhoto("QUJD", "DIEPVRIES");
  assert.equal(items[0].name, "Kaas");
  const { url, headers, body } = calls[0];
  assert.match(url, /models\/gemini-flash-latest:generateContent$/);
  assert.equal(headers.get("x-goog-api-key"), "AIza-test");
  assert.equal(body.generationConfig.responseMimeType, "application/json");
  assert.ok(!JSON.stringify(body.generationConfig.responseSchema).includes("additionalProperties"));
  assert.equal(body.contents[0].parts[0].inlineData.data, "QUJD");
});

test("Gemini: onbekend model -> nieuwste stabiele Flash-model", async () => {
  let changed = null;
  const calls = mockFetch((url) => {
    if (url.includes("oud-model")) return [404, { error: { code: 404 } }];
    if (url.includes("/models?")) {
      return [200, { models: [
        { name: "models/gemini-2.5-flash", supportedGenerationMethods: ["generateContent"] },
        { name: "models/gemini-9.5-flash", supportedGenerationMethods: ["generateContent"] },
        { name: "models/gemini-10.0-flash-preview", supportedGenerationMethods: ["generateContent"] },
        { name: "models/gemini-9.5-flash-lite", supportedGenerationMethods: ["generateContent"] },
      ] }];
    }
    return [200, geminiReply({ items: [] })];
  });
  await aiFor({ ai: "GEMINI", geminiApiKey: "k", geminiModel: "oud-model" }, (m) => { changed = m; }).scanPhoto("QUJD", "KOELKAST");
  assert.equal(changed, "gemini-9.5-flash");
  assert.match(calls.at(-1).url, /gemini-9\.5-flash:generateContent$/);
});

test("Gemini: foutmeldingen", async () => {
  mockFetch(() => [400, { error: { status: "INVALID_ARGUMENT", details: [{ reason: "API_KEY_INVALID" }] } }]);
  await assert.rejects(aiFor({ ai: "GEMINI", geminiApiKey: "k" }).scanPhoto("QUJD", "KOELKAST"), /sleutel klopt niet/);
  mockFetch(() => [429, {}]);
  await assert.rejects(aiFor({ ai: "GEMINI", geminiApiKey: "k" }).scanPhoto("QUJD", "KOELKAST"), /te veel verzoeken/);
  mockFetch(() => [200, { promptFeedback: { blockReason: "SAFETY" } }]);
  await assert.rejects(aiFor({ ai: "GEMINI", geminiApiKey: "k" }).scanPhoto("QUJD", "KOELKAST"), /niet beantwoorden/);
});
