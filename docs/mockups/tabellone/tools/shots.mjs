/* Cattura tutte le schermate in parallelo con Chromium e segnala i problemi misurabili.
   Uso: node docs/mockups/tabellone/tools/shots.mjs            (serve puppeteer-core di web/ e un Chromium di Playwright)
   Variabili: CHROMIUM=percorso dell'eseguibile, SOLO=testo per filtrare i nomi. */
import { createServer } from "node:http";
import { readFile, mkdir, rm } from "node:fs/promises";
import { existsSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(resolve(ROOT, "../../../web/package.json"));
const puppeteer = require("puppeteer-core");

export function chromium() {
  if (process.env.CHROMIUM) return process.env.CHROMIUM;
  const base = join(homedir(), "Library/Caches/ms-playwright");
  const dir = readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort().pop();
  for (const p of ["chrome-mac-arm64", "chrome-mac"]) {
    for (const app of ["Google Chrome for Testing", "Chromium"]) {
      const exe = join(base, dir, p, `${app}.app/Contents/MacOS/${app}`);
      if (existsSync(exe)) return exe;
    }
  }
  throw new Error("Chromium non trovato: imposta CHROMIUM");
}

const TIPI = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".woff2": "font/woff2" };
export const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const file = join(ROOT, path === "/" ? "index.html" : path);
  if (!file.startsWith(ROOT)) return res.writeHead(403).end();
  try {
    res.writeHead(200, { "content-type": TIPI[extname(file)] || "application/octet-stream" }).end(await readFile(file));
  } catch {
    res.writeHead(404).end();
  }
});

