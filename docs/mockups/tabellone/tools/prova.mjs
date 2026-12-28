/* Prove di comportamento: navigazione, tastiera, dati vivi, temi, movimento.
   Uso: node docs/mockups/tabellone/tools/prova.mjs */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { server, chromium } from "./shots.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const puppeteer = createRequire(resolve(ROOT, "../../../web/package.json"))("puppeteer-core");
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}/index.html`;
const browser = await puppeteer.launch({ executablePath: chromium(), headless: true });
const page = await browser.newPage();
const errori = [];
page.on("pageerror", (e) => errori.push(e.message));
page.on("console", (m) => m.type() === "error" && errori.push(m.text()));
const attesa = (ms) => new Promise((r) => setTimeout(r, ms));
const testo = (s) => page.$eval(s, (e) => e.textContent.trim());
const attr = (s, a) => page.$eval(s, (e, a) => e.getAttribute(a), a);
const vai = async (h, q = "?pulito", fino = "networkidle0") => { await page.goto("about:blank"); await page.goto(`${base}${q}${h}`, { waitUntil: fino }); };
let n = 0;
const prova = async (nome, f) => { await f(); n++; console.log("ok  " + nome); };

await page.setViewport({ width: 390, height: 844 });

await prova("i totali del piano tornano", async () => {
  await vai("#oggi");
  const km = await page.evaluate(() => PASSO.piano.map((w) => w.km));
  assert.deepEqual(km, [28, 31, 34, 27, 37, 41.4, 44, 33, 46, 48, 35, 31.1]);
  assert.equal(await page.evaluate(() => PASSO.seduta.km), 10.4);
  assert.equal(await page.evaluate(() => PASSO.seduta.sec), 57 * 60);
  assert.deepEqual(await page.evaluate(() => PASSO.piano.slice(0, 6).map((w) => w.fatti)), [28.3, 30.2, 34.4, 27.1, 37.8, 8]);
});

await prova("Oggi -> seduta: transizione condivisa, numeri a rulli una sola volta", async () => {
  await vai("#oggi", "?pulito", "domcontentloaded");
  assert.ok(await page.$(".gigante .rullo"), "rulli alla prima apertura");
  await attesa(600);
  assert.equal(await page.$(".gigante .rullo"), null);
  assert.equal(await testo(".gigante"), "6×800");
  await page.evaluate(() => { window.__vt = 0; const v = document.startViewTransition.bind(document); document.startViewTransition = (f) => { window.__vt++; return v(f); }; });
  await page.click(".azione .btn");
  await attesa(500);
  assert.equal(await page.evaluate(() => document.body.dataset.schermata), "seduta");
  assert.equal(await page.evaluate(() => window.__vt), 1);
  await page.click(".indietro");
  await attesa(500);
  assert.equal(await page.$(".gigante .rullo"), null, "i rulli non si ripetono");
});

await prova("profilo come navigatore: frecce, bottoni, tocco, indirizzo", async () => {
  await vai("#seduta");
  await page.focus(".scorrevole");
  await page.keyboard.press("ArrowRight");
  assert.equal(await testo(".fase-nome"), "Recupero 1 di 5");
  assert.match(page.url(), /fase=3/);
  assert.equal(await attr(".fase canvas", "data-figura"), "run");
  await page.keyboard.press("End");
  assert.equal(await testo(".fase-nome"), "Defaticamento");
  const r = await page.$eval(".scorrevole", (e) => e.getBoundingClientRect().toJSON());
  await page.mouse.click(r.x + 10, r.y + r.height - 5);
  assert.equal(await testo(".fase-nome"), "Riscaldamento");
  await page.click('.elenco [data-fase="rec"]');
  assert.equal(await testo(".fase-nome"), "Recupero 1 di 5");
  assert.equal(await attr(".fase canvas", "data-figura"), "run", "il recupero è corsa lenta");
  assert.equal(await page.$(".passi-fase"), null, "niente Prima/Dopo");
  await vai("#seduta?fase=6");
  assert.equal(await testo(".fase-nome"), "Ripetuta 3 di 6");
});

await prova("Garmin automatico: stato, errore con Riprova, nessun bottone di invio", async () => {
  await vai("#seduta");
  assert.equal(await testo(".garmin"), "✓Sul tuo Garmin");
  assert.equal(await page.$$eval("#schermata .btn", (x) => x.length), 0, "nessuna azione piena se è andato tutto");
  assert.doesNotMatch(await testo("#schermata"), /Manda all/);
  await vai("#seduta?garmin=errore");
  assert.match(await testo(".garmin"), /Non inviata/);
  await page.click(".riprova");
  assert.match(await testo(".garmin"), /Invio in corso/);
  await attesa(1500);
  assert.match(await testo(".garmin"), /Sul tuo Garmin/);
  assert.doesNotMatch(page.url(), /garmin=/);
});

await prova("le quattro azioni sulla seduta: visibili, con il loro foglio", async () => {
  for (const [w, h] of [[390, 844], [1440, 900], [1280, 800]]) {
    await page.setViewport({ width: w, height: h });
    await vai("#seduta");
    const fondo = await page.evaluate(() => Math.max(...[...document.querySelectorAll(".azioni-seduta button, .elenco button")].map((e) => e.getBoundingClientRect().bottom)));
    assert.ok(fondo <= h - (w < 900 ? 72 : 0), `elenco e azioni interi a ${w}x${h}: ${fondo}`);
  }
  await page.setViewport({ width: 390, height: 844 });
  for (const [f, titolo] of [["sposta", /Sposta/], ["modifica", /Modifica/], ["breve", /breve/], ["elimina", /Eliminare/]]) {
    await vai("#seduta");
    await page.click(`.azioni-seduta [data-foglio="${f}"]`);
    assert.match(await testo("#t-ctx"), titolo);
    assert.match(page.url(), new RegExp(`foglio=${f}`));
    await page.keyboard.press("Escape");
    await attesa(100);
    assert.equal(await page.$eval("#f-contesto", (d) => d.open), false);
  }
  await page.click('.azioni-seduta [data-foglio="sposta"]');
  await page.click("#f-contesto .btn");
  assert.match(await testo("#f-contesto .manca"), /Scegli un giorno/);
  await page.click("#f-contesto .giorni-liberi label:nth-child(1)");
  await page.click("#f-contesto .btn");
  await attesa(200);
  assert.match(await testo(".esito"), /venerdì 5/);
  assert.match(await testo(".garmin"), /Invio in corso/);
  await attesa(1500);
  assert.match(await testo(".garmin"), /Sul tuo Garmin/);
});

await prova("Oggi: un avviso alla volta, seconda attività, come stai, cibo", async () => {
  await vai("#oggi-avviso");
  assert.equal(await page.$$eval(".avviso", (x) => x.length), 1);
  await page.click(".avviso button");
  await page.click("#f-contesto .foglio-piede .btn");
  await attesa(200);
  assert.match(await testo(".avviso"), /14 km/);
  assert.match(await testo(".colonna"), /Alle|Ripetute/);
  await vai("#oggi-avviso?tipo=orologio");
  assert.match(await testo(".avviso"), /Garmin è fermo/);
  assert.equal(await page.$(".su-garmin"), null);
  await vai("#oggi-doppia");
  assert.match(await testo(".poi"), /forza, 30 min/);
  await page.click(".colonna .solo-tel [data-foglio=checkin]");
  await page.click("#f-contesto label:nth-child(3) span");
  await page.click("#f-contesto .btn");
  assert.match(await testo("#f-contesto .manca"), /Scegli dove/);
  await page.click("#f-contesto .zone label:nth-child(5)");
  await page.click("#f-contesto .btn");
  await attesa(200);
  assert.match(await testo(".colonna .solo-tel .righe"), /dolore al ginocchio/);
  await page.click(".colonna .solo-tel [data-foglio=cibo]");
  assert.match(await testo("#t-ctx"), /Cibo/);
});

await prova("un solo bottone pieno per schermata; a riposo nessuno", async () => {
  for (const s of ["oggi", "oggi-avviso", "oggi-doppia", "riposo", "piano", "seduta", "seduta?garmin=errore", "dopo", "progressi", "nuovo-1", "nuovo-3", "nuovo-pronto", "vuoto", "errore", "settimana", "caricamento"]) {
    await vai("#" + s);
    const pieni = await page.$$eval("#schermata .btn", (x) => x.filter((e) => e.offsetParent).length);
    assert.ok(pieni <= 1, `${s}: ${pieni} bottoni pieni`);
    if (s === "riposo") assert.equal(pieni, 0);
  }
});

await prova("barra del telefono e profilo a filo dei margini", async () => {
  for (const [w, h] of [[390, 844], [360, 780]]) {
    await page.setViewport({ width: w, height: h });
    await vai("#oggi");
    const x = await page.evaluate(() => {
      const testoDi = (e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect(); };
      const voci = [...document.querySelectorAll(".barra-tel > *")];
      return [testoDi(voci[0]).left, voci.at(-1).getBoundingClientRect().right - 8, testoDi(document.querySelector(".profilo-btn")).right];
    });
    [20, w - 20, w - 20].forEach((v, i) => assert.ok(Math.abs(x[i] - v) <= 1, `${w}px: ${x}`));
  }
  await page.setViewport({ width: 390, height: 844 });
});

await prova("riposo sul PC: la somma della settimana compare una volta", async () => {
  await page.setViewport({ width: 1440, height: 900 });
  await vai("#riposo");
  assert.equal(await page.evaluate(() => document.getElementById("schermata").innerText.split("18,6").length - 1), 1);
  await page.setViewport({ width: 390, height: 844 });
});

await prova("stati: caricamento, vuoto, rete, settimana chiusa", async () => {
  await vai("#caricamento");
  const a = await testo(".tabella");
  await attesa(700);
  assert.notEqual(await testo(".tabella"), a, "il tabellone si compone");
  await vai("#vuoto");
  assert.match(await testo(".stato-testo"), /Nessunpiano/);
  await vai("#errore");
  await page.click(".stato-azioni .btn");
  await attesa(200);
  assert.equal(await page.evaluate(() => document.body.dataset.schermata), "caricamento");
  await vai("#settimana");
  assert.equal(await testo(".serie .gigante"), "6");
  assert.equal(await testo(".ch-totale b"), "41,8");
  assert.equal(await page.$$eval(".ch-serie .fatta", (x) => x.length), 6);
  assert.equal(await testo(".esci"), "Chiudi");
  assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), "rgb(16, 18, 20)");
});

await prova("sforzo percepito in un tocco", async () => {
  await vai("#dopo");
  await page.click(".sforzo label:nth-child(2)");
  assert.match(await testo(".risposta"), /domenica/);
});

await prova("piano: scelta della settimana con le frecce e apertura delle passate", async () => {
  await vai("#piano");
  await page.focus(".curva");
  await page.keyboard.press("ArrowRight");
  assert.match(await attr(".curva", "aria-valuetext"), /Settimana 7/);
  assert.equal(await testo(".volume b"), "44");
  await page.keyboard.press("Home");
  assert.equal(await testo(".volume b"), "28,3");
  assert.equal(await attr(".passate", "aria-expanded"), "true");
});

await prova("progressi: lettura diretta dei grafici", async () => {
  await vai("#progressi");
  await page.focus(".barre");
  await page.keyboard.press("ArrowLeft");
  assert.match(await testo('[data-let="vol"]'), /37,8.*settimana 5/);
  await page.focus(".linea");
  await page.keyboard.press("Home");
  assert.match(await testo('[data-let="passo"]'), /6:14/);
});

await prova("onboarding: quanto corri ora, dolori espliciti, bozza da confermare", async () => {
  await vai("#nuovo-1");
  assert.equal(await testo(".numero b"), "12");
  await page.click('.scelte.meta label:nth-child(3)');
  assert.match(await testo(".unita"), /maratona/);
  await page.$eval('input[name="data"]', (e) => { e.value = "2027-04-18"; e.dispatchEvent(new Event("input", { bubbles: true })); });
  assert.equal(await testo(".numero b"), "16");
  await page.click('.scelte.meta label:nth-child(2)');
  await page.$eval('input[name="data"]', (e) => { e.value = "2027-03-21"; e.dispatchEvent(new Event("input", { bubbles: true })); });
  await page.click(".piede .btn");
  await attesa(100);
  assert.equal(await testo(".numero b"), "?");
  await page.click(".piede .btn");
  assert.match(await testo(".manca"), /servono/);
  await page.click('.scelte.ora label:nth-child(3)');
  await page.click('.scelte.lunga label:nth-child(3)');
  assert.equal(await testo(".numero b"), "28");
  await page.click('.scelte.ora label:nth-child(1)');
  assert.notEqual(await testo(".numero b"), "28", "quanto corri ora cambia la prima settimana");
  await page.click('.scelte.ora label:nth-child(3)');
  await page.click(".piede .btn");
  await attesa(100);
  assert.equal(await testo(".numero b"), "48");
  await page.click('.scelte.giorni label:nth-child(2)'); // via il martedì
  assert.match(await page.$$eval('[name="giorni"]:checked', (x) => String(x.length)), /3/);
  for (const i of [4, 6]) await page.click(`.scelte.giorni label:nth-child(${i})`);
  assert.equal(await page.$$eval('[name="giorni"]:checked', (x) => x.length), 2);
  assert.equal(await page.$$eval('[name="dolori"]:checked', (x) => x.length), 0);
  await page.click(".piede .btn");
  assert.match(await testo(".manca"), /Nessuno/);
  await page.click('.scelte.dolori label:nth-child(2)');
  await page.click('.scelte.dolori label:nth-child(1)');
  assert.deepEqual(await page.$$eval('[name="dolori"]:checked', (x) => x.map((e) => e.value)), ["Nessuno"]);
  await page.click(".piede .btn");
  await attesa(200);
  assert.equal(await page.evaluate(() => document.body.dataset.schermata), "caricamento");
  await attesa(2500);
  assert.equal(await page.evaluate(() => document.body.dataset.schermata), "nuovo-pronto");
  await page.click("[data-foglio=collega]");
  await page.click("#f-contesto .btn");
  await attesa(200);
  assert.match(await testo(".pp-garmin"), /Garmin collegato/);
  await page.click(".piede .btn");
  await attesa(100);
  assert.equal(await page.evaluate(() => document.body.dataset.schermata), "oggi");
});

await prova("fogli: apertura, Esc, fuoco che torna al bottone, indirizzo", async () => {
  await vai("#oggi");
  await page.click(".barra-tel button");
  assert.match(page.url(), /foglio=aggiungi/);
  assert.equal(await page.evaluate(() => document.activeElement.id), "f-aggiungi");
  await page.keyboard.press("Escape");
  await attesa(100);
  assert.equal(await page.$eval("#f-aggiungi", (d) => d.open), false);
  assert.doesNotMatch(page.url(), /foglio/);
  assert.equal(await page.evaluate(() => document.activeElement.dataset.foglio), "aggiungi");
});

await prova("temi: dall'indirizzo e dal profilo, ricordati fra schermate", async () => {
  await vai("#oggi?tema=notte");
  assert.equal(await attr("html", "data-tema"), "notte");
  await page.click('.barra-tel a[data-voce="piano"]');
  await attesa(100);
  assert.match(page.url(), /#piano\?tema=notte/);
  await page.click(".profilo-btn");
  await page.click("#f-profilo .scelte label:nth-child(2)");
  assert.equal(await attr("html", "data-tema"), "grafite");
});

await prova("movimento ridotto: niente rulli, figura ferma", async () => {
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  await vai("#oggi");
  assert.equal(await page.$(".rullo"), null);
  assert.equal(await page.$(".costruisci"), null);
  await attesa(400);
  const a = await page.$eval("canvas", (c) => c.toDataURL());
  await attesa(300);
  assert.equal(await page.$eval("canvas", (c) => c.toDataURL()), a);
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "no-preference" }]);
  await vai("#oggi");
  await attesa(200);
  const b = await page.$eval("canvas", (c) => c.toDataURL());
  await attesa(300);
  assert.notEqual(await page.$eval("canvas", (c) => c.toDataURL()), b, "la figura si muove");
});

await prova("barra di anteprima e vista telefono sul PC", async () => {
  await page.setViewport({ width: 1440, height: 900 });
  await vai("#oggi", "");
  await page.select("#p-schermata", "progressi");
  await attesa(100);
  assert.equal(await page.evaluate(() => document.body.dataset.schermata), "progressi");
  await page.click("#p-telefono");
  await attesa(900);
  const f = page.frames().find((x) => x.url().includes("cornice"));
  assert.equal(await f.evaluate(() => [innerWidth, document.body.dataset.schermata, !!document.getElementById("anteprima-barra")].join()), "390,progressi,false");
  await f.click('.barra-tel a[data-voce="piano"]');
  await attesa(300);
  assert.match(page.url(), /#piano/);
  assert.equal(await page.$eval("#p-schermata", (s) => s.value), "piano");
  await page.screenshot({ path: "/tmp/tab-preview/cornice.png" });
});

await prova("tastiera: tutto raggiungibile e con fuoco visibile", async () => {
  await page.setViewport({ width: 390, height: 844 });
  await vai("#oggi");
  const visti = [];
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab");
    visti.push(await page.evaluate(() => { const e = document.activeElement, s = getComputedStyle(e); return `${e.tagName === "BODY" ? "BODY" : (e.getAttribute("aria-label") || e.textContent.trim() || e.value || e.tagName).slice(0, 30)}|${s.outlineStyle}`; }));
  }
  assert.ok(visti.some((v) => v.startsWith("Apri la seduta")));
  assert.ok(visti.every((v) => v.startsWith("BODY") || v.endsWith("solid")), visti.join(" / "));
});

await prova("comandi e righe non stirati da classi in conflitto", async () => {
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await page.setViewport({ width: w, height: h });
    for (const s of ["nuovo-1", "nuovo-2", "nuovo-3", "piano?sett=10", "oggi", "dopo"]) {
      await vai("#" + s);
      const alti = await page.evaluate(() => [...document.querySelectorAll(".scelte span, .sett-giorni li, .settimana li")].map((e) => [e.textContent.trim(), Math.round(e.getBoundingClientRect().height), getComputedStyle(e).fontSize]).filter(([, h]) => h > 90));
      assert.deepEqual(alti, [], `${s} a ${w}px`);
    }
  }
  await vai("#piano");
  assert.equal(await page.$eval(".sett-giorni li.t-ritmo", (e) => getComputedStyle(e).fontSize), "16px");
});

await prova("nessuno scorrimento orizzontale fra 320 e 1600", async () => {
  for (const [w, h] of [[320, 640], [760, 900], [900, 700], [1024, 768], [1280, 800], [1600, 1000]]) {
    await page.setViewport({ width: w, height: h });
    for (const s of ["oggi", "oggi-avviso", "oggi-doppia", "riposo", "piano", "seduta", "dopo", "progressi", "nuovo-2", "nuovo-3", "nuovo-pronto", "vuoto", "errore", "settimana", "caricamento"]) {
      await vai("#" + s);
      const largo = await page.evaluate(() => Math.max(...[...document.querySelectorAll("#app h1, #app p, #app a, #app button, #app table")].map((e) => (e.getBoundingClientRect().width ? e.getBoundingClientRect().right : 0))));
      assert.ok(largo <= w + 1, `${s} a ${w}px: contenuto fino a ${Math.round(largo)}`);
    }
  }
});

assert.deepEqual(errori, []);
console.log(`${n} prove passate, nessun errore in console`);
await browser.close();
server.close();
