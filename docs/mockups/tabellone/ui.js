/* Pezzi riusati: figure, rulli dei numeri, blocchi della seduta, strisce e scorrimento dei grafici. */
(function () {
  "use strict";
  const P = window.PASSO;
  const fermo = matchMedia("(prefers-reduced-motion: reduce)");
  const visti = new Set(); // ciò che si è già animato in questa visita

  /* ---------- figure: un fotogramma del foglio disegnato su canvas, nel colore del testo ---------- */
  const FW = 393, FH = 521, COLS = 10;
  const fogli = {};
  let attive = [];

  function foglio(nome) {
    if (!fogli[nome]) {
      const img = new Image();
      img.onload = () => attive.forEach((f) => { if (f.nome === nome) f.ultimo = -1; });
      img.src = `anim/${nome}.png`;
      fogli[nome] = img;
    }
    return fogli[nome];
  }

  const figura = (nome, classe = "", etichetta = "") =>
    `<canvas class="figura ${classe}" width="${FW}" height="${FH}" data-figura="${nome}" ${
      etichetta ? `role="img" aria-label="${etichetta}"` : 'aria-hidden="true"'}></canvas>`;

  function montaFigure() {
    attive = [...document.querySelectorAll("canvas[data-figura]")].map((c) => ({
      c, ctx: c.getContext("2d"), nome: c.dataset.figura, ultimo: -1, colore: "",
    }));
  }

  function ridipingi() { attive.forEach((f) => { f.ultimo = -1; f.colore = ""; }); }

  let partenza = performance.now();
  function giro(ora) {
    for (const f of attive) {
      const nome = f.c.dataset.figura, meta = window.ANIM[nome], img = foglio(nome);
      if (nome !== f.nome) { f.nome = nome; f.ultimo = -1; }
      if (!img.complete || !img.naturalWidth) continue;
      const n = fermo.matches ? meta.still : (meta.still + Math.floor(((ora - partenza) / 1000) * meta.fps)) % meta.n;
      if (n === f.ultimo) continue;
      f.ultimo = n;
      const k = meta.da + n;
      f.colore = f.colore || getComputedStyle(f.c).color;
      const x = f.ctx;
      x.globalCompositeOperation = "source-over";
      x.clearRect(0, 0, FW, FH);
      x.drawImage(img, (k % COLS) * FW, Math.floor(k / COLS) * FH, FW, FH, 0, 0, FW, FH);
      x.globalCompositeOperation = "source-in";
      x.fillStyle = f.colore;
      x.fillRect(0, 0, FW, FH);
      f.c.dataset.pronta = "1";
    }
    requestAnimationFrame(giro);
  }
  requestAnimationFrame(giro);

  /* ---------- rulli: ogni cifra scorre una volta, poi torna testo semplice ---------- */
  function rulli(radice) {
    radice.querySelectorAll("[data-rullo]").forEach((el) => {
      const chiave = el.dataset.rullo;
      if (visti.has(chiave) || fermo.matches) return;
      visti.add(chiave);
      const testo = el.textContent;
      el.setAttribute("aria-label", testo);
      el.innerHTML = [...testo].map((ch) => /\d/.test(ch)
        ? `<span class="rullo" aria-hidden="true"><span style="--d:${ch}">${"0123456789".split("").map((d) => `<i>${d}</i>`).join("")}</span></span>`
        : `<span aria-hidden="true">${ch}</span>`).join("");
      requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add("gira")));
      setTimeout(() => {
        el.textContent = testo;
        el.classList.remove("gira");
        el.removeAttribute("aria-label");
      }, 420);
    });
  }

  const primaVolta = (chiave) => {
    if (visti.has(chiave) || fermo.matches) return "";
    visti.add(chiave);
    return " costruisci";
  };

  /* ---------- profilo della seduta: larghezza = tempo, altezza = sforzo ---------- */
  const ALTEZZA = { z1: 0.24, z2: 0.46, z3: 0.72, z4: 1 };

  function profilo({ sel = -1, classe = "", chiave = "" } = {}) {
    const s = P.seduta;
    return `<div class="profilo ${classe}${chiave ? primaVolta(chiave) : ""}" aria-hidden="true">${s.fasi.map((f, i) =>
      `<i class="seg ${f.zona}${sel >= 0 && sel !== i ? " spento" : ""}${sel === i ? " scelto" : ""}" style="flex:${f.sec} 1 0;--h:${ALTEZZA[f.zona]};--i:${i}"></i>`,
    ).join("")}</div>`;
  }

  /* didascalia sotto il profilo, allineata sui tempi veri */
  function didascalia() {
    const s = P.seduta, pct = (v) => `${(v / s.sec) * 100}%`;
    const warm = s.fasi[0].sec, cool = s.fasi[s.fasi.length - 1].sec;
    return `<div class="didascalia"><span style="width:${pct(warm)}">15 min facili</span><span class="centro" style="width:${pct(s.sec - warm - cool)}">6 × 800 m<span class="rec">, recupero 2 min</span></span><span class="fine" style="width:${pct(cool)}">10 min</span></div>`;
  }

  /* ---------- settimana: sette colonne o sette righe ---------- */
  function settimana({ oggi, fatti = {}, settimana: w = P.SETT, doppia = false, km: nuovi = {} }) {
    const sett = P.piano[w];
    const max = Math.max(...sett.giorni.map((g) => g.km));
    return `<ol class="settimana" aria-label="Settimana ${sett.n}, ${sett.date}">${sett.giorni.map((g, i) => {
      const t = P.TIPI[g.tipo], fatto = fatti[i] != null;
      const valore = g.km ? P.km(fatto ? fatti[i] : nuovi[i] ?? g.km) : (g.tipo === "forza" ? "40 min" : "");
      const stato = i === oggi ? "e-oggi" : fatto ? "fatto" : "";
      const due = doppia && i === oggi ? P.oggi.doppia : null;
      return `<li class="${stato} t-${g.tipo}${due ? " doppia" : ""}" ${i === oggi ? 'aria-current="date"' : ""}>
        <span class="g"><span class="corto">${P.GIORNI[i]}</span></span>
        <span class="barra" aria-hidden="true"><i class="${t.zona}${t.punte ? " punte" : ""}" style="--v:${g.km ? g.km / max : 0}"></i></span>
        <span class="tipo">${t.breve || t.nome}${due ? ` + ${due.nome.toLowerCase()}` : ""}${fatto ? '<span class="vh">, fatto</span>' : ""}</span>
        <b class="v">${valore}</b>
        <span class="spunta" aria-hidden="true">${fatto ? "✓" : ""}</span>
      </li>`;
    }).join("")}</ol>`;
  }

  /* ---------- lettura diretta: un'area che si tocca, si trascina o si muove con le frecce ---------- */
  function scorri(el, { n, valore, scegli, daPunto }) {
    let i = valore;
    const vai = (k) => {
      k = Math.max(0, Math.min(n - 1, k));
      if (k === i) return;
      i = k;
      scegli(i);
    };
    const punto = (e) => {
      const r = el.getBoundingClientRect();
      const x = Math.max(0, Math.min(0.9999, (e.clientX - r.left) / r.width));
      vai(daPunto ? daPunto(x) : Math.floor(x * n));
    };
    el.addEventListener("pointerdown", (e) => { el.setPointerCapture(e.pointerId); punto(e); });
    el.addEventListener("pointermove", (e) => {
      if (e.pointerType === "mouse" || el.hasPointerCapture(e.pointerId)) punto(e);
    });
    el.addEventListener("keydown", (e) => {
      const passi = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, Home: -n, End: n };
      if (e.key in passi) { e.preventDefault(); vai(i + passi[e.key]); }
    });
    return { vai, get i() { return i; } };
  }

  window.UI = { figura, montaFigure, ridipingi, rulli, primaVolta, profilo, didascalia, settimana, scorri, fermo, ALTEZZA };
})();
