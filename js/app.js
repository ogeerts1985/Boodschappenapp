// De schermen van de web-app: Voorraad, Recepten, Lijst en Instellingen, plus Scannen.

import {
  newId, matches, buildList, listText, haveCount, LOCATIONS, LEVELS,
} from "./logic.js";
import { TAGS, STORES, DEFAULT_STAPLES, DEFAULT_PANTRY, load, save, allRecipes } from "./store.js";
import { aiFor, aiName, AiError, productForBarcode, DEFAULT_GEMINI_MODEL } from "./ai.js";
import { sendToAhList, testConnection, HaError, DEFAULT_HA_ENTITY } from "./homeassistant.js";

let data = load();
const ui = {
  tab: location.hash.slice(1) || "voorraad",
  invLocation: "KOELKAST",
  query: "",
  tags: new Set(),
  maxMinutes: 0, // 0 = geen limiet
  onlyFav: false,
  onlyPlanned: false,
  aiRecipes: [],
};

// ---------------- Hulpfuncties ----------------

/** Maakt een element: h("div.card", {onclick}, kind, "tekst"). Tekst gaat altijd via textContent. */
function h(tag, attrs, ...children) {
  const [name, ...classes] = tag.split(".");
  const el = document.createElement(name);
  if (classes.length) el.className = classes.join(" ");
  if (attrs && (typeof attrs !== "object" || attrs instanceof Node || Array.isArray(attrs))) {
    children.unshift(attrs);
    attrs = null;
  }
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "value") el.value = v;
    else if (k === "checked") el.checked = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

function commit(change) {
  change(data);
  save(data);
  render();
}

