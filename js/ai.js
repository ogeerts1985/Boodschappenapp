// Foto's herkennen en recepten bedenken met Claude (Anthropic) of Gemini (Google).
// De API-sleutels staan alleen in deze browser (localStorage) en gaan rechtstreeks naar de AI-dienst.

import Anthropic from "../vendor/anthropic.mjs";
import { newId, LOCATIONS } from "./logic.js";
import { TAGS } from "./store.js";

export class AiError extends Error {}

const LEVEL_KEYS = ["VOL", "HALF", "BIJNA_OP"];

function scanPrompt(location) {
  return `Dit is een foto van mijn ${LOCATIONS[location].toLowerCase()}. Noem elk levensmiddel of product dat je ziet,
met een korte Nederlandse productnaam zoals je die in de supermarkt zou zoeken (bv. "Halfvolle melk",
"Geraspte kaas", "Kipfilet", "Doperwten"). Schat per product hoe vol het nog is:
VOL = genoeg voor de komende dagen, HALF = ongeveer de helft, BIJNA_OP = (bijna) leeg of nog maar een restje.
Zet bij quantity een korte schatting van wat er nog is (bv. "1/2 pak", "3 stuks"), of laat het leeg.
Noem alleen wat je echt ziet; gok niet naar producten die niet zichtbaar zijn.
Antwoord alleen met JSON volgens het schema.`;
}

function recipePrompt({ inventory, wishes, maxMinutes, persons, extra }) {
  const lines = [
    `Bedenk 4 gevarieerde avondmaaltijden (Nederlands/Belgisch gezin) voor ${persons} personen.`,
    "Gebruik zoveel mogelijk wat er al in huis is, zodat er weinig gekocht hoeft te worden.",
    `In huis: ${inventory.length ? inventory.join(", ") : "(onbekend)"}.`,
  ];
  if (wishes.length) lines.push(`Thema's: ${wishes.map((t) => TAGS[t]).join(", ")}.`);
  lines.push(`Maximale bereidingstijd: ${maxMinutes} minuten.`);
  if (extra.trim()) lines.push(`Wensen van het gezin (altijd aanhouden): ${extra.trim()}`);
  lines.push(
    `Geef ingrediënten met hoeveelheid voor ${persons} personen, met eenheden als g, ml, stuk, el, tl, blik, pak of leeg.`,
    "Gebruik Nederlandse productnamen zoals in de supermarkt. Stappen kort en duidelijk.",
    `Kies tags alleen uit: ${Object.keys(TAGS).join(", ")}.`,
    "Antwoord alleen met JSON volgens het schema.",
  );
  return lines.join("\n");
}

// JSON-schema's. Claude wil additionalProperties: false; Gemini kent dat veld niet en krijgt propertyOrdering.
function obj(strict, props) {
  const keys = Object.keys(props);
  return { type: "object", properties: props, required: keys,
    ...(strict ? { additionalProperties: false } : { propertyOrdering: keys }) };
}

function scanSchema(strict) {
  return obj(strict, {
    items: { type: "array", items: obj(strict, {
      name: { type: "string" },
      level: { type: "string", enum: LEVEL_KEYS },
      quantity: { type: "string" },
    }) },
  });
}

function recipeSchema(strict) {
  return obj(strict, {
    recipes: { type: "array", items: obj(strict, {
      name: { type: "string" },
      minutes: { type: "integer" },
      servings: { type: "integer" },
      tags: { type: "array", items: { type: "string", enum: Object.keys(TAGS) } },
      ingredients: { type: "array", items: obj(strict, {
        name: { type: "string" }, amount: { type: "number" }, unit: { type: "string" },
      }) },
      steps: { type: "array", items: { type: "string" } },
    }) },
  });
}

function parseJson(text) {
  try {
    return JSON.parse(text.trim().replace(/^```(?:json)?/, "").replace(/```$/, "").trim());
  } catch {
    throw new AiError("Het antwoord van de AI was niet te lezen. Probeer het opnieuw.");
  }
}

function toItems(text) {
  const items = parseJson(text).items;
  if (!Array.isArray(items)) throw new AiError("Het antwoord van de AI was niet te lezen. Probeer het opnieuw.");
  return items.filter((i) => i?.name).map((i) => ({
    name: String(i.name), level: LEVEL_KEYS.includes(i.level) ? i.level : "VOL", quantity: i.quantity ?? "",
  }));
}