const SCHERMATE = ["oggi", "oggi-avviso", "oggi-doppia", "riposo", "piano", "seduta", "dopo", "progressi", "nuovo-1", "nuovo-2", "nuovo-3", "nuovo-pronto", "settimana", "caricamento", "vuoto", "errore"];
const FORMATI = {
  tel: { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  t360: { width: 360, height: 780, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  pc: { width: 1440, height: 900, deviceScaleFactor: 1 },
  p1280: { width: 1280, height: 800, deviceScaleFactor: 1 },
};
/* risposte date prima di fotografare, per vedere l'anteprima piena */
const RISPOSTE = ['[name="ora"][value="150"]', '[name="lunga"][value="60"]'];
const lavori = [];
for (const [formato] of Object.entries(FORMATI)) {
  const uno = (nome, hash, altro = {}) => lavori.push({ nome: `${formato}-${nome}`, formato, hash, ...altro });
  for (const s of SCHERMATE) uno(s, s);
  uno("nuovo-2-risposto", "nuovo-2", { tocca: RISPOSTE });
  uno("oggi-avviso-orologio", "oggi-avviso?tipo=orologio");
  uno("seduta-invio", "seduta?garmin=invio");
  uno("seduta-errore", "seduta?garmin=errore");
  for (const f of ["aggiungi", "checkin", "cibo", "sposta", "modifica", "breve", "elimina"]) uno(`foglio-${f}`, `${f === "aggiungi" || f === "checkin" || f === "cibo" ? "oggi" : "seduta"}?foglio=${f}`);
  uno("foglio-proposta", "oggi-avviso?foglio=proposta");
  for (const t of ["grafite", "notte"]) for (const s of ["oggi", "seduta", "settimana"]) uno(`${s}-${t}`, `${s}?tema=${t}`);
}

/* Controlli: scorrimento orizzontale, bersagli sotto 44 px, testo uscito dal proprio riquadro. */
const controlla = (larghezza) => {
  const out = [];
  const largo = Math.max(document.documentElement.scrollWidth, innerWidth) - larghezza;
  if (largo > 0) out.push(`scorrimento orizzontale ${largo}px`);
  const radice = document.querySelector("dialog[open]") || document.getElementById("app");
  radice.querySelectorAll('a[href], button, select, input, [role="slider"]').forEach((el) => {
    if (el.tabIndex < 0) return;
    const box = el.closest("label") || el;
    const r = box.getBoundingClientRect();
    if (!r.width || getComputedStyle(el).visibility === "hidden") return;
    if (r.width < 43.5 || r.height < 43.5) out.push(`bersaglio piccolo ${el.className || el.tagName} "${el.textContent.trim().slice(0, 20)}" ${Math.round(r.width)}x${Math.round(r.height)}`);
  });
  radice.querySelectorAll("p, span, b, h1, h2, legend, td, th, small, dd").forEach((el) => {
    if (el.closest(".vh, [aria-hidden=true] .rullo") || !el.childElementCount && !el.textContent.trim()) return;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || getComputedStyle(el).visibility === "hidden" || el.classList.contains("vh")) return;
    if (r.right > innerWidth + 1 || r.left < -1) out.push(`fuori schermo "${el.textContent.trim().slice(0, 24)}" ${Math.round(r.left)}..${Math.round(r.right)}`);
    else if (!el.childElementCount && el.scrollWidth > el.clientWidth + 2 && getComputedStyle(el).display !== "inline") out.push(`testo stretto "${el.textContent.trim().slice(0, 24)}" ${el.scrollWidth}>${el.clientWidth}`);
  });
  return [...new Set(out)];
};

/* Virgole e discendenti: l'inchiostro vero di ogni carattere (non il riquadro della riga) non deve
   toccare il testo di un altro elemento quando uno dei due è grande. */
export const inchiostro = () => {
  const ctx = document.createElement("canvas").getContext("2d");
  const radice = document.querySelector("dialog[open]") || document.getElementById("app");
  const segni = [];
  const cammino = document.createTreeWalker(radice, NodeFilter.SHOW_TEXT);
  for (let n; (n = cammino.nextNode()); ) {
    const el = n.parentElement;
    const cs = getComputedStyle(el);
    if (el.closest(".vh, dialog:not([open])") || cs.visibility !== "visible" || cs.clipPath !== "none" || !el.getClientRects().length) continue;
    ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const fisso = el.closest(".barra-tel, .piede");
    for (let i = 0; i < n.length; i++) {
      const c = n.textContent[i];
      if (!c.trim()) continue;
      const range = document.createRange();
      range.setStart(n, i); range.setEnd(n, i + 1);
      const r = range.getClientRects()[0];
      if (!r) continue;
      const m = ctx.measureText(c);
      const base = r.top + m.fontBoundingBoxAscent;
      segni.push({ el, c, fisso, corpo: parseFloat(cs.fontSize), x0: r.left - m.actualBoundingBoxLeft, x1: r.left + m.actualBoundingBoxRight, y0: base - m.actualBoundingBoxAscent, y1: base + m.actualBoundingBoxDescent });
    }
  }
  const out = new Set();
  for (const a of segni.filter((s) => s.corpo >= 30)) {
    for (const b of segni) {
      if (b.el === a.el || b.el.closest("p, h1, h2, li, button, a") === a.el && a.el.contains(b.el)) continue;
      if (a.fisso !== b.fisso) continue;
      const dx = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
      const dy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
      if (dx > 0.5 && dy > -3) out.add(`inchiostro "${a.el.textContent.trim().slice(0, 18)}" [${a.c}] a ${Math.round(-dy)}px da "${b.el.textContent.trim().slice(0, 18)}" [${b.c}]`);
    }
  }
  return [...out].slice(0, 8);
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!process.env.SOLO) await rm(join(ROOT, "shots"), { recursive: true, force: true });
  await mkdir(join(ROOT, "shots"), { recursive: true });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}/index.html?pulito`;
  const browser = await puppeteer.launch({ executablePath: chromium(), headless: true });
  const scelti = lavori.filter((l) => !process.env.SOLO || l.nome.includes(process.env.SOLO));
  const coda = [...scelti];
  let errori = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let l; (l = coda.shift()); ) {
      const contesto = await browser.createBrowserContext();
      const page = await contesto.newPage();
      const console_ = [];
      page.on("pageerror", (e) => console_.push(e.message));
      page.on("console", (m) => m.type() === "error" && console_.push(m.text()));
      page.on("requestfailed", (r) => console_.push(`non caricato ${r.url()}`));
      page.on("response", (r) => r.status() >= 400 && console_.push(`${r.status()} ${r.url()}`));
      await page.setViewport(FORMATI[l.formato]);
      await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
      await page.goto(`${base}#${l.hash}`, { waitUntil: "networkidle0" });
      await page.evaluate(() => document.fonts.ready);
      await page.waitForFunction(() => [...document.querySelectorAll("canvas[data-figura]")].every((c) => c.dataset.pronta), { timeout: 8000 }).catch(() => console_.push("figura non disegnata"));
      for (const sel of l.tocca || []) await page.evaluate((q) => document.querySelector(q).click(), sel);
      await page.screenshot({ path: join(ROOT, "shots", `${l.nome}.png`) });
      const alto = await page.evaluate(() => document.documentElement.scrollHeight);
      /* pagina intera: la finestra si allunga, così barre fisse e altezze restano coerenti */
      const problemi = [...console_, ...(await page.evaluate(controlla, FORMATI[l.formato].width)), ...(await page.evaluate(inchiostro))];
      errori += problemi.length;
      console.log(`${l.nome}  altezza ${alto}${problemi.length ? "\n   - " + problemi.join("\n   - ") : ""}`);
      if (alto > FORMATI[l.formato].height + 4 && !l.hash.includes("?")) {
        await page.setViewport({ ...FORMATI[l.formato], height: alto, isMobile: false });
        await page.screenshot({ path: join(ROOT, "shots", `${l.nome}-intera.png`) });
      }
      await contesto.close();
    }
  }));
  await browser.close();
  server.close();
  console.log(`${scelti.length} schermate, ${errori} segnalazioni`);
}