let toastTimer;
function toast(msg) {
  const t = document.getElementById("toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 3200);
}

function openSheet(...content) {
  const overlay = document.getElementById("overlay");
  const backdrop = h("div.backdrop", { role: "dialog", "aria-modal": "true" }, h("div.sheet", content));
  backdrop.addEventListener("click", (e) => { if (e.target === backdrop) close(); });
  const onKey = (e) => { if (e.key === "Escape") close(); };
  document.addEventListener("keydown", onKey);
  function close() {
    backdrop.remove();
    document.removeEventListener("keydown", onKey);
  }
  overlay.append(backdrop);
  backdrop.querySelector("input,button,select,textarea")?.focus({ preventScroll: true });
  return close;
}

async function withBusy(message, task) {
  const close = openSheet(h("div.busy", h("div.spinner"), h("div", message)));
  try {
    return await task();
  } catch (e) {
    const known = e instanceof AiError || e instanceof HaError;
    toast(known ? e.message : "Er ging iets mis. Probeer het opnieuw.");
    if (!known) console.error(e);
    return null;
  } finally {
    close();
  }
}

function stepper(value, min, max, onChange) {
  const out = h("output", value);
  const set = (v) => { value = Math.min(max, Math.max(min, v)); out.textContent = value; onChange(value); };
  return h("span.stepper",
    h("button", { type: "button", "aria-label": "Minder", onclick: () => set(value - 1) }, "−"),
    out,
    h("button", { type: "button", "aria-label": "Meer", onclick: () => set(value + 1) }, "+"));
}

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const fmtAmount = (n) => (Number.isInteger(n) ? n : Math.round(n * 10) / 10).toString().replace(".", ",");

function ingredientText(ing, factor = 1) {
  if (!ing.amount) return ing.name;
  return `${fmtAmount(ing.amount * factor)} ${ing.unit ? ing.unit + " " : ""}${ing.name}`;
}

function inStockNames() {
  return data.inventory.filter((i) => i.level !== "BIJNA_OP");
}

// ---------------- Winkel openen ----------------

const STORE_APP = {
  ALBERT_HEIJN: { pkg: "com.icemobile.albertheijn", web: "https://www.ah.nl/producten" },
  // Collect&Go is in 2024 opgegaan in de Xtra-app van Colruyt.
  COLRUYT: { pkg: "be.colruyt.xtra", web: "https://www.collectandgo.be" },
};

const isAndroid = /Android/i.test(navigator.userAgent);

function openStore() {
  const s = STORE_APP[data.settings.store];
  if (isAndroid) {
    // Opent de winkel-app; is die er niet, dan de website.
    location.href = `intent:#Intent;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;package=${s.pkg};S.browser_fallback_url=${encodeURIComponent(s.web)};end`;
  } else {
    window.open(s.web, "_blank", "noopener");
  }
}

async function copy(text, msg = "Gekopieerd") {
  try {
    await navigator.clipboard.writeText(text);
    toast(msg);
    return true;
  } catch {
    toast("Kopiëren lukte niet");
    return false;
  }
}

async function searchItem(item) {
  await copy(item.name, `"${item.name}" gekopieerd: plak het in het zoekveld`);
  if (data.settings.store === "ALBERT_HEIJN") {
    window.open(`https://www.ah.nl/zoeken?query=${encodeURIComponent(item.name)}`, "_blank", "noopener");
  } else {
    openStore();
  }
}

async function shareList() {
  const text = listText(data.shopping);
  if (navigator.share) {
    try {
      await navigator.share({ title: "Boodschappenlijst", text });
      return;
    } catch (e) {
      if (e.name === "AbortError") return;
    }
  }
  copy(text, "Lijst gekopieerd");
}

// ---------------- Acties ----------------

function addInventory(name, location, level = "VOL", quantity = "", barcode = null) {
  name = name.trim();
  if (!name) return;
  commit((d) => {
    const existing = d.inventory.find((i) => i.location === location && (barcode ? i.barcode === barcode : matches(i.name, name)));
    if (existing) {
      Object.assign(existing, { level, quantity: quantity || existing.quantity, updatedAt: Date.now() });
    } else {
      d.inventory.push({ id: newId(), name: cap(name), location, level, quantity, barcode, updatedAt: Date.now() });
    }
  });
}

function addShopping(name) {
  name = name.trim();
  if (!name) return;
  if (data.shopping.some((i) => !i.checked && matches(i.name, name))) {
    toast(`${cap(name)} staat al op de lijst`);
    return;
  }
  commit((d) => d.shopping.push({ id: newId(), name: cap(name), amount: "", reason: "", checked: false, manual: true }));
  toast(`${cap(name)} toegevoegd`);
}

function setPlanned(recipe, persons) {
  commit((d) => {
    d.planned = d.planned.filter((p) => p.recipeId !== recipe.id);
    if (persons > 0) {
      if (recipe.aiGenerated && !d.customRecipes.some((r) => r.id === recipe.id)) d.customRecipes.push(recipe);
      d.planned.push({ recipeId: recipe.id, persons });
    }
  });
}

function makeList() {
  const recipes = allRecipes(data);
  const planned = data.planned
    .map((p) => ({ recipe: recipes.find((r) => r.id === p.recipeId), persons: p.persons }))
    .filter((p) => p.recipe);
  commit((d) => {
    d.shopping = buildList(planned, d.inventory, d.settings.pantryBasics, d.shopping);
  });
  toast(planned.length ? "Lijst bijgewerkt" : "Lijst bijgewerkt met wat bijna op is");
}

function finishShopping() {
  const bought = data.shopping.filter((i) => i.checked);
  if (!bought.length) {
    toast("Vink eerst af wat je gekocht hebt");
    return;
  }
  commit((d) => {
    for (const item of bought) {
      for (const inv of d.inventory) if (matches(inv.name, item.name)) { inv.level = "VOL"; inv.updatedAt = Date.now(); }
    }
    d.shopping = d.shopping.filter((i) => !i.checked);
  });
  toast(`${bought.length} producten afgerond, voorraad bijgewerkt`);
}

// ---------------- Voorraad ----------------

function renderInventory(main) {
  const counts = Object.fromEntries(Object.keys(LOCATIONS).map((l) => [l, data.inventory.filter((i) => i.location === l).length]));
  main.append(h("div.tabs", { role: "tablist" }, Object.entries(LOCATIONS).map(([key, label]) =>
    h("button", {
      role: "tab", "aria-selected": String(ui.invLocation === key),
      onclick: () => { ui.invLocation = key; render(); },
    }, `${label} (${counts[key]})`))));

  const input = h("input", { type: "text", placeholder: `Toevoegen aan ${LOCATIONS[ui.invLocation].toLowerCase()}…`, enterkeyhint: "done", "aria-label": "Product toevoegen" });
  const add = () => { addInventory(input.value, ui.invLocation); };
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") add(); });
  main.append(h("div.row", h("div.grow", input), h("button.btn", { onclick: add }, "Voeg toe")));

  const items = data.inventory.filter((i) => i.location === ui.invLocation)
    .sort((a, b) => ["BIJNA_OP", "HALF", "VOL"].indexOf(a.level) - ["BIJNA_OP", "HALF", "VOL"].indexOf(b.level) || a.name.localeCompare(b.name));
  if (!items.length) {
    main.append(h("p.empty", "Nog niets hier. Scan je ", LOCATIONS[ui.invLocation].toLowerCase(), " met de knop rechtsonder, of typ hierboven een product."));
  }
  for (const item of items) {
    main.append(h("div.card.row",
      h("div.grow", h("div", item.name), item.quantity ? h("div.muted.small", item.quantity) : null),
      h("div.levels", { role: "group", "aria-label": "Hoe vol" }, Object.entries(LEVELS).map(([key, label]) =>
        h(`button.${key}`, {
          "aria-pressed": String(item.level === key),
          onclick: () => commit((d) => { const it = d.inventory.find((x) => x.id === item.id); it.level = key; it.updatedAt = Date.now(); }),
        }, label))),
      h("button.iconbtn", {
        "aria-label": `${item.name} verwijderen`,
        onclick: () => commit((d) => { d.inventory = d.inventory.filter((x) => x.id !== item.id); }),
      }, "🗑")));
  }
  const low = data.inventory.filter((i) => i.level === "BIJNA_OP").length;
  if (low) main.append(h("p.muted.center", `${low} product(en) bijna op: die komen vanzelf op de lijst bij "Maak lijst".`));
  main.append(h("button.fab", { onclick: () => openScanner() }, "📷 Scannen"));
}

// ---------------- Scannen ----------------

function openScanner() {
  let mode = "foto";
  let location = ui.invLocation;
  let stream = null;
  let detectTimer = null;
  let lastCode = "";
  let lastTime = 0;
  const hasDetector = "BarcodeDetector" in window;

  const video = h("video", { autoplay: true, playsinline: true, muted: true });
  const view = h("div.view");
  const hint = h("div.hint");
  const controls = h("div.controls");
  const fileInput = h("input", { type: "file", accept: "image/*", capture: "environment", hidden: true });
  const root = h("div.scan", { role: "dialog", "aria-label": "Scannen" },
    h("div.bar",
      h("button.iconbtn", { "aria-label": "Sluiten", onclick: () => close() }, "✕"),
      h("strong.grow", "Scannen")),
    view, controls, fileInput);
  document.getElementById("overlay").append(root);

  function stopDetect() { clearInterval(detectTimer); detectTimer = null; }
  function close() {
    stopDetect();
    stream?.getTracks().forEach((t) => t.stop());
    root.remove();
  }

  async function startCamera() {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
      video.srcObject = stream;
      await video.play().catch(() => {});
    } catch {
      stream = null;
    }
    draw();
  }

  function draw() {
    view.replaceChildren();
    controls.replaceChildren();
    stopDetect();
    if (stream) view.append(video);
    else view.append(h("div.nocam", h("p", "De camera is niet beschikbaar (geen toestemming, of de pagina is niet via https geopend)."),
      mode === "foto" ? h("p", "Je kunt wel een foto kiezen of maken met de knop hieronder.") : null));

    controls.append(h("div.chips", Object.entries(LOCATIONS).map(([key, label]) =>
      h("button.chip", { "aria-pressed": String(location === key), onclick: () => { location = key; draw(); } }, label))));
    controls.append(h("div.chips",
      h("button.chip", { "aria-pressed": String(mode === "foto"), onclick: () => { mode = "foto"; draw(); } }, `📸 Foto (AI)`),
      h("button.chip", { "aria-pressed": String(mode === "barcode"), onclick: () => { mode = "barcode"; draw(); } }, "▥ Barcode")));

    if (mode === "foto") {
      hint.textContent = `Maak een foto van je ${LOCATIONS[location].toLowerCase()}. ${aiName(data.settings)} herkent de producten.`;
      if (stream) view.append(hint);
      controls.append(h("div.row", { style: "justify-content:center;gap:24px" },
        stream ? h("button.shutter", { "aria-label": "Foto maken", onclick: () => captureVideo() }) : null,
        h("button.btn.secondary", { onclick: () => fileInput.click() }, stream ? "Foto kiezen" : "Foto maken of kiezen")));
    } else {
      if (stream) view.append(h("div.frame"));
      if (stream && hasDetector) {
        hint.textContent = "Richt de camera op een barcode.";
        view.append(hint);
        startDetect();
      } else if (stream) {
        hint.textContent = "Deze browser kan geen barcodes lezen. Typ de cijfers hieronder.";
        view.append(hint);
      }
      const codeInput = h("input", { type: "text", inputmode: "numeric", placeholder: "Barcode (cijfers)", "aria-label": "Barcode" });
      const go = () => { const c = codeInput.value.trim(); if (c) { codeInput.value = ""; onBarcode(c); } };
      codeInput.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
      controls.append(h("div.row", h("div.grow", codeInput), h("button.btn", { onclick: go }, "Zoek")));
    }
  }

  async function startDetect() {
    let detector;
    try {
      detector = new BarcodeDetector({ formats: ["ean_13", "ean_8", "upc_a", "upc_e"] });
    } catch {
      return;
    }
    detectTimer = setInterval(async () => {
      if (video.readyState < 2) return;
      try {
        const codes = await detector.detect(video);
        const code = codes[0]?.rawValue;
        if (code && (code !== lastCode || Date.now() - lastTime > 4000)) {
          lastCode = code;
          lastTime = Date.now();
          onBarcode(code);
        }
      } catch { /* volgende poging */ }
    }, 400);
  }

  async function onBarcode(code) {
    navigator.vibrate?.(60);
    const known = data.inventory.find((i) => i.barcode === code);
    const name = known?.name ?? (await productForBarcode(code));
    if (name) {
      addInventory(name, location, "VOL", "", code);
      toast(`${name}: ${known ? "weer op genoeg" : `toegevoegd aan ${LOCATIONS[location].toLowerCase()}`}`);
    } else {
      stopDetect();
      const input = h("input", { type: "text", placeholder: "Productnaam" });
      const closeSheet = openSheet(h("h2", "Onbekende barcode"), h("p.muted", `Barcode ${code} staat niet in Open Food Facts. Hoe heet het product?`), input,
        h("div.actions",
          h("button.btn.outline", { onclick: () => { closeSheet(); draw(); } }, "Overslaan"),
          h("button.btn", { onclick: () => { addInventory(input.value, location, "VOL", "", code); closeSheet(); draw(); } }, "Opslaan")));
    }
  }

  function captureVideo() {
    const canvas = document.createElement("canvas");
    scaleInto(canvas, video, video.videoWidth, video.videoHeight);
    analyse(canvas);
  }

  fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (!file) return;
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      scaleInto(canvas, img, img.naturalWidth, img.naturalHeight);
      URL.revokeObjectURL(img.src);
      analyse(canvas);
    };
    img.src = URL.createObjectURL(file);
  });

  async function analyse(canvas) {
    const base64 = canvas.toDataURL("image/jpeg", 0.85).split(",")[1];
    const ai = aiFor(data.settings, (m) => commit((d) => { d.settings.geminiModel = m; }));
    const items = await withBusy(`${aiName(data.settings)} bekijkt je ${LOCATIONS[location].toLowerCase()}…`, () => ai.scanPhoto(base64, location));
    if (!items) return;
    if (!items.length) {
      toast("Geen producten gevonden. Probeer een scherpere foto met meer licht.");
      return;
    }
    review(items);
  }

  function review(items) {
    let replace = false;
    const rows = items.map((it) => {
      const row = { keep: true, name: it.name, level: it.level, quantity: it.quantity };
      const levelSel = h("select", { "aria-label": "Hoe vol", onchange: (e) => { row.level = e.target.value; } },
        Object.entries(LEVELS).map(([k, l]) => h("option", { value: k, selected: k === it.level }, l)));
      row.el = h("div.row", { style: "margin:6px 0" },
        h("input.check", { type: "checkbox", checked: true, "aria-label": "Bewaren", onchange: (e) => { row.keep = e.target.checked; } }),
        h("div.grow", h("input", { type: "text", value: it.name, "aria-label": "Productnaam", oninput: (e) => { row.name = e.target.value; } })),
        h("div", { style: "width:110px" }, levelSel));
      return row;
    });
    const closeSheet = openSheet(
      h("h2", `${items.length} producten gevonden`),
      h("p.muted", "Pas namen aan of vink uit wat niet klopt."),
      rows.map((r) => r.el),
      h("label.row", { style: "margin-top:10px" },
        h("input.check", { type: "checkbox", onchange: (e) => { replace = e.target.checked; } }),
        h("span", `Oude inhoud van ${LOCATIONS[location].toLowerCase()} vervangen`)),
      h("div.actions",
        h("button.btn.outline", { onclick: () => closeSheet() }, "Annuleren"),
        h("button.btn", {
          onclick: () => {
            const keep = rows.filter((r) => r.keep && r.name.trim());
            commit((d) => {
              if (replace) d.inventory = d.inventory.filter((i) => i.location !== location);
              for (const r of keep) {
                const ex = d.inventory.find((i) => i.location === location && matches(i.name, r.name));
                if (ex) Object.assign(ex, { level: r.level, quantity: r.quantity, updatedAt: Date.now() });
                else d.inventory.push({ id: newId(), name: cap(r.name.trim()), location, level: r.level, quantity: r.quantity, barcode: null, updatedAt: Date.now() });
              }
            });
            ui.invLocation = location;
            closeSheet();
            close();
            render();
            toast(`${keep.length} producten opgeslagen`);
          },
        }, "Opslaan")));
  }

  draw();
  startCamera();
}