function toRecipes(text) {
  const list = parseJson(text).recipes;
  if (!Array.isArray(list)) throw new AiError("Het antwoord van de AI was niet te lezen. Probeer het opnieuw.");
  return list.map((r) => ({
    id: "ai-" + newId(),
    name: String(r.name),
    minutes: Number(r.minutes) || 30,
    servings: Math.max(1, Number(r.servings) || 4),
    tags: (r.tags ?? []).filter((t) => t in TAGS),
    ingredients: (r.ingredients ?? []).map((i) => ({ name: String(i.name), amount: Number(i.amount) || 0, unit: i.unit ?? "" })),
    steps: (r.steps ?? []).map(String),
    aiGenerated: true,
  }));
}

// ---------------- Claude ----------------

class ClaudeProvider {
  constructor(apiKey) {
    this.apiKey = apiKey;
  }

  async ask(content, schema, effort) {
    if (!this.apiKey) throw new AiError("Vul eerst je Claude API-sleutel in bij Instellingen.");
    const client = new Anthropic({ apiKey: this.apiKey, dangerouslyAllowBrowser: true });
    let response;
    try {
      response = await client.beta.messages.create({
        model: "claude-opus-5-5",
        max_tokens: 16000,
        // Weigert het model een verzoek, dan probeert de API het automatisch met een ander model.
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort, format: { type: "json_schema", schema } },
        messages: [{ role: "user", content }],
      });
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError) throw new AiError("De Claude API-sleutel klopt niet. Controleer hem bij Instellingen.");
      if (e instanceof Anthropic.PermissionDeniedError) throw new AiError("Deze Claude API-sleutel heeft geen toegang. Controleer hem bij Instellingen.");
      if (e instanceof Anthropic.RateLimitError) throw new AiError("Even te veel verzoeken. Probeer het over een minuutje opnieuw.");
      if (e instanceof Anthropic.APIConnectionError) throw new AiError("Geen verbinding met Claude. Controleer je internet.");
      if (e instanceof Anthropic.APIError) throw new AiError(`Claude gaf een fout (${e.status ?? "?"}). Probeer het later opnieuw.`);
      throw e;
    }
    if (response.stop_reason === "refusal") throw new AiError("Claude kon deze vraag niet beantwoorden.");
    if (response.stop_reason === "max_tokens") throw new AiError("Het antwoord was te lang. Probeer een kleinere foto of minder wensen.");
    const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("");
    if (!text.trim()) throw new AiError("Claude gaf een leeg antwoord.");
    return text;
  }

  async scanPhoto(base64Jpeg, location) {
    const content = [
      { type: "image", source: { type: "base64", media_type: "image/jpeg", data: base64Jpeg } },
      { type: "text", text: scanPrompt(location) },
    ];
    return toItems(await this.ask(content, scanSchema(true), "low"));
  }

  async suggestRecipes(opts) {
    return toRecipes(await this.ask([{ type: "text", text: recipePrompt(opts) }], recipeSchema(true), "medium"));
  }
}

// ---------------- Gemini ----------------

export const DEFAULT_GEMINI_MODEL = "gemini-flash-latest";
const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta";

