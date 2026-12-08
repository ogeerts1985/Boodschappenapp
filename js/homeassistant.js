// Boodschappen op de lijst in de AH-app zetten via Home Assistant.
// Home Assistant moet de (onofficiële) integratie "HA Appie" hebben: die maakt een takenlijst
// (todo-entiteit) die gelijkloopt met de boodschappenlijst in de Albert Heijn-app.

export class HaError extends Error {}

export const DEFAULT_HA_ENTITY = "todo.ha_appie_boodschappenlijst";

function baseUrl(url) {
  return url.trim().replace(/\/+$/, "");
}

async function call(settings, path, body) {
  const url = baseUrl(settings.haUrl ?? "");
  if (!url || !settings.haToken) throw new HaError("Vul eerst bij Instellingen het adres en de token van Home Assistant in.");
  if (globalThis.location?.protocol === "https:" && url.startsWith("http:")) {
    throw new HaError("Home Assistant moet via https bereikbaar zijn (bijvoorbeeld via Home Assistant Cloud), anders blokkeert de browser de verbinding.");
  }
  let res;
  try {
    res = await fetch(url + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { Authorization: `Bearer ${settings.haToken}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new HaError("Geen verbinding met Home Assistant. Klopt het adres, en staat de app in cors_allowed_origins?");
  }
  if (res.status === 401 || res.status === 403) throw new HaError("Home Assistant weigert de token. Maak een nieuwe aan en vul hem in bij Instellingen.");
  if (res.status === 400 || res.status === 404) {
    throw new HaError(`Home Assistant kent de lijst '${settings.haEntity}' niet. Controleer de naam bij Instellingen en of HA Appie werkt.`);
  }
  if (!res.ok) throw new HaError(`Home Assistant gaf een fout (${res.status}).`);
  const text = await res.text();
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

/** Controleert adres, token en lijst; geeft het aantal producten op de AH-lijst terug. */
export async function testConnection(settings) {
  await call(settings, "/api/");
  return (await currentItems(settings)).length;
}

/** Wat er nu op de AH-lijst staat (namen). */
export async function currentItems(settings) {
  const entity = settings.haEntity || DEFAULT_HA_ENTITY;
  const res = await call(settings, "/api/services/todo/get_items?return_response", { entity_id: entity, status: ["needs_action"] });
  const items = res?.service_response?.[entity]?.items ?? [];
  return items.map((i) => i.summary).filter(Boolean);
}

/**
 * Zet de nog niet afgevinkte producten op de AH-lijst.
 * Producten die er al op staan worden overgeslagen. matches(a, b) vergelijkt namen.
 */
export async function sendToAhList(settings, items, matches) {
  const entity = settings.haEntity || DEFAULT_HA_ENTITY;
  const existing = await currentItems(settings);
  const added = [];
  const skipped = [];
  for (const item of items.filter((i) => !i.checked)) {
    if (existing.some((name) => matches(name, item.name))) {
      skipped.push(item.name);
      continue;
    }
    const description = [item.amount, item.reason].filter(Boolean).join(" · ");
    await call(settings, "/api/services/todo/add_item", { entity_id: entity, item: item.name, ...(description ? { description } : {}) });
    added.push(item.name);
    existing.push(item.name);
  }
  return { added, skipped };
}