/** Tekent een beeld verkleind (max. 1568 px) op een canvas. */
function scaleInto(canvas, source, w, ht) {
  const scale = Math.min(1, 1568 / Math.max(w, ht));
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(ht * scale);
  canvas.getContext("2d").drawImage(source, 0, 0, canvas.width, canvas.height);
}

// ---------------- Recepten ----------------

const TIME_STEPS = [15, 20, 30, 45, 60, 90, 0];

function renderRecipes(main) {
  const search = h("input", { type: "search", placeholder: "Zoek recept of ingrediënt…", value: ui.query, "aria-label": "Zoeken" });
  const list = h("div");
  const count = h("div.muted");
  search.addEventListener("input", () => { ui.query = search.value; fillList(); });

  const chip = (label, pressed, toggle) => h("button.chip", { "aria-pressed": String(pressed), onclick: () => { toggle(); render(); } }, label);

  main.append(search);
  main.append(h("div.chips",
    chip(`📅 Ingepland (${data.planned.length})`, ui.onlyPlanned, () => { ui.onlyPlanned = !ui.onlyPlanned; }),
    chip("★ Favorieten", ui.onlyFav, () => { ui.onlyFav = !ui.onlyFav; }),
    Object.entries(TAGS).map(([k, l]) => chip(l, ui.tags.has(k), () => { ui.tags.has(k) ? ui.tags.delete(k) : ui.tags.add(k); }))));
  const timeLabel = h("span");
  const slider = h("input", { type: "range", min: 0, max: TIME_STEPS.length - 1, value: TIME_STEPS.indexOf(ui.maxMinutes), class: "grow", "aria-label": "Maximale tijd" });
  const setTime = () => { timeLabel.textContent = ui.maxMinutes ? `Max. ${ui.maxMinutes} min` : "Geen tijdslimiet"; };
  slider.addEventListener("input", () => { ui.maxMinutes = TIME_STEPS[slider.value]; setTime(); fillList(); });
  setTime();
  main.append(h("div.row", { style: "margin:2px 4px 6px" }, h("span", "⏱"), slider, h("span.small", { style: "min-width:110px;text-align:right" }, timeLabel)));
  main.append(h("button.btn.secondary.block", { onclick: () => openAiDialog() }, `✨ Laat ${aiName(data.settings)} recepten bedenken met wat je in huis hebt`));

  if (ui.aiRecipes.length) {
    main.append(h("div.section-title", `Bedacht door ${aiName(data.settings)}`));
    for (const r of ui.aiRecipes) main.append(recipeCard(r));
  }
  main.append(h("div.row", { style: "margin:14px 4px 0" }, count));
  main.append(list);

  function fillList() {
    const q = ui.query.trim().toLowerCase();
    const planned = new Set(data.planned.map((p) => p.recipeId));
    const favs = new Set(data.favorites);
    const recipes = allRecipes(data).filter((r) =>
      (!ui.onlyPlanned || planned.has(r.id)) &&
      (!ui.onlyFav || favs.has(r.id)) &&
      [...ui.tags].every((t) => r.tags.includes(t)) &&
      (!ui.maxMinutes || r.minutes <= ui.maxMinutes) &&
      (!q || r.name.toLowerCase().includes(q) || r.ingredients.some((i) => i.name.toLowerCase().includes(q))));
    const have = new Map(recipes.map((r) => [r.id, haveCount(r, data.inventory)]));
    recipes.sort((a, b) => have.get(b.id) / b.ingredients.length - have.get(a.id) / a.ingredients.length);
    count.textContent = `${recipes.length} ${recipes.length === 1 ? "recept" : "recepten"}`;
    list.replaceChildren(...(recipes.length ? recipes.map((r) => recipeCard(r, have.get(r.id))) : [h("p.empty", "Geen recepten met deze filters.")]));
  }
  fillList();
}