class GeminiProvider {
  constructor(apiKey, model, onModelChanged) {
    this.apiKey = apiKey;
    this.model = (model || DEFAULT_GEMINI_MODEL).replace(/^models\//, "");
    this.onModelChanged = onModelChanged;
  }

  async post(model, body) {
    try {
      const res = await fetch(`${GEMINI_BASE}/models/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": this.apiKey },
        body: JSON.stringify(body),
      });
      return { status: res.status, text: await res.text() };
    } catch {
      throw new AiError("Geen verbinding met Gemini. Controleer je internet.");
    }
  }

  /** Nieuwste stabiele Flash-model dat generateContent ondersteunt. */
  async newestFlashModel() {
    try {
      const res = await fetch(`${GEMINI_BASE}/models?pageSize=200`, { headers: { "x-goog-api-key": this.apiKey } });
      if (!res.ok) return null;
      const skip = ["preview", "exp", "lite", "image", "tts", "live", "audio", "thinking", "8b"];
      const version = (n) => Number(/gemini-(\d+(?:\.\d+)?)/.exec(n)?.[1] ?? 0);
      const names = ((await res.json()).models ?? [])
        .filter((m) => (m.supportedGenerationMethods ?? []).includes("generateContent"))
        .map((m) => m.name.replace(/^models\//, ""))
        .filter((n) => n.startsWith("gemini-") && n.includes("flash") && !skip.some((s) => n.includes(s)));
      names.sort((a, b) => version(a) - version(b) || (a.endsWith("latest") ? -1 : 0) - (b.endsWith("latest") ? -1 : 0));
      return names.at(-1) ?? null;
    } catch {
      return null;
    }
  }

  async generate(parts, schema) {
    if (!this.apiKey) throw new AiError("Vul eerst je Gemini API-sleutel in bij Instellingen.");
    const body = {
      contents: [{ role: "user", parts }],
      generationConfig: { responseMimeType: "application/json", responseSchema: schema },
    };
    let { status, text } = await this.post(this.model, body);
    if (status === 404) {
      const replacement = await this.newestFlashModel();
      if (!replacement) throw new AiError(`Het Gemini-model '${this.model}' bestaat niet meer en er is geen vervanger gevonden.`);
      this.model = replacement;
      this.onModelChanged?.(replacement);
      ({ status, text } = await this.post(replacement, body));
    }
    if (status === 400) {
      throw new AiError(/API_KEY_INVALID|API key not valid/.test(text)
        ? "De Gemini API-sleutel klopt niet. Controleer hem bij Instellingen."
        : "Gemini kon het verzoek niet verwerken. Probeer het opnieuw.");
    }
    if (status === 401 || status === 403) throw new AiError("Geen toegang tot Gemini met deze sleutel. Controleer hem bij Instellingen.");
    if (status === 429) throw new AiError("Even te veel verzoeken (of je gratis Gemini-tegoed is op). Probeer het later opnieuw.");
    if (status !== 200) throw new AiError(`Gemini gaf een fout (${status}). Probeer het later opnieuw.`);

    let root;
    try { root = JSON.parse(text); } catch { throw new AiError("Het antwoord van Gemini was niet te lezen."); }
    if (root.promptFeedback?.blockReason) throw new AiError("Gemini kon deze vraag niet beantwoorden.");
    const candidate = root.candidates?.[0];
    if (!candidate) throw new AiError("Gemini gaf een leeg antwoord.");
    if (["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "RECITATION"].includes(candidate.finishReason)) {
      throw new AiError("Gemini kon deze vraag niet beantwoorden.");
    }
    if (candidate.finishReason === "MAX_TOKENS") throw new AiError("Het antwoord was te lang. Probeer een kleinere foto of minder wensen.");
    const out = (candidate.content?.parts ?? []).filter((p) => !p.thought && p.text).map((p) => p.text).join("");
    if (!out.trim()) throw new AiError("Gemini gaf een leeg antwoord.");
    return out;
  }

  async scanPhoto(base64Jpeg, location) {
    const parts = [{ inlineData: { mimeType: "image/jpeg", data: base64Jpeg } }, { text: scanPrompt(location) }];
    return toItems(await this.generate(parts, scanSchema(false)));
  }

  async suggestRecipes(opts) {
    return toRecipes(await this.generate([{ text: recipePrompt(opts) }], recipeSchema(false)));
  }
}

export function aiFor(settings, onGeminiModelChanged) {
  return settings.ai === "GEMINI"
    ? new GeminiProvider(settings.geminiApiKey, settings.geminiModel, onGeminiModelChanged)
    : new ClaudeProvider(settings.apiKey);
}

export const aiName = (settings) => (settings.ai === "GEMINI" ? "Gemini" : "Claude");

/** Zoekt de productnaam bij een barcode op in Open Food Facts. */
export async function productForBarcode(code) {
  if (!/^\d+$/.test(code)) return null;
  try {
    const res = await fetch(`https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=product_name_nl,product_name,generic_name_nl,brands`);
    if (!res.ok) return null;
    const p = (await res.json()).product;
    if (!p) return null;
    const name = [p.product_name_nl, p.generic_name_nl, p.product_name].find((s) => s?.trim());
    if (!name) return null;
    const brand = p.brands?.split(",")[0]?.trim();
    return brand && !name.toLowerCase().includes(brand.toLowerCase()) ? `${name} (${brand})` : name;
  } catch {
    return null;
  }
}
