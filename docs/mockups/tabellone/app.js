/* Indirizzi #schermata?chiave=valore, temi, fogli e barra di anteprima. */
(function () {
  "use strict";
  const U = window.UI;
  const NOMI = [["oggi", "1 · Oggi"], ["oggi-avviso", "1 · Oggi, con avviso"], ["oggi-doppia", "1 · Oggi, due attività"], ["riposo", "2 · Oggi, riposo"], ["piano", "3 · Piano"], ["seduta", "4 · Seduta"], ["dopo", "5 · Dopo corsa"], ["progressi", "6 · Progressi"], ["nuovo-1", "7 · Nuovo piano 1"], ["nuovo-2", "7 · Nuovo piano 2"], ["nuovo-3", "7 · Nuovo piano 3"], ["nuovo-pronto", "7 · Piano pronto"], ["settimana", "8 · Settimana chiusa"], ["caricamento", "8 · Caricamento"], ["vuoto", "8 · Nessun piano"], ["errore", "8 · Senza rete"]];
  const TEMI = ["carta", "grafite", "notte"];
  const cerca = new URLSearchParams(location.search);
  const incorniciato = cerca.has("cornice");
  const main = document.getElementById("schermata");
  const fogli = { aggiungi: document.getElementById("f-aggiungi"), profilo: document.getElementById("f-profilo") };
  const contesto = document.getElementById("f-contesto");
  let apertoDa = "";
  let tema = "carta", corrente = "", chiaveCorrente = "";

  function leggi() {
    const [nome, q] = location.hash.slice(1).split("?");
    return { nome: window.SCHERMATE[nome] ? nome : "oggi", q: Object.fromEntries(new URLSearchParams(q || "")) };
  }
  const scrivi = (nome, q) => {
    const s = new URLSearchParams(q).toString();
    return `#${nome}${s ? "?" + s : ""}`;
  };
  function param(chiave, valore) {
    const { nome, q } = leggi();
    if (valore == null) delete q[chiave]; else q[chiave] = valore;
    history.replaceState(null, "", scrivi(nome, q));
    chiaveCorrente = chiaveDi(nome, q);
    avvisaCornice();
  }
  /* il fuoco va al foglio, non al primo bottone: Tab parte da lì */
  const apriFoglio = (d) => { if (!d.open) { d.showModal(); d.focus(); } };
  /* fogli fissi (Aggiungi, profilo) e fogli della schermata, riempiti al momento */
  function apri(nome) {
    if (fogli[nome]) { fogli[nome].dataset.foglio = nome; return apriFoglio(fogli[nome]); }
    const f = window.FOGLI[nome]?.();
    if (!f) return;
    if (contesto.open && contesto.dataset.foglio === nome) return;
    contesto.dataset.foglio = nome;
    document.getElementById("t-ctx").textContent = f.titolo;
    const corpo = document.getElementById("ctx-corpo");
    corpo.innerHTML = f.html;
    apriFoglio(contesto);
    f.monta?.(corpo.querySelector("form"), (ridisegna) => {
      contesto.close();
      if (ridisegna) { const l = leggi(); delete l.q.foglio; disegna(l.nome, l.q); main.querySelector(`[data-foglio="${apertoDa}"]`)?.focus(); }
    }, corpo);
  }
  /* ciò che cambia il disegno: tutto tranne il foglio aperto e il tema */
  const chiaveDi = (nome, q) => `${nome}|${["sett", "fase", "tipo", "garmin", "per"].map((k) => q[k] || "").join("|")}`;

  function vestiTema(t) {
    tema = t;
    document.documentElement.dataset.tema = t;
    document.querySelector('meta[name="theme-color"]').content = getComputedStyle(document.documentElement).getPropertyValue("--fondo").trim();
    document.querySelectorAll('input[name^="tema"]').forEach((i) => { i.checked = i.value === t; });
    U.ridipingi();
  }

  function disegna(nome, q) {
    const s = window.SCHERMATE[nome](q);
    main.innerHTML = s.html;
    document.body.dataset.schermata = nome;
    document.body.classList.toggle("flusso", !!s.flusso);
    document.title = `${s.titolo} · Passo`;
    document.querySelector(".esci").textContent = nome === "settimana" ? "Chiudi" : "Esci";
    const voce = { piano: "piano", progressi: "progressi" }[nome] || "oggi";
    document.querySelectorAll("[data-voce]").forEach((a) => (a.dataset.voce === voce ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
    U.montaFigure();
    s.monta?.(main);
    U.rulli(main);
  }

  function vai() {
    const { nome, q } = leggi();
    const nuovoTema = TEMI.includes(q.tema) ? q.tema : tema;
    if (nuovoTema !== tema) vestiTema(nuovoTema);
    if (nuovoTema !== "carta" && !q.tema) { q.tema = nuovoTema; history.replaceState(null, "", scrivi(nome, q)); }
    const chiave = chiaveDi(nome, q);
    if (chiave !== chiaveCorrente) {
      const condiviso = [corrente, nome].sort().join() === "oggi,seduta" && document.startViewTransition && !U.fermo.matches;
      const cambiata = corrente !== nome, prima = corrente;
      const fai = () => {
        disegna(nome, q);
        if (cambiata) { window.scrollTo(0, 0); if (prima) main.focus({ preventScroll: true }); }
      };
      corrente = nome;
      chiaveCorrente = chiave;
      if (condiviso) document.startViewTransition(fai); else fai();
    }
    for (const d of [...Object.values(fogli), contesto]) if (d.open && d.dataset.foglio !== q.foglio) d.close();
    if (q.foglio) apri(q.foglio);
    const sel = document.getElementById("p-schermata");
    if (sel) sel.value = nome;
    avvisaCornice();
  }

  /* fogli: l'indirizzo comanda, il dialog gestisce fuoco ed Esc */
  document.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-foglio]");
    if (!b) return;
    apertoDa = b.dataset.foglio;
    param("foglio", b.dataset.foglio);
    apri(b.dataset.foglio);
  });
  [...Object.values(fogli), contesto].forEach((d) => {
    d.addEventListener("close", () => { if (leggi().q.foglio === d.dataset.foglio) param("foglio", null); });
    d.addEventListener("click", (e) => { if (e.target === d || e.target.closest("[data-chiudi], a")) d.close(); });
  });
  document.querySelectorAll("[data-finto]").forEach((b) => { b.onclick = () => { document.getElementById("finto").textContent = "Nel prototipo questa strada si ferma qui."; }; });
  document.querySelectorAll('input[name="tema"]').forEach((i) => { i.onchange = () => { vestiTema(i.value); param("tema", i.value === "carta" ? null : i.value); }; });

  /* barra di anteprima, fuori dal disegno */
  const barra = document.getElementById("anteprima-barra");
  const cornice = document.getElementById("cornice");
  function avvisaCornice() {
    if (incorniciato && parent !== window) parent.postMessage({ passo: location.hash }, location.origin === "null" ? "*" : location.origin);
  }
  if (incorniciato || cerca.has("pulito")) barra.remove();
  else {
    document.body.classList.add("con-barra");
    const sel = document.getElementById("p-schermata");
    sel.innerHTML = NOMI.map(([v, t]) => `<option value="${v}">${t}</option>`).join("");
    sel.onchange = () => { location.hash = sel.value; };
    document.querySelectorAll('input[name="tema-barra"]').forEach((i) => { i.onchange = () => { vestiTema(i.value); param("tema", i.value === "carta" ? null : i.value); if (cornice.src) cornice.contentWindow.location.hash = location.hash; }; });
    const tel = document.getElementById("p-telefono");
    tel.onclick = () => {
      const si = tel.getAttribute("aria-pressed") !== "true";
      tel.setAttribute("aria-pressed", String(si));
      document.body.classList.toggle("in-telefono", si);
      if (si) cornice.src = `index.html?cornice${location.hash}`; else cornice.removeAttribute("src");
    };
    addEventListener("hashchange", () => { if (cornice.src && cornice.contentWindow.location.hash !== location.hash) cornice.contentWindow.location.hash = location.hash; });
    addEventListener("message", (e) => {
      if (!e.data?.passo || e.source !== cornice.contentWindow) return;
      history.replaceState(null, "", e.data.passo);
      sel.value = leggi().nome;
    });
  }

  window.APP = { param };
  addEventListener("hashchange", vai);
  document.getElementById("salta").onclick = (e) => { e.preventDefault(); main.focus(); };
  const iniziale = leggi().q.tema;
  vestiTema(TEMI.includes(iniziale) ? iniziale : "carta");
  vai();
})();