function recipeCard(r, have = haveCount(r, data.inventory)) {
  const planned = data.planned.find((p) => p.recipeId === r.id);
  const fav = data.favorites.includes(r.id);
  return h(`div.card.recipe${planned ? ".planned" : ""}`, { role: "button", tabindex: 0, onclick: () => openRecipe(r), onkeydown: (e) => { if (e.key === "Enter") openRecipe(r); } },
    h("div.row",
      h("h3.grow", r.name),
      fav ? h("span.star", { "aria-label": "Favoriet" }, "★") : null),
    h("div.row.wrap.muted.small",
      h("span", `⏱ ${r.minutes} min`),
      have ? h("span.have", `${have}/${r.ingredients.length} in huis`) : null,
      planned ? h("span.have", `📅 ${planned.persons} pers.`) : null),
    h("div", r.tags.map((t) => h("span.tag", TAGS[t]))));
}

function openRecipe(r) {
  const plannedEntry = data.planned.find((p) => p.recipeId === r.id);
  let persons = plannedEntry?.persons ?? data.settings.defaultPersons;
  const stock = inStockNames();
  const ingList = h("ul");
  const fillIngredients = () => {
    const factor = persons / Math.max(1, r.servings);
    ingList.replaceChildren(...r.ingredients.map((ing) => {
      const has = stock.some((i) => matches(i.name, ing.name));
      return h("li", has ? "✅ " : "", ingredientText(ing, factor), has ? h("span.muted.small", " (in huis)") : null);
    }));
  };
  fillIngredients();
  const fav = data.favorites.includes(r.id);
  const closeSheet = openSheet(
    h("div.row", h("h2.grow", r.name),
      h("button.iconbtn", {
        "aria-label": fav ? "Uit favorieten" : "Favoriet maken",
        onclick: () => {
          commit((d) => { d.favorites = fav ? d.favorites.filter((x) => x !== r.id) : [...d.favorites, r.id]; });
          closeSheet(); openRecipe(r);
        },
      }, fav ? "★" : "☆")),
    h("div.muted", `⏱ ${r.minutes} minuten`, r.aiGenerated ? ` · bedacht door AI` : ""),
    h("div", r.tags.map((t) => h("span.tag", TAGS[t]))),
    h("div.row", { style: "margin-top:12px" }, h("span.grow", "Aantal personen"), stepper(persons, 1, 20, (v) => { persons = v; fillIngredients(); })),
    h("div.section-title", "Ingrediënten"), ingList,
    h("div.section-title", "Bereiding"), h("ol", r.steps.map((s) => h("li", s))),
    h("div.actions",
      plannedEntry ? h("button.btn.danger", { onclick: () => { setPlanned(r, 0); closeSheet(); toast("Uit de planning gehaald"); } }, "Uitplannen") : null,
      h("button.btn.outline", { onclick: () => closeSheet() }, "Sluiten"),
      h("button.btn", {
        onclick: () => {
          setPlanned(r, persons);
          closeSheet();
          toast(`${r.name} ingepland. Tik op Lijst → Maak lijst.`);
        },
      }, plannedEntry ? "Bijwerken" : "Inplannen")));
}

function openAiDialog() {
  const wishes = new Set(ui.tags);
  let maxMinutes = ui.maxMinutes || 30;
  let persons = data.settings.defaultPersons;
  const extra = h("textarea", { placeholder: "Extra wensen voor deze keer (bv. iets met de restjes kip)", rows: 2 });
  const tagChips = h("div.chips.wrap");
  const drawTags = () => tagChips.replaceChildren(...Object.entries(TAGS).map(([k, l]) =>
    h("button.chip", { "aria-pressed": String(wishes.has(k)), onclick: () => { wishes.has(k) ? wishes.delete(k) : wishes.add(k); drawTags(); } }, l)));
  drawTags();
  const minutesSel = h("select", { "aria-label": "Maximale tijd", onchange: (e) => { maxMinutes = Number(e.target.value); } },
    [15, 20, 30, 45, 60, 90].map((m) => h("option", { value: m, selected: m === maxMinutes }, `${m} minuten`)));
  const closeSheet = openSheet(
    h("h2", `Recepten bedenken met ${aiName(data.settings)}`),
    h("p.muted", "Gebruikt wat je in huis hebt (Voorraad). Vaste wensen uit Instellingen gaan altijd mee."),
    h("div.section-title", "Thema's"), tagChips,
    h("label.field", h("span", "Maximale tijd"), minutesSel),
    h("div.row", h("span.grow", "Aantal personen"), stepper(persons, 1, 20, (v) => { persons = v; })),
    h("label.field", h("span", "Extra wensen"), extra),
    h("div.actions",
      h("button.btn.outline", { onclick: () => closeSheet() }, "Annuleren"),
      h("button.btn", {
        onclick: async () => {
          closeSheet();
          const ai = aiFor(data.settings, (m) => commit((d) => { d.settings.geminiModel = m; }));
          const opts = {
            inventory: inStockNames().map((i) => i.name),
            wishes: [...wishes], maxMinutes, persons,
            extra: [data.settings.familyWishes, extra.value].filter((s) => s.trim()).join(" "),
          };
          const recipes = await withBusy(`${aiName(data.settings)} bedenkt recepten…`, () => ai.suggestRecipes(opts));
          if (recipes) {
            ui.aiRecipes = recipes;
            render();
            window.scrollTo({ top: 0 });
          }
        },
      }, "Bedenk recepten")));
}

// ---------------- Boodschappenlijst ----------------

function renderShopping(main) {
  const store = STORES[data.settings.store];
  main.append(h("button.btn.block", { onclick: makeList },
    `🧾 Maak lijst${data.planned.length ? ` (${data.planned.length} ${data.planned.length === 1 ? "recept" : "recepten"} ingepland)` : ""}`));
  if (!data.planned.length) main.append(h("p.muted.center", "Plan eerst recepten in bij Recepten. De lijst neemt ook mee wat bijna op is."));

  const input = h("input", { type: "text", placeholder: "Iets toevoegen…", list: "suggesties", enterkeyhint: "done", "aria-label": "Product toevoegen" });
  const add = () => { addShopping(input.value); };
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") add(); });
  const suggestions = [...new Set([...data.settings.staples, ...data.inventory.map((i) => i.name)])];
  main.append(h("div.row", { style: "margin-top:12px" }, h("div.grow", input), h("button.btn", { onclick: add }, "+")),
    h("datalist", { id: "suggesties" }, suggestions.map((s) => h("option", { value: s }))));
  main.append(h("div.chips", data.settings.staples.map((s) => h("button.chip", { onclick: () => addShopping(s) }, `+ ${s}`))));

  const open = data.shopping.filter((i) => !i.checked);
  const done = data.shopping.filter((i) => i.checked);
  if (!data.shopping.length) main.append(h("p.empty", "De lijst is leeg."));

  const itemRow = (item) => h(`div.card.row${item.checked ? ".item-done" : ""}`,
    h("input.check", {
      type: "checkbox", checked: item.checked, "aria-label": `${item.name} afvinken`,
      onchange: () => commit((d) => { const it = d.shopping.find((x) => x.id === item.id); it.checked = !it.checked; }),
    }),
    h("div.grow",
      h("div.name", item.name, item.amount ? h("span.muted", ` · ${item.amount}`) : null),
      item.reason ? h("div.muted.small", item.reason) : null),
    item.checked ? null : h("button.iconbtn", { "aria-label": `Zoek ${item.name} bij ${store}`, onclick: () => searchItem(item) }, "🔍"),
    h("button.iconbtn", { "aria-label": `${item.name} verwijderen`, onclick: () => commit((d) => { d.shopping = d.shopping.filter((x) => x.id !== item.id); }) }, "🗑"));

  if (open.length) {
    main.append(h("div.section-title", `Te halen (${open.length})`));
    open.forEach((i) => main.append(itemRow(i)));
    if (data.settings.store === "ALBERT_HEIJN" && data.settings.haUrl && data.settings.haToken) {
      main.append(h("button.btn.block", { style: "margin-top:10px", onclick: pushToAh }, "🛒 Zet op mijn AH-lijst"));
    }
    main.append(h("div.row.wrap", { style: "margin-top:10px" },
      h("button.btn.secondary", { onclick: () => copy(listText(data.shopping), "Lijst gekopieerd") }, "📋 Kopieer"),
      h("button.btn.secondary", { onclick: shareList }, "📤 Deel"),
      h("button.btn.outline.grow", { onclick: openStore }, `Open ${store} ↗`)));
    if (data.settings.store === "ALBERT_HEIJN" && !(data.settings.haUrl && data.settings.haToken)) {
      main.append(h("p.muted.small", "Wil je de lijst direct in je AH-app? Dat kan via Home Assistant: zie Instellingen."));
    }
    main.append(h("p.muted.small", `Tip: met 🔍 gaat de productnaam naar het klembord en opent ${store}; plak hem in het zoekveld.`));
  }
  if (done.length) {
    main.append(h("div.section-title", `In de kar (${done.length})`));
    done.forEach((i) => main.append(itemRow(i)));
    main.append(h("div.row.wrap",
      h("button.btn", { onclick: finishShopping }, "✔ Klaar met boodschappen"),
      h("button.btn.outline", { onclick: () => commit((d) => { d.shopping = d.shopping.filter((i) => !i.checked); }) }, "Wis afgevinkt")));
    main.append(h("p.muted.small", "\"Klaar\" haalt afgevinkte producten van de lijst en zet ze in je voorraad op genoeg."));
  }
}

// ---------------- Instellingen ----------------

function renderSettings(main) {
  const s = data.settings;
  const set = (k, v, rerender = false) => {
    data.settings = { ...data.settings, [k]: v };
    save(data);
    if (rerender) render();
  };
  const card = (...c) => h("div.card", c);
  const radio = (name, options, current, onPick) => Object.entries(options).map(([k, l]) =>
    h("label.row", { style: "padding:6px 0" }, h("input", { type: "radio", name, checked: current === k, onchange: () => onPick(k) }), h("span", l)));

  const keyField = (label, key, placeholder) => {
    const input = h("input", { type: "password", value: s[key], placeholder, autocomplete: "off", spellcheck: "false", oninput: (e) => set(key, e.target.value.trim()) });
    return h("label.field", h("span", label), h("div.row", h("div.grow", input),
      h("button.iconbtn", { type: "button", "aria-label": "Toon of verberg", onclick: (e) => { e.preventDefault(); input.type = input.type === "password" ? "text" : "password"; } }, "👁")));
  };

  main.append(card(h("div.section-title", "Winkel"), radio("store", STORES, s.store, (k) => set("store", k, true))));
  if (s.store === "ALBERT_HEIJN") main.append(haCard(s, set, keyField));
  main.append(card(h("div.row", h("span.grow", "Standaard aantal personen"), stepper(s.defaultPersons, 1, 20, (v) => set("defaultPersons", v)))));

  const aiCard = card(h("div.section-title", "AI voor foto's en recepten"),
    radio("ai", { CLAUDE: "Claude (Anthropic)", GEMINI: "Gemini (Google)" }, s.ai, (k) => set("ai", k, true)));
  if (s.ai === "GEMINI") {
    aiCard.append(
      keyField("Gemini API-sleutel", "geminiApiKey", "AIza…"),
      h("p.muted.small", "Gratis aan te maken op aistudio.google.com → Get API key. Bij gratis gebruik mag Google je verzoeken gebruiken om Gemini te verbeteren."),
      h("label.field", h("span", "Gemini-model"),
        h("input", { type: "text", value: s.geminiModel, placeholder: DEFAULT_GEMINI_MODEL, oninput: (e) => set("geminiModel", e.target.value.trim() || DEFAULT_GEMINI_MODEL) })),
      h("p.muted.small", "Bestaat het model niet meer, dan kiest de app zelf het nieuwste stabiele Flash-model."));
  } else {
    aiCard.append(
      keyField("Claude API-sleutel", "apiKey", "sk-ant-…"),
      h("p.muted.small", "Aan te maken op console.anthropic.com → API Keys (tegoed nodig). Een foto-scan kost een paar cent."));
  }
  aiCard.append(h("p.muted.small", "Sleutels blijven alleen in deze browser op dit apparaat en gaan rechtstreeks naar de AI-dienst."));
  main.append(aiCard);

  main.append(card(h("label.field", h("span", "Vaste wensen bij AI-recepten"),
    h("textarea", { value: s.familyWishes, rows: 2, oninput: (e) => set("familyWishes", e.target.value) }))));

  main.append(card(editableList("Vaste boodschappen (één tik op de lijst)", "staples", DEFAULT_STAPLES)));
  main.append(card(editableList("Altijd in huis (komt niet op de lijst)", "pantryBasics", DEFAULT_PANTRY)));

  main.append(card(h("div.section-title", "Gegevens"),
    h("p.muted.small", "Alles staat alleen in deze browser. Maak af en toe een reservekopie, bijvoorbeeld voordat je de browsergegevens wist."),
    h("div.row.wrap",
      h("button.btn.secondary", { onclick: exportData }, "Reservekopie maken"),
      h("button.btn.outline", { onclick: importData }, "Terugzetten"))));
  main.append(h("p.muted.small.center", `${allRecipes(data).length} recepten · versie 1.0`));
}

function editableList(title, key, defaults) {
  const wrap = h("div");
  const draw = () => {
    const items = data.settings[key];
    const input = h("input", { type: "text", placeholder: "Toevoegen…", enterkeyhint: "done" });
    const add = () => {
      const v = input.value.trim();
      if (v && !items.some((x) => x.toLowerCase() === v.toLowerCase())) {
        data.settings = { ...data.settings, [key]: [...items, v] };
        save(data);
      }
      draw();
    };
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") add(); });
    wrap.replaceChildren(
      h("div.section-title", title),
      h("div.chips.wrap", items.map((x) => h("button.chip", {
        "aria-label": `${x} verwijderen`,
        onclick: () => { data.settings = { ...data.settings, [key]: items.filter((y) => y !== x) }; save(data); draw(); },
      }, `${x} ✕`))),
      h("div.row", h("div.grow", input), h("button.btn", { onclick: add }, "+")),
      h("button.btn.outline", { style: "margin-top:8px", onclick: () => { data.settings = { ...data.settings, [key]: defaults }; save(data); draw(); } }, "Standaardlijst terugzetten"));
  };
  draw();
  return wrap;
}

function exportData() {
  const copyData = { ...data, settings: { ...data.settings, apiKey: "", geminiApiKey: "", haToken: "" } };
  const blob = new Blob([JSON.stringify(copyData, null, 1)], { type: "application/json" });
  const a = h("a", { href: URL.createObjectURL(blob), download: `boodschappen-${new Date().toISOString().slice(0, 10)}.json` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast("Reservekopie gemaakt (zonder sleutels en token)");
}

function importData() {
  const input = h("input", { type: "file", accept: "application/json,.json" });
  input.addEventListener("change", async () => {
    try {
      const parsed = JSON.parse(await input.files[0].text());
      if (!Array.isArray(parsed.inventory) || !Array.isArray(parsed.shopping)) throw new Error("ongeldig");
      const keys = { apiKey: data.settings.apiKey, geminiApiKey: data.settings.geminiApiKey, haToken: data.settings.haToken };
      localStorage.setItem("boodschappen-v1", JSON.stringify(parsed));
      data = load();
      data.settings = { ...data.settings, ...keys };
      save(data);
      render();
      toast("Reservekopie teruggezet");
    } catch {
      toast("Dit bestand is geen reservekopie van de app");
    }
  });
  input.click();
}

// ---------------- Albert Heijn via Home Assistant ----------------

async function pushToAh() {
  const open = data.shopping.filter((i) => !i.checked);
  if (!open.length) return;
  const result = await withBusy("Boodschappen naar je AH-lijst sturen…", () => sendToAhList(data.settings, open, matches));
  if (!result) return;
  const { added, skipped } = result;
  toast(added.length
    ? `${added.length} op je AH-lijst gezet${skipped.length ? `, ${skipped.length} stonden er al op` : ""}. Open de AH-app om te bestellen.`
    : "Alles stond al op je AH-lijst");
}

function haCard(s, set, keyField) {
  const status = h("p.muted.small");
  return h("div.card",
    h("div.section-title", "Direct op je AH-lijst (via Home Assistant)"),
    h("p.muted.small", "Werkt met de onofficiële Home Assistant-integratie HA Appie. Die kan stoppen met werken als Albert Heijn iets verandert. Laat het adres leeg om dit niet te gebruiken."),
    h("label.field", h("span", "Adres van Home Assistant (https)"),
      h("input", { type: "text", inputmode: "url", value: s.haUrl, placeholder: "https://xxxx.ui.nabu.casa", autocomplete: "off", spellcheck: "false", oninput: (e) => set("haUrl", e.target.value.trim()) })),
    keyField("Token (lange-termijn-toegangstoken)", "haToken", "eyJ…"),
    h("label.field", h("span", "Lijst in Home Assistant"),
      h("input", { type: "text", value: s.haEntity, placeholder: DEFAULT_HA_ENTITY, spellcheck: "false", oninput: (e) => set("haEntity", e.target.value.trim() || DEFAULT_HA_ENTITY) })),
    h("button.btn.secondary", {
      onclick: async () => {
        status.textContent = "Bezig…";
        try {
          const n = await testConnection(data.settings);
          status.textContent = `✅ Verbonden. Er staan nu ${n} producten op je AH-lijst.`;
        } catch (e) {
          status.textContent = "❌ " + (e instanceof HaError ? e.message : "Er ging iets mis.");
        }
      },
    }, "Verbinding testen"),
    status);
}

// ---------------- Opbouw ----------------

const TABS = [
  ["voorraad", "🧊", "Voorraad", renderInventory],
  ["recepten", "📖", "Recepten", renderRecipes],
  ["lijst", "🛒", "Lijst", renderShopping],
  ["instellingen", "⚙️", "Instellingen", renderSettings],
];

function render() {
  if (!TABS.some(([k]) => k === ui.tab)) ui.tab = "voorraad";
  const [, , label, renderFn] = TABS.find(([k]) => k === ui.tab);
  document.getElementById("title").textContent = label === "Lijst" ? "Boodschappenlijst" : label;
  const scrollY = window.scrollY;
  const main = document.getElementById("main");
  main.replaceChildren();
  renderFn(main);
  window.scrollTo(0, scrollY);

  const badges = {
    voorraad: data.inventory.filter((i) => i.level === "BIJNA_OP").length,
    recepten: data.planned.length,
    lijst: data.shopping.filter((i) => !i.checked).length,
  };
  document.getElementById("nav").replaceChildren(...TABS.map(([key, icon, l]) =>
    h("button", {
      "aria-current": ui.tab === key ? "page" : null,
      onclick: () => { ui.tab = key; history.replaceState(null, "", `#${key}`); render(); window.scrollTo(0, 0); },
    }, h("span.ico", icon), l, badges[key] ? h("span.badge", badges[key]) : null)));
}

render();

if ("serviceWorker" in navigator && location.protocol === "https:") {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
