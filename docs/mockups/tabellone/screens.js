/* Le schermate e i fogli. Ognuno ritorna l'HTML e, se serve, collega i comportamenti. */
(function () {
  "use strict";
  const P = window.PASSO, U = window.UI;
  const { km, passo, durata, tempo } = P;
  /* ciò che l'utente ha risposto in questa visita */
  const stato = {
    sforzo: "", checkin: null, proposta: "", spostata: "", breve: false, invio: "", avvisoSeduta: "",
    generazione: false, attivato: false, garminNuovo: false,
    onb: { meta: "mezza", data: "2027-03-21", giorni: [1, 3, 5, 6], min: 60, forza: true, da: "1–3 anni", ora: null, lunga: null, dolori: null },
  };
  const migliaia = (v) => String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ".");

  /* ---------- Oggi: pezzi ---------- */
  /* registro del giorno: numero, frase, cosa si può fare. Una riga, non una scheda. */
  function righeGiorno(prontezza, frase) {
    const c = P.oggi.cibo;
    return `<ul class="righe">
      <li><button type="button" data-foglio="checkin" aria-haspopup="dialog"><b class="n">${prontezza}</b><span class="t"><span class="vh">Prontezza. </span>${stato.checkin ? `Segnato: ${stato.checkin}.` : frase}</span><span class="az">${stato.checkin ? "Cambia" : "Come stai?"}</span></button></li>
      <li><button type="button" data-foglio="cibo" aria-haspopup="dialog"><b class="n">${migliaia(c.kcal)}</b><span class="t">kcal di ${migliaia(c.obiettivo)}</span><span class="az">Cibo</span></button></li>
    </ul>`;
  }

  /* un solo avviso alla volta: la proposta di adattamento vince sull'orologio fermo */
  function avviso(tipo) {
    const a = P.oggi[tipo];
    if (tipo === "proposta" && stato.proposta) {
      return `<div class="avviso fatto" role="status"><span><b>${stato.proposta === "si" ? "Domenica ora è di 14 km." : "Domenica resta di 16 km."}</b> ${stato.proposta === "si" ? "Il Garmin si aggiorna da solo." : "Non cambiamo niente."}</span></div>`;
    }
    return `<div class="avviso"><button type="button" data-foglio="${tipo}" aria-haspopup="dialog"><span><b>${a.titolo}</b> <small>${a.perche}</small></span><span class="az">${tipo === "proposta" ? "Decidi" : "Come fare"}</span></button></div>`;
  }

  /* ---------- 1. Oggi ---------- */
  function oggi(q, variante = "") {
    const s = P.seduta, w = P.piano[P.SETT];
    const tipo = variante === "avviso" ? (q.tipo === "orologio" ? "orologio" : "proposta") : "";
    const doppia = variante === "doppia";
    const d = P.oggi.doppia;
    const fatti = { 1: w.fatti, 2: 0 };
    const righe = righeGiorno(74, "Hai recuperato bene.");
    return { titolo: "Oggi", html: `
    <div class="s-oggi${tipo ? " ha-avviso" : ""}${doppia ? " ha-doppia" : ""}">
      <section class="striscia" aria-labelledby="t-sett">
        <h2 id="t-sett" class="solo-pc">Questa settimana</h2>
        ${U.settimana({ oggi: 3, fatti, doppia, km: stato.proposta === "si" ? { 6: 14 } : {} })}
        <p class="totale solo-pc"><b>${km(w.fatti)}</b> di ${km(w.km)} km</p>
        <div class="solo-pc">${righe}</div>
      </section>
      <div class="colonna">
        ${tipo ? avviso(tipo) : ""}
        <section class="eroe" aria-labelledby="t-oggi">
          ${U.figura("intervals", "vt-fig")}
          <p class="quando">Giovedì 4 febbraio</p>
          <h1 id="t-oggi" class="titolo">Ripetute</h1>
          ${tipo === "orologio" ? "" : '<p class="su-garmin"><span aria-hidden="true">✓</span> Sul tuo Garmin</p>'}
          <p class="gigante vt-num" data-rullo="oggi">6×800</p>
          <p class="ritmo">a <b>4:35</b> al km</p>
        </section>
        <section class="forma" aria-label="Forma della seduta">
          <a class="forma-link vt-profilo" href="#seduta" tabindex="-1">${U.profilo({ chiave: "oggi-blocchi" })}</a>
          ${U.didascalia()}
        </section>
        <section class="azione">
          <dl class="dati"><div><dt>Distanza</dt><dd>${km(s.km)} <small>km</small></dd></div><div><dt>Durata</dt><dd>${s.sec / 60} <small>min</small></dd></div></dl>
          <a class="btn" href="#seduta">Apri la seduta</a>
          ${doppia ? `<button type="button" class="poi" data-foglio="doppia" aria-haspopup="dialog"><i aria-hidden="true"></i><span>Alle ${d.ora} anche <b>${d.nome.toLowerCase()}, ${d.min} min</b></span><span class="az">Apri</span></button>` : ""}
        </section>
        <div class="solo-tel">${righe}</div>
      </div>
    </div>` };
  }

  /* ---------- 2. Oggi, riposo ---------- */
  function riposo() {
    const w = P.piano[P.SETT], fatti = { 1: w.fatti, 2: 0, 3: P.fatta.km };
    const tot = P.somma([w.fatti, P.fatta.km]);
    return { titolo: "Oggi, riposo", html: `
    <div class="s-oggi s-riposo">
      <section class="striscia" aria-labelledby="t-sett">
        <h2 id="t-sett" class="solo-pc">Questa settimana</h2>
        ${U.settimana({ oggi: 4, fatti })}
        <p class="totale solo-pc"><b>${km(tot)}</b> di ${km(w.km)} km</p>
      </section>
      <div class="colonna">
        <section class="eroe" aria-labelledby="t-oggi">
          <p class="quando">Venerdì 5 febbraio</p>
          <h1 id="t-oggi" class="gigante parola">Riposo</h1>
          <p class="ritmo">Le gambe assorbono le ripetute di ieri.</p>
          ${U.figura("recover")}
        </section>
        <section class="riepilogo" aria-label="Settimana e domani">
          <div class="fila solo-tel-fila"><span class="eti">Fatti in settimana</span><p><b data-rullo="riposo">${km(tot)}</b> <span>di ${km(w.km)} km</span></p>
            <span class="avanzo" aria-hidden="true"><i style="width:${(tot / w.km) * 100}%"></i></span></div>
          <div class="fila domani"><span class="eti">Domani</span><p><b>7</b> <span>km facili e 4 allunghi</span></p></div>
          ${righeGiorno(68, "Recuperi per domenica.")}
        </section>
        <section class="azione"><a class="link" href="#piano">Guarda la settimana</a></section>
      </div>
    </div>` };
  }

  /* ---------- 3. Piano ---------- */
  function piano(q) {
    let sel = Math.min(12, Math.max(1, Number(q.sett) || 6)) - 1;
    const max = Math.max(...P.piano.map((w) => w.km));
    const maxGiorno = 21.1;
    const curva = `<div class="curva${U.primaVolta("piano-curva")}" role="slider" tabindex="0" aria-label="Volume per settimana" aria-valuemin="1" aria-valuemax="12">
      ${P.piano.map((w, i) => `<span class="col ${i < 5 ? "fatta" : ""} ${i === 5 ? "ora" : ""}" data-i="${i}" aria-hidden="true">
        <b>${km(i < 5 ? w.fatti : w.km)}</b><i style="--v:${w.km / max};--f:${(w.fatti || 0) / max};--i:${i}"></i><small>${w.n}</small></span>`).join("")}
    </div>
    <div class="fasi-piano" aria-hidden="true">${[["Base", 3], ["Scarico", 1], ["Costruzione", 3], ["Scarico", 1], ["Picco", 2], ["Rifinitura", 1], ["Gara", 1]]
      .map(([n, k]) => `<span style="flex:${k}"><em>${n}</em></span>`).join("")}</div>`;
    const punte = (t) => (t.punte ? " punte" : "");

    const riga = (w, i) => {
      const passata = i < 5, ora = i === 5;
      return `<li class="sett ${passata ? "passata" : ""} ${ora ? "ora" : ""}" data-i="${i}">
        <button type="button" class="sett-testa" aria-expanded="false">
          <span class="sett-n"><b>Settimana ${w.n}</b><small>${w.date}</small></span>
          <span class="mini" aria-hidden="true">${w.giorni.map((g) => `<i class="${P.TIPI[g.tipo].zona}${punte(P.TIPI[g.tipo])} t-${g.tipo}" style="--v:${g.km / maxGiorno}"></i>`).join("")}</span>
          <span class="sett-km"><b>${km(passata ? w.fatti : w.km)}</b> km</span>
        </button>
        <ol class="sett-giorni">${w.giorni.map((g, k) => {
          const t = P.TIPI[g.tipo];
          const fatto = passata ? g.km > 0 || g.tipo === "forza" : ora && (k === 1 || k === 2);
          const muove = !passata && !fatto && g.km > 0 && g.tipo !== "gara" && !(ora && k === 3);
          return `<li class="t-${g.tipo} ${fatto ? "fatto" : ""} ${ora && k === 3 ? "e-oggi" : ""}" ${muove ? 'draggable="true" data-muove title="Trascina su un altro giorno"' : ""}>
            <span class="g">${P.GIORNI[k]} <span class="num">${g.data.getUTCDate()}</span></span>
            <span class="tacca ${t.zona}${punte(t)}" aria-hidden="true"></span>
            <span class="tipo">${t.breve || t.nome}${fatto ? '<span class="vh">, fatto</span>' : ""}</span>
            <b class="v">${g.km ? km(g.fatto ?? g.km) : g.tipo === "forza" ? "40 min" : ""}</b>
            <span class="presa" aria-hidden="true">${muove ? "⠿" : fatto ? "✓" : ""}</span>
          </li>`;
        }).join("")}</ol>
      </li>`;
    };

    return { titolo: "Piano", html: `
    <div class="piano">
      <header class="piano-testa">
        <div class="piano-titolo"><h1 class="titolo">Piano</h1><p>${P.gara.nome}, ${P.gara.data}. Mancano ${P.gara.tra} giorni.</p></div>
        <p class="volume" aria-live="polite"><b class="gigante" data-rullo="piano"></b><span class="volume-eti"></span></p>
        <div class="curva-box">${curva}</div>
      </header>
      <section aria-label="Settimane">
        <div class="colonne" aria-hidden="true"><span></span>${P.GIORNI_LUNGHI.map((g) => `<span>${g}</span>`).join("")}<span>km</span></div>
        <button type="button" class="link passate" aria-expanded="false">Mostra le 5 settimane fatte</button>
        <ol class="settimane">${P.piano.map(riga).join("")}</ol>
        <div class="piede-piano">
          <p class="chiave-colori">Colore e altezza dicono lo sforzo: <span><i class="z1"></i>recupero</span> <span><i class="z2"></i>facile</span> <span><i class="z3"></i>medio</span> <span><i class="z4"></i>veloce</span> <span><i class="z2 punte"></i>allunghi: facile con punte veloci</span></p>
          <p class="nota" role="status">Le sedute future si spostano trascinandole.</p>
        </div>
      </section>
    </div>`, monta(root) {
      const box = root.querySelector(".curva"), cols = [...box.querySelectorAll(".col")];
      const righe = [...root.querySelectorAll(".sett")];
      const num = root.querySelector(".volume b"), eti = root.querySelector(".volume-eti");
      const apri = (i, si) => {
        righe[i].classList.toggle("aperta", si);
        righe[i].querySelector(".sett-testa").setAttribute("aria-expanded", String(si));
      };
      const scegli = (i, url = true) => {
        sel = i;
        const w = P.piano[i];
        cols.forEach((c, k) => c.classList.toggle("sel", k === i));
        num.textContent = km(i < 5 ? w.fatti : w.km);
        eti.textContent = i < 5 ? `km fatti, settimana ${w.n} di 12` : i === 5 ? "km in questa settimana, la 6 di 12" : `km in programma, settimana ${w.n} di 12`;
        box.setAttribute("aria-valuenow", w.n);
        box.setAttribute("aria-valuetext", `Settimana ${w.n}, ${w.date}: ${num.textContent} chilometri, ${w.fase}`);
        righe.forEach((r, k) => r.classList.toggle("scelta", k === i));
        if (url) window.APP.param("sett", i === 5 ? null : i + 1);
      };
      scegli(sel, false);
      const aperte = (si) => {
        root.querySelector(".piano").classList.toggle("tutte", si);
        const b = root.querySelector(".passate");
        b.setAttribute("aria-expanded", String(si));
        b.textContent = si ? "Nascondi le settimane fatte" : "Mostra le 5 settimane fatte";
      };
      if (sel < 5) aperte(true);
      apri(sel, true);
      U.scorri(box, { n: 12, valore: sel, scegli: (i) => {
        if (i < 5) aperte(true);
        righe.forEach((_, k) => apri(k, k === i));
        scegli(i);
      } });
      root.querySelector(".passate").onclick = (e) => aperte(e.currentTarget.getAttribute("aria-expanded") !== "true");
      righe.forEach((r, i) => { r.querySelector(".sett-testa").onclick = () => {
        const si = !r.classList.contains("aperta");
        apri(i, si);
        if (si) scegli(i);
      }; });
      const nota = root.querySelector(".nota");
      root.querySelectorAll("[data-muove]").forEach((li) => {
        li.ondragstart = (e) => { e.dataTransfer.setData("text/plain", ""); li.classList.add("preso"); nota.textContent = "Lasciala su un altro giorno. Nel prototipo non si salva."; };
        li.ondragend = () => { li.classList.remove("preso"); nota.textContent = "Le sedute future si spostano trascinandole."; };
      });
    } };
  }

  /* ---------- 4. Dettaglio seduta ---------- */
  /* l'invio è automatico: si mostra solo dove sta la seduta; il bottone c'è solo se è fallito */
  function garmin(come) {
    if (come === "invio") return '<p class="garmin g-invio" role="status"><span class="palette" aria-hidden="true"><i></i><i></i><i></i></span><b>Invio in corso</b></p>';
    if (come === "errore") return '<div class="garmin g-errore" role="status"><p><span aria-hidden="true">!</span><b>Non inviata</b></p><button type="button" class="btn riprova">Riprova</button></div>';
    return '<p class="garmin g-ok" role="status"><span aria-hidden="true">✓</span><b>Sul tuo Garmin</b></p>';
  }

  function seduta(q) {
    const s = P.seduta;
    let sel = Math.min(s.fasi.length - 1, Math.max(0, q.fase != null ? Number(q.fase) - 1 || 0 : 1));
    const come = stato.invio || (["invio", "errore"].includes(q.garmin) ? q.garmin : "ok");
    return { titolo: "Seduta di ripetute", html: `
    <div class="seduta">
      <header class="sed-testa">
        <a class="indietro" href="#oggi"><span aria-hidden="true">‹</span> Oggi</a>
        <h1><span class="titolo">Ripetute</span> <span class="titolo-num vt-num">6×800</span></h1>
        <p class="sotto">Giovedì 4 febbraio · ${km(s.km)} km · ${s.sec / 60} min</p>
        <div class="dove">${garmin(come)}</div>
        <p class="esito" role="status">${stato.avvisoSeduta}</p>
      </header>
      <section class="fase" aria-live="polite">
        ${U.figura(s.fasi[sel].figura, "vt-fig")}
        <p class="fase-nome"></p>
        <p class="gigante"></p>
        <p class="ritmo"></p>
      </section>
      <section class="nav-fasi" aria-label="Profilo dello sforzo">
        <div class="scorrevole vt-profilo" role="slider" tabindex="0" aria-label="Fase della seduta" aria-valuemin="1" aria-valuemax="${s.fasi.length}">
          ${U.profilo({ sel, classe: "alto" })}
        </div>
        <div class="asse" aria-hidden="true">${[0, 15, 30, 45, 57].map((m) => `<span style="left:${((m * 60) / s.sec) * 100}%">${m}${m === 57 ? " min" : ""}</span>`).join("")}</div>
      </section>
      <section class="elenco" aria-label="Fasi, passi e tempi">
        <ol>
          <li><button type="button" data-fase="0"><i class="z2"></i><span>Riscaldamento</span><span>15 min</span><b>6:00</b></button></li>
          <li class="gruppo"><p>6 volte</p>
            <button type="button" data-fase="rip"><i class="z4"></i><span>800 m</span><span>3:40</span><b>4:35</b></button>
            <button type="button" data-fase="rec"><i class="z1"></i><span>Recupero, corsa lenta</span><span>2 min</span><b>6:40</b></button>
          </li>
          <li><button type="button" data-fase="${s.fasi.length - 1}"><i class="z2"></i><span>Defaticamento</span><span>10 min</span><b>6:15</b></button></li>
        </ol>
      </section>
      <section class="azioni-seduta" aria-label="Cambia la seduta">
        <button type="button" data-foglio="sposta" aria-haspopup="dialog"><b>Sposta</b><span>Un altro giorno</span></button>
        <button type="button" data-foglio="modifica" aria-haspopup="dialog"><b>Modifica</b><span>Ripetute, passi, recuperi</span></button>
        <button type="button" data-foglio="breve" aria-haspopup="dialog"><b>Versione breve</b><span>43 minuti</span></button>
        <button type="button" data-foglio="elimina" aria-haspopup="dialog"><b>Elimina</b><span>Anche dal Garmin</span></button>
      </section>
    </div>`, monta(root) {
      const el = root.querySelector(".scorrevole"), segs = [...el.querySelectorAll(".seg")];
      const fig = root.querySelector(".fase canvas");
      const righe = [...root.querySelectorAll("[data-fase]")];
      const mostra = (i, url = true) => {
        sel = i;
        const f = s.fasi[i];
        segs.forEach((x, k) => { x.classList.toggle("scelto", k === i); x.classList.toggle("spento", k !== i); });
        root.querySelector(".fase-nome").textContent = f.nome;
        root.querySelector(".fase .gigante").textContent = passo(f.passo);
        root.querySelector(".fase .ritmo").innerHTML = `al km, per <b>${f.rip ? "800 m in " + durata(f.sec) : durata(f.sec)}</b>`;
        fig.dataset.figura = f.figura;
        el.setAttribute("aria-valuenow", i + 1);
        el.setAttribute("aria-valuetext", `${f.nome}: ${durata(f.sec)} a ${passo(f.passo)} al chilometro`);
        righe.forEach((r) => {
          const v = r.dataset.fase;
          const on = v === "rip" ? !!f.rip : v === "rec" ? f.zona === "z1" : Number(v) === i;
          r.setAttribute("aria-pressed", String(on));
        });
        if (url) window.APP.param("fase", i === 1 ? null : i + 1);
      };
      mostra(sel, false);
      /* le fasi corte sono strette: il tocco sceglie in base al tempo sotto il dito */
      const cursore = U.scorri(el, { n: s.fasi.length, valore: sel, scegli: mostra, daPunto: (x) => s.fasi.findIndex((f) => x * s.sec < f.da + f.sec) });
      righe.forEach((r) => { r.onclick = () => cursore.vai(r.dataset.fase === "rip" ? 1 : r.dataset.fase === "rec" ? 2 : Number(r.dataset.fase)); });
      const dove = root.querySelector(".dove");
      const collega = () => {
        const b = dove.querySelector(".riprova");
        if (b) b.onclick = () => { window.APP.param("garmin", null); invia(dove); };
      };
      const invia = (box) => {
        stato.invio = "invio";
        box.innerHTML = garmin("invio");
        setTimeout(() => { stato.invio = ""; if (box.isConnected) box.innerHTML = garmin("ok"); }, 1200);
      };
      collega();
      if (stato.invio === "invio") invia(dove);
    } };
  }

  /* ---------- 5. Dopo corsa ---------- */
  function dopo() {
    const f = P.fatta, s = P.seduta;
    const basso = 285, alto = 265; // secondi al km: in alto il più veloce
    const y = (v) => ((v - alto) / (basso - alto)) * 100;
    const righe = [
      ["Ripetute", "6", "6"],
      ["Passo ripetute", passo(s.passoRip), passo(f.passoMedio)],
      ["Distanza", `${km(s.km)} km`, `${km(f.km)} km`],
      ["Durata", `${s.sec / 60} min`, `${f.sec / 60} min`],
      ["Battito medio", "–", `${f.fc}`],
    ];
    const scelte = ["Facile", "Giusta", "Dura", "Troppo"];
    const nota = { Facile: "La prossima volta possiamo stringere il passo.", Giusta: "Bene così: domenica resta com'è.", Dura: "Segnata. Se domani le gambe pesano, alleggeriamo sabato.", Troppo: "Segnata. Ti proponiamo un sabato più leggero, decidi tu." };
    return { titolo: "Dopo la corsa", html: `
    <div class="dopo-corsa">
      <section class="eroe" aria-labelledby="t-dopo">
        ${U.figura("finish")}
        <p class="quando">Giovedì 4 febbraio, 18:42</p>
        <h1 id="t-dopo" class="titolo">Ripetute fatte</h1>
        <p class="gigante" data-rullo="dopo">${passo(f.passoMedio)}</p>
        <p class="ritmo">al km sugli 800. Previsto <b>${passo(s.passoRip)}</b></p>
      </section>
      <fieldset class="sforzo">
        <legend>Com'è andata?</legend>
        <div class="scelte">${scelte.map((n) => `<label><input type="radio" name="sforzo" value="${n}" ${stato.sforzo === n ? "checked" : ""}><span>${n}</span></label>`).join("")}</div>
        <p class="risposta" role="status">${stato.sforzo ? nota[stato.sforzo] : ""}</p>
      </fieldset>
      <section class="rip" aria-labelledby="t-rip">
        <h2 id="t-rip">Una per una</h2>
        <div class="rip-grafico">
          <div class="banda" style="top:${y(270)}%;height:${y(280) - y(270)}%" aria-hidden="true"></div>
          <ol>${f.ripetute.map((v, i) => `<li><span class="vh">Ripetuta ${i + 1}: </span><span class="punto" style="top:${y(v)}%"><b>${passo(v)}</b></span><small aria-hidden="true">${i + 1}</small></li>`).join("")}</ol>
        </div>
        <p class="legenda">Fascia grigia: previsto, da 4:30 a 4:40 al km.</p>
      </section>
      <section class="confronto">
        <table>
          <caption class="vh">Previsto e fatto</caption>
          <thead><tr><th scope="col"><span class="vh">Misura</span></th><th scope="col">Previsto</th><th scope="col">Fatto</th></tr></thead>
          <tbody>${righe.map(([n, a, b]) => `<tr><th scope="row">${n}</th><td>${a}</td><td>${b}</td></tr>`).join("")}</tbody>
        </table>
      </section>
    </div>`, monta(root) {
      root.querySelector(".sforzo").onchange = (e) => {
        stato.sforzo = e.target.value;
        root.querySelector(".risposta").textContent = nota[stato.sforzo];
      };
    } };
  }

  /* ---------- 6. Progressi ---------- */
  function progressi(q) {
    const g = P.progressi, sett = P.piano;
    let sel = Math.min(6, Math.max(1, Number(q.sett) || 6)) - 1;
    const max = Math.max(...sett.map((w) => w.km));
    const fatti = (i) => sett[i].fatti;
    /* scala del tempo gara: 1:45 – 2:00 */
    const x = (v) => ((v - 6300) / 900) * 100;
    const pMin = 355, pMax = 377, py = (v) => 14 + ((v - pMin) / (pMax - pMin)) * 76;
    const px = (i) => ((i + 0.5) / 6) * 100;
    return { titolo: "Progressi", html: `
    <div class="progressi">
      <section class="eroe" aria-labelledby="t-prog">
        ${U.figura("race")}
        <h1 id="t-prog" class="titolo">Progressi</h1>
        <p class="quando">Alla mezza, oggi, faresti</p>
        <p class="gigante" data-rullo="progressi">${tempo(g.previsione[5])}</p>
        <div class="forbice" role="img" aria-label="Previsione tra ${tempo(g.forbice[0])} e ${tempo(g.forbice[1])}, obiettivo ${tempo(g.obiettivo)}">
          <i class="arco" style="left:${x(g.forbice[0])}%;width:${x(g.forbice[1]) - x(g.forbice[0])}%"></i>
          <i class="stima" style="left:${x(g.previsione[5])}%"></i>
          <i class="bersaglio" style="left:${x(g.obiettivo)}%"></i>
          <span style="left:${x(g.forbice[0])}%">1:48</span><span class="bersaglio-t" style="left:${x(g.obiettivo)}%">obiettivo 1:50</span><span style="left:${x(g.forbice[1])}%">1:55</span>
        </div>
        <p class="ritmo">Ti manca <b>1:40</b>. Sei settimane fa erano 8:20.</p>
      </section>
      <section class="grafico volume-g" aria-labelledby="t-vol">
        <h2 id="t-vol">Volume</h2>
        <p class="lettura" data-let="vol" aria-hidden="true"></p>
        <div class="barre${U.primaVolta("prog-vol")}" role="slider" tabindex="0" aria-label="Chilometri per settimana" aria-valuemin="1" aria-valuemax="12">
          ${sett.map((w, i) => `<span class="col ${i === 5 ? "ora" : ""}" aria-hidden="true"><i class="prev" style="--v:${w.km / max}"></i>${fatti(i) != null ? `<i class="fatto" style="--v:${fatti(i) / max};--i:${i}"></i>` : ""}<small>${w.n}</small></span>`).join("")}
        </div>
        <p class="legenda"><i class="k pieno"></i> fatti <i class="k vuoto"></i> in programma</p>
      </section>
      <section class="grafico passo-g" aria-labelledby="t-passo">
        <h2 id="t-passo">Passo facile</h2>
        <p class="lettura" data-let="passo" aria-hidden="true"></p>
        <div class="linea" role="slider" tabindex="0" aria-label="Passo facile a parità di battito" aria-valuemin="1" aria-valuemax="6">
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><polyline points="${g.passoFacile.map((v, i) => `${px(i)},${py(v)}`).join(" ")}"/></svg>
          ${g.passoFacile.map((v, i) => `<i class="p" style="left:${px(i)}%;top:${py(v)}%" aria-hidden="true"></i><small style="left:${px(i)}%" aria-hidden="true">${i + 1}</small>`).join("")}
        </div>
        <p class="legenda">A 142 battiti. Più in alto, più veloce.</p>
      </section>
      <section class="record" aria-labelledby="t-rec">
        <h2 id="t-rec">Record</h2>
        <table><tbody>${g.record.map(([n, v, d]) => `<tr><th scope="row">${n}</th><td class="v">${v}</td><td>${d}</td></tr>`).join("")}</tbody></table>
      </section>
    </div>`, monta(root) {
      const barre = root.querySelector(".barre"), linea = root.querySelector(".linea");
      const bc = [...barre.querySelectorAll(".col")], punti = [...linea.querySelectorAll(".p")];
      const volume = (i) => {
        bc.forEach((c, k) => c.classList.toggle("sel", k === i));
        const w = sett[i], f = fatti(i);
        const t = f == null ? `<b>${km(w.km)}</b> km in programma, settimana ${w.n}` : `<b>${km(f)}</b> km fatti su ${km(w.km)}, settimana ${w.n}`;
        root.querySelector('[data-let="vol"]').innerHTML = t;
        barre.setAttribute("aria-valuenow", i + 1);
        barre.setAttribute("aria-valuetext", t.replace(/<\/?b>/g, ""));
      };
      const facile = (i) => {
        punti.forEach((p, k) => p.classList.toggle("sel", k === i));
        const d = g.passoFacile[0] - g.passoFacile[i];
        const t = `<b>${passo(g.passoFacile[i])}</b> al km, settimana ${i + 1}${d ? `, ${d} s meglio dell'inizio` : ""}`;
        root.querySelector('[data-let="passo"]').innerHTML = t;
        linea.setAttribute("aria-valuenow", i + 1);
        linea.setAttribute("aria-valuetext", t.replace(/<\/?b>/g, ""));
      };
      volume(sel);
      facile(sel);
      U.scorri(barre, { n: 12, valore: sel, scegli: (i) => { volume(i); window.APP.param("sett", i === 5 ? null : i + 1); } });
      U.scorri(linea, { n: 6, valore: sel, scegli: facile });
    } };
  }

  /* ---------- 7. Nuovo piano ---------- */
  const METE = { "10k": ["10 km", 8, 36, 10], mezza: ["Mezza maratona", 12, 48, 21.1], maratona: ["Maratona", 16, 66, 42.2], forma: ["Stare in forma", 12, 32, 0] };
  const DA = { "Comincio ora": 0.62, "Meno di un anno": 0.82, "1–3 anni": 1, "Più di 3 anni": 1.1 };
  /* minuti a settimana e uscita più lunga: il calcolo del piano parte da qui */
  const ORA = [[45, "Meno di 1 ora"], [90, "1–2 ore"], [150, "2–3 ore"], [210, "3–4 ore"], [270, "Più di 4 ore"]];
  const LUNGA = [[30, "30 min"], [45, "45 min"], [60, "1 ora"], [90, "1 ora e mezza o più"]];
  const F_ORA = { 45: 0.6, 90: 0.8, 150: 1, 210: 1.1, 270: 1.18 };
  const DOLORI = ["Nessuno", "Ginocchio", "Stinco", "Caviglia", "Polpaccio", "Piede"];

  function anteprima(o) {
    const [nome, , picco, gara] = METE[o.meta];
    let n = METE[o.meta][1];
    if (o.meta !== "forma" && o.data) {
      const settimane = Math.ceil((Date.parse(o.data) - P.data(0, 0).getTime()) / 6048e5);
      if (Number.isFinite(settimane)) n = Math.max(4, Math.min(24, settimane));
    }
    const ora = o.ora ?? 150, lunga = o.lunga ?? 60;
    const dolori = (o.dolori || []).filter((d) => d !== "Nessuno").length > 0;
    const base = o.meta === "mezza" && n === 12 && o.giorni.join() === "1,3,5,6" && o.min === 60 && o.da === "1–3 anni" && ora === 150 && lunga === 60 && !dolori;
    const gg = o.giorni.length;
    const lungo = o.giorni.includes(6) ? 6 : o.giorni.includes(5) ? 5 : o.giorni[gg - 1];
    const fattore = (({ 2: 0.62, 3: 0.82, 4: 1, 5: 1.1, 6: 1.16, 7: 1.2 })[gg] || 1) * DA[o.da] * F_ORA[ora] * (dolori ? 0.9 : 1);
    const forme = P.piano.slice(0, 11).map((w) => w.km / 48);
    const settimane = Array.from({ length: n }, (_, i) => {
      if (base) return P.piano[i].giorni.map((g) => g.km);
      const u = n > 1 ? (i / (n - 1)) * 10 : 0, a = Math.floor(u), v = forme[a] + (forme[Math.min(10, a + 1)] - forme[a]) * (u - a);
      let obiettivo = picco * v * fattore;
      if (dolori && i < 3) obiettivo *= 0.85;
      const km7 = [0, 0, 0, 0, 0, 0, 0];
      const tetto = (g) => (g >= 5 ? 99 : Math.floor((o.min / 6.1) * 2) / 2);
      km7[lungo] = Math.min(tetto(lungo) * 1.4, Math.round(obiettivo * (gg <= 2 ? 0.55 : 0.4) * 2) / 2);
      if (i === 0) km7[lungo] = Math.min(km7[lungo], Math.round((lunga / 6) * 2) / 2);
      const resto = o.giorni.filter((g) => g !== lungo);
      resto.forEach((g) => { km7[g] = Math.max(3, Math.min(tetto(g), Math.round(((obiettivo - km7[lungo]) / resto.length) * 2) / 2)); });
      if (gara && i === n - 1) { km7.fill(0); resto.slice(0, 2).forEach((g) => { km7[g] = 5; }); km7[6] = gara; }
      return km7;
    });
    const totali = settimane.map((w) => P.somma(w));
    const iPicco = totali.reduce((m, v, i) => (!(gara && i === n - 1) && v > totali[m] ? i : m), 0);
    return { nome, n, totali, iPicco, settimane, lungo };
  }

  const scelta = (nome, valori, attuale, tipo = "radio") => `<div class="scelte ${nome}">${valori.map(([v, t]) => `<label><input type="${tipo}" name="${nome}" value="${v}" ${
    (tipo === "radio" ? String(attuale) === String(v) : (attuale || []).map(String).includes(String(v))) ? "checked" : ""}><span>${t}</span></label>`).join("")}</div>`;

  const colore = (o, g, v) => (v ? (g === 3 && o.da !== "Comincio ora" ? "z4" : "z2") : "");

  function nuovo(passoN) {
    const o = stato.onb;
    const domande = [
      `<fieldset><legend>Cosa prepari?</legend>${scelta("meta", [["10k", "10 km"], ["mezza", "Mezza maratona"], ["maratona", "Maratona"], ["forma", "Stare in forma"]], o.meta)}</fieldset>
       <label class="campo quando-gara"><span>Giorno della gara</span><input type="date" name="data" value="${o.data}" min="2027-02-01" max="2027-06-13"></label>`,
      `<fieldset><legend>Quanto corri adesso, a settimana?</legend>${scelta("ora", ORA, o.ora)}</fieldset>
       <fieldset><legend>La tua uscita più lunga, nell'ultimo mese?</legend>${scelta("lunga", LUNGA, o.lunga)}</fieldset>
       <fieldset><legend>Da quanto corri?</legend>${scelta("da", Object.keys(DA).map((k) => [k, k]), o.da)}</fieldset>`,
      `<fieldset><legend>In che giorni corri?</legend>${scelta("giorni", P.GIORNI.map((g, i) => [i, g]), o.giorni, "checkbox")}<p class="aiuto aiuto-giorni" role="status">Almeno due giorni.</p></fieldset>
       <fieldset><legend>Quanto tempo nei giorni feriali?</legend>${scelta("min", [[45, "45 min"], [60, "60 min"], [75, "75 min o più"]], o.min)}</fieldset>
       <fieldset><legend>Dolori negli ultimi sei mesi?</legend>${scelta("dolori", DOLORI.map((k) => [k, k]), o.dolori, "checkbox")}</fieldset>
       <label class="spunta-riga"><input type="checkbox" name="forza" ${o.forza ? "checked" : ""}><span>Aggiungi 40 minuti di forza</span></label>`,
    ];
    const titoli = ["Obiettivo", "Da dove parti", "Giorni"];
    return { titolo: `Nuovo piano, passo ${passoN} di 3`, flusso: true, html: `
    <div class="nuovo passo-${passoN}">
      <section class="anteprima" aria-label="Anteprima del piano">
        ${U.figura("laces")}
        <p class="quando">Il tuo piano, mentre rispondi</p>
        <p class="numero" aria-live="polite"><b class="gigante"></b><span class="unita"></span></p>
        <div class="ant-curva" role="img"></div>
        <div class="ant-sett"></div>
      </section>
      <form class="domande" novalidate>
        <p class="avanti-di"><span>${passoN} di 3</span><span class="tacche" aria-hidden="true">${[1, 2, 3].map((k) => `<i class="${k <= passoN ? "on" : ""}"></i>`).join("")}</span></p>
        <h1 class="vh">${titoli[passoN - 1]}</h1>
        ${domande[passoN - 1]}
        <div class="piede">
          <p class="manca" role="alert"></p>
          ${passoN === 3 ? '<p class="credito">Usa 1 credito, te ne restano 3. Poi controlli e confermi.</p>' : ""}
          ${passoN > 1 ? `<a class="btn-linea" href="#nuovo-${passoN - 1}">Indietro</a>` : ""}
          <button type="submit" class="btn">${passoN < 3 ? "Avanti" : "Crea il piano"}</button>
        </div>
      </form>
    </div>`, monta(root) {
      const form = root.querySelector("form");
      let prima = true;
      const aggiorna = () => {
        const a = anteprima(o);
        const attesa = passoN === 2 && (o.ora == null || o.lunga == null);
        const num = attesa ? "?" : [String(a.n), km(a.totali[0]), km(a.totali[a.iPicco])][passoN - 1];
        const unita = attesa ? "Dimmi quanto corri: calcolo la prima settimana."
          : [o.meta === "forma" ? "settimane per stare in forma" : `settimane fino alla gara, ${a.nome.toLowerCase()}`, "km nella prima settimana, da dove sei oggi", `km nella settimana più piena, la ${a.iPicco + 1}`][passoN - 1];
        const b = root.querySelector(".numero b");
        b.textContent = num;
        b.classList.toggle("vuoto", attesa);
        if (!prima && !U.fermo.matches) b.animate([{ transform: "translateY(.18em)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 260, easing: "cubic-bezier(.23,1,.32,1)" });
        prima = false;
        root.querySelector(".unita").textContent = unita;
        const max = Math.max(...a.totali);
        const tipo = passoN === 2 ? 0 : a.iPicco;
        const c = root.querySelector(".ant-curva");
        c.classList.toggle("ipotesi", attesa);
        c.innerHTML = a.totali.map((v, i) => `<i class="${i === tipo && !attesa ? "tipo" : ""}" style="height:${(v / max) * 100}%"></i>`).join("");
        c.setAttribute("aria-label", attesa ? "Volume per settimana, in attesa delle tue risposte" : `Volume per settimana: da ${km(a.totali[0])} a ${km(a.totali[a.iPicco])} chilometri`);
        const giorni = a.settimane[tipo], mg = Math.max(...giorni);
        root.querySelector(".ant-sett").innerHTML = attesa ? "" : `<p class="eti">Settimana ${tipo + 1}: ${km(a.totali[tipo])} km</p><ol>${giorni.map((v, i) => `<li><span class="barra"><i class="${colore(o, i, v)}" style="--v:${v / mg}"></i></span><b>${v ? km(v) : o.forza && i === 2 ? "forza" : "–"}</b><small>${P.GIORNI[i]}</small></li>`).join("")}</ol>`;
        root.querySelector(".quando-gara")?.classList.toggle("via", o.meta === "forma");
      };
      const manca = root.querySelector(".manca");
      form.onsubmit = (e) => {
        e.preventDefault();
        const vuoto = passoN === 2 && (o.ora == null || o.lunga == null) ? "Rispondi alle prime due: servono per calcolare il piano."
          : passoN === 3 && !o.dolori?.length ? "Dicci dei dolori, anche «Nessuno»." : "";
        manca.textContent = vuoto;
        if (vuoto) return;
        if (passoN < 3) location.hash = `nuovo-${passoN + 1}`;
        else { stato.generazione = true; location.hash = "caricamento?per=piano"; }
      };
      form.oninput = (e) => {
        const t = e.target;
        manca.textContent = "";
        if (t.name === "giorni") {
          const scelti = [...form.querySelectorAll('[name="giorni"]:checked')].map((x) => Number(x.value));
          if (scelti.length < 2) { t.checked = true; root.querySelector(".aiuto-giorni").textContent = "Ne servono almeno due."; return; }
          o.giorni = scelti;
        } else if (t.name === "dolori") {
          /* «Nessuno» esclude le zone, e le zone escludono «Nessuno» */
          if (t.checked) form.querySelectorAll('[name="dolori"]').forEach((x) => { if (x !== t && (t.value === "Nessuno" || x.value === "Nessuno")) x.checked = false; });
          o.dolori = [...form.querySelectorAll('[name="dolori"]:checked')].map((x) => x.value);
        } else if (t.name === "forza") o.forza = t.checked;
        else if (["min", "ora", "lunga"].includes(t.name)) o[t.name] = Number(t.value);
        else o[t.name] = t.value;
        aggiorna();
      };
      aggiorna();
    } };
  }

  /* il piano è pronto: si conferma, poi il Garmin, se si vuole */
  function pronto() {
    const o = stato.onb, a = anteprima(o);
    const max = Math.max(...a.totali);
    const prima = a.settimane[0];
    return { titolo: "Il piano è pronto", flusso: true, html: `
    <div class="pronto-piano">
      <section class="pp-testa" aria-labelledby="t-pronto">
        ${U.figura("celebrate")}
        <p class="quando">Bozza da confermare</p>
        <h1 id="t-pronto" class="titolo">Il piano è pronto</h1>
        <p class="numero"><b class="gigante" data-rullo="pronto">${a.n}</b><span class="unita">settimane, da ${km(a.totali[0])} a ${km(a.totali[a.iPicco])} km</span></p>
        <div class="ant-curva" role="img" aria-label="Volume per settimana">${a.totali.map((v, i) => `<i class="${i === 0 ? "tipo" : ""}" style="height:${(v / max) * 100}%"></i>`).join("")}</div>
      </section>
      <section class="pp-settimana" aria-labelledby="t-prima">
        <h2 id="t-prima">La prima settimana</h2>
        <ol>${prima.map((v, g) => (v ? `<li><span>${P.GIORNI_LUNGHI[g]}</span><i class="${colore(o, g, v)}" aria-hidden="true"></i><span>${g === a.lungo ? "Lungo" : colore(o, g, v) === "z4" ? "Ripetute" : "Facile"}</span><b>${km(v)} km</b></li>` : "")).join("")}</ol>
        <div class="pp-garmin">
          <p><b>${stato.garminNuovo ? "Garmin collegato" : "Hai un Garmin?"}</b><span>${stato.garminNuovo ? "Le sedute arrivano sull'orologio da sole." : "Le sedute arrivano sull'orologio da sole. Facoltativo."}</span></p>
          ${stato.garminNuovo ? '<span class="ok" aria-hidden="true">✓</span>' : '<button type="button" class="btn-linea" data-foglio="collega" aria-haspopup="dialog">Collega il Garmin</button>'}
        </div>
        <div class="piede">
          <a class="btn-linea" href="#nuovo-3">Cambia</a>
          <a class="btn" href="#oggi">Attiva il piano</a>
        </div>
      </section>
    </div>` };
  }

  /* ---------- 8. Stati ---------- */
  const palette = (testo) => `<span class="tabella" aria-hidden="true">${[...testo].map((c, i) => `<span class="paletta" style="--i:${i}">${c}</span>`).join("")}</span>`;

  /* il tabellone si compone: niente rotellina */
  function caricamento(q) {
    const piano = q.per === "piano";
    return { titolo: piano ? "Preparo il piano" : "Carico", flusso: piano, html: `
    <div class="carica" role="status">
      <ol class="carica-sett" aria-hidden="true">${P.GIORNI.map((g, i) => `<li><span>${g}</span><i style="--i:${i}"></i></li>`).join("")}</ol>
      <p class="carica-testo">${piano ? "Preparo le tue settimane" : "Leggo il tuo piano"}</p>
      ${palette("––––")}
      <div class="carica-profilo" aria-hidden="true">${P.seduta.fasi.map((f, i) => `<i style="flex:${f.sec} 1 0;--h:${U.ALTEZZA[f.zona]};--i:${i}"></i>`).join("")}</div>
      <p class="eti">${piano ? "Di solito ci vuole meno di un minuto. Il credito si usa solo se il piano arriva." : "Un attimo."}</p>
    </div>`, monta(root) {
      const tessere = [...root.querySelectorAll(".paletta")];
      if (!U.fermo.matches) {
        let k = 0;
        const giro = setInterval(() => {
          if (!tessere[0].isConnected) return clearInterval(giro);
          const t = tessere[k++ % tessere.length];
          t.textContent = String(Math.floor(Math.random() * 10));
          t.animate([{ transform: "scaleY(.1)" }, { transform: "none" }], { duration: 160, easing: "ease-out" });
        }, 110);
      }
      /* dal flusso si passa alla bozza; aperto dall'indirizzo, resta per guardarlo */
      if (piano && stato.generazione) setTimeout(() => { stato.generazione = false; if (tessere[0].isConnected) location.hash = "nuovo-pronto"; }, 2200);
    } };
  }

  function vuoto() {
    return { titolo: "Nessun piano", html: `
    <div class="stato-vuoto">
      <ol class="carica-sett" aria-label="Settimana senza sedute">${P.GIORNI.map((g) => `<li><span>${g}</span><b aria-hidden="true">–</b></li>`).join("")}</ol>
      <section class="stato-testo" aria-labelledby="t-vuoto">
        <h1 id="t-vuoto" class="gigante parola">Nessun<br>piano</h1>
        <p class="ritmo">Dimmi la gara o l'obiettivo: preparo le settimane, tu le controlli.</p>
      </section>
      ${U.figura("stretch")}
      <section class="stato-azioni">
        <a class="btn" href="#nuovo-1">Fatti preparare un piano</a>
        <p class="altre"><button type="button" class="link" data-foglio="aggiungi">Scrivi una seduta o importa un file</button></p>
      </section>
    </div>` };
  }

  function errore() {
    return { titolo: "Senza rete", html: `
    <div class="stato-vuoto stato-errore">
      <section class="stato-testo" aria-labelledby="t-err" role="alert">
        <p class="quando">Giovedì 4 febbraio</p>
        <h1 id="t-err" class="gigante parola">Niente<br>rete</h1>
        <p class="ritmo">Non riesco a leggere il piano. La seduta sul Garmin è ancora lì.</p>
      </section>
      ${U.figura("walk")}
      <section class="stato-azioni">
        <a class="btn" href="#caricamento">Riprova</a>
        <div class="ultima">
          <p class="eti">Ultima lettura, oggi alle 07:12</p>
          <p class="ultima-nome">Ripetute 6×800 <span>a 4:35 al km</span></p>
          ${U.profilo({ classe: "basso" })}
        </div>
      </section>
    </div>` };
  }

  /* il momento più forte: il tabellone si gira */
  function settimanaChiusa() {
    const w = P.piano[P.SETT], fatti = [null, 8, "40 min", 10.6, null, 7.1, 16.1];
    const tot = P.somma(fatti.filter((v) => typeof v === "number"));
    const zone = ["", "z2", "", "z4", "", "z2", "z2"];
    const max = 16.1;
    return { titolo: "Settimana chiusa", flusso: true, html: `
    <div class="chiusa${U.primaVolta("chiusa")}">
      <section class="ch-testa" aria-labelledby="t-chiusa">
        ${U.figura("celebrate")}
        <p class="quando">Domenica 7 febbraio · settimana 6 di 12</p>
        <h1 id="t-chiusa" class="titolo">Settimana <br class="solo-tel">chiusa</h1>
        <p class="serie"><b class="gigante" data-rullo="chiusa">6</b><span>settimane<br>di fila</span></p>
      </section>
      <section class="ch-corpo" aria-label="La settimana">
        <ol class="ch-sett">${fatti.map((v, i) => `<li class="${v == null ? "libero" : ""}" style="--i:${i}"><span class="barra" aria-hidden="true"><i class="${zone[i]}" style="--v:${typeof v === "number" ? v / max : v ? 0.3 : 0}"></i></span><b>${v == null ? "–" : typeof v === "number" ? km(v) : "forza"}</b><small>${P.GIORNI[i]}${v == null ? "" : ' <span aria-label="fatto">✓</span>'}</small></li>`).join("")}</ol>
        <p class="ch-totale"><b>${km(tot)}</b> km su ${km(w.km)} previsti · 4 uscite e la forza</p>
        <ol class="ch-serie" aria-label="Settimane chiuse: 6 di 12">${P.piano.map((x, i) => `<li class="${i < 6 ? "fatta" : ""}" style="--i:${i}">${x.n}</li>`).join("")}</ol>
        <div class="ch-azione">
          <a class="btn" href="#piano?sett=7">Guarda la prossima</a>
          <p class="eti">Settimana 7: 44 km, lungo di 17.</p>
        </div>
      </section>
    </div>` };
  }

  /* ---------- fogli sopra la schermata ---------- */
  const piede = (primario, altro) => `<div class="foglio-piede">${altro ? `<button type="button" class="btn-linea" data-chiudi>${altro}</button>` : ""}<button type="submit" class="btn">${primario}</button></div>`;

  const FOGLI = {
    checkin: () => ({ titolo: "Come stai?", html: `
      <p class="eti">Prontezza 74: hai recuperato bene, puoi spingere.</p>
      <form>
        <fieldset><legend class="vh">Come ti senti</legend>${scelta("corpo", [["bene", "Bene"], ["stanco", "Stanco"], ["dolore", "Ho un dolore"]], stato.checkin?.split(" ")[0])}</fieldset>
        <fieldset class="zone" hidden><legend>Dove?</legend>${scelta("zona", P.zoneDolore.map((z) => [z, z]), "")}</fieldset>
        <p class="manca" role="alert"></p>
        ${piede("Salva")}
      </form>`, monta(f, fine) {
      f.onchange = () => { f.querySelector(".zone").hidden = f.elements.corpo.value !== "dolore"; f.querySelector(".manca").textContent = ""; };
      f.onsubmit = (e) => {
        e.preventDefault();
        const c = f.elements.corpo.value, z = f.elements.zona.value;
        if (!c || (c === "dolore" && !z)) { f.querySelector(".manca").textContent = c ? "Scegli dove." : "Scegli come stai."; return; }
        stato.checkin = c === "dolore" ? `dolore al ${z.toLowerCase()}` : c;
        fine(true);
      };
    } }),
    cibo: () => {
      const c = P.oggi.cibo;
      return { titolo: "Cibo di oggi", html: `
        <p class="foglio-numero"><b>${migliaia(c.kcal)}</b> di ${migliaia(c.obiettivo)} kcal</p>
        <p class="eti">${c.consiglio}</p>
        <table class="pasti"><tbody>${c.pasti.map(([n, d, k]) => `<tr><th scope="row">${n}<small>${d}</small></th><td>${k}</td></tr>`).join("")}</tbody></table>
        <p class="finto" role="status"></p>
        <form>${piede("Aggiungi un pasto")}</form>`, monta(f, fine, radice) {
        f.onsubmit = (e) => { e.preventDefault(); radice.querySelector(".finto").textContent = "Nel prototipo questa strada si ferma qui."; };
      } };
    },
    proposta: () => ({ titolo: P.oggi.proposta.titolo, html: `
      <p class="eti">${P.oggi.proposta.perche} Il piano non cambia finché non dici sì.</p>
      <table class="cambio"><thead><tr><th><span class="vh">Misura</span></th><th>Ora</th><th>Proposta</th></tr></thead>
        <tbody><tr><th scope="row">Lungo di domenica</th><td>16 km</td><td>14 km</td></tr><tr><th scope="row">Settimana</th><td>41,4 km</td><td>39,4 km</td></tr></tbody></table>
      <form>${piede("Applica", "Lascia così")}</form>`, monta(f, fine, radice) {
      f.onsubmit = (e) => { e.preventDefault(); stato.proposta = "si"; fine(true); };
      radice.querySelector("[data-chiudi].btn-linea").addEventListener("click", () => { stato.proposta = "no"; fine(true); });
    } }),
    orologio: () => ({ titolo: "Il Garmin è fermo", html: `
      <p>${P.oggi.orologio.titolo}. Le sedute partono lo stesso, ma non vedo corse e recupero.</p>
      <ol class="passi"><li>Apri Garmin Connect sul telefono.</li><li>Tieni l'orologio vicino e aspetta la sincronizzazione.</li><li>Torna qui: si aggiorna da solo.</li></ol>
      <form>${piede("Ho fatto")}</form>`, monta(f, fine) { f.onsubmit = (e) => { e.preventDefault(); fine(); }; } }),
    doppia: () => ({ titolo: `Forza, ${P.oggi.doppia.min} min`, html: `
      <p class="eti">Oggi alle ${P.oggi.doppia.ora}, dopo le ripetute.</p>
      <table class="pasti"><tbody>${[["Squat", "3 × 12"], ["Affondi", "3 × 10"], ["Ponte su una gamba", "3 × 10"], ["Plank", "3 × 40 s"]].map(([n, v]) => `<tr><th scope="row">${n}</th><td>${v}</td></tr>`).join("")}</tbody></table>
      <form>${piede("Segna come fatta")}</form>`, monta(f, fine) { f.onsubmit = (e) => { e.preventDefault(); fine(); }; } }),
    sposta: () => ({ titolo: "Sposta le ripetute", html: `
      <form>
        <fieldset><legend class="vh">Nuovo giorno</legend><div class="scelte giorni-liberi">${[["venerdì 5", "Venerdì 5", "libero"], ["sabato 6", "Sabato 6", "si scambia con facile, 7 km"], ["domenica 7", "Domenica 7", "si scambia con lungo, 16 km"]]
          .map(([v, t, d]) => `<label><input type="radio" name="giorno" value="${v}"><span><b>${t}</b><small>${d}</small></span></label>`).join("")}</div></fieldset>
        <p class="manca" role="alert"></p>
        ${piede("Sposta", "Annulla")}
      </form>`, monta(f, fine) {
      f.onsubmit = (e) => {
        e.preventDefault();
        const g = f.elements.giorno.value;
        if (!g) { f.querySelector(".manca").textContent = "Scegli un giorno."; return; }
        stato.avvisoSeduta = `Spostata a ${g} febbraio.`;
        stato.invio = "invio";
        fine(true);
      };
    } }),
    modifica: () => ({ titolo: "Modifica le ripetute", html: `
      <form>
        <div class="campi">
          ${[["Ripetute", "6", "numeric"], ["Metri", "800", "numeric"], ["Passo al km", "4:35", "text"], ["Recupero, minuti", "2", "numeric"]].map(([n, v, m]) => `<label class="campo"><span>${n}</span><input inputmode="${m}" value="${v}"></label>`).join("")}
        </div>
        ${piede("Salva", "Annulla")}
      </form>`, monta(f, fine) {
      f.onsubmit = (e) => { e.preventDefault(); stato.avvisoSeduta = "Salvata. Nel prototipo i numeri restano quelli."; stato.invio = "invio"; fine(true); };
    } }),
    breve: () => ({ titolo: "Versione breve", html: `
      <table class="cambio"><thead><tr><th><span class="vh">Misura</span></th><th>Intera</th><th>Breve</th></tr></thead>
        <tbody><tr><th scope="row">Ripetute</th><td>6 × 800</td><td>4 × 800</td></tr><tr><th scope="row">Durata</th><td>57 min</td><td>43 min</td></tr><tr><th scope="row">Passo</th><td>4:35</td><td>4:35</td></tr></tbody></table>
      <p class="eti">Stesso passo, due ripetute in meno.</p>
      <form>${piede("Usa la breve", "Tieni l'intera")}</form>`, monta(f, fine) {
      f.onsubmit = (e) => { e.preventDefault(); stato.avvisoSeduta = "Versione breve scelta: 4 × 800, 43 min."; stato.invio = "invio"; fine(true); };
    } }),
    elimina: () => ({ titolo: "Eliminare le ripetute?", html: `
      <p>Giovedì 4 febbraio sparisce dal piano e dal Garmin.</p>
      <form>${piede("Elimina la seduta", "Tienila")}</form>`, monta(f, fine) {
      f.onsubmit = (e) => { e.preventDefault(); stato.avvisoSeduta = "Nel prototipo la seduta resta."; fine(true); };
    } }),
    collega: () => ({ titolo: "Collega il Garmin", html: `
      <p class="eti">Le credenziali di Garmin Connect. Puoi farlo anche dopo.</p>
      <form>
        <div class="campi una"><label class="campo"><span>Email</span><input type="email" autocomplete="off"></label><label class="campo"><span>Password</span><input type="password" autocomplete="off"></label></div>
        ${piede("Collega", "Più tardi")}
      </form>`, monta(f, fine) { f.onsubmit = (e) => { e.preventDefault(); stato.garminNuovo = true; fine(true); }; } }),
  };

  window.SCHERMATE = {
    oggi,
    "oggi-avviso": (q) => oggi(q, "avviso"),
    "oggi-doppia": (q) => oggi(q, "doppia"),
    riposo, piano, seduta, dopo, progressi,
    "nuovo-1": () => nuovo(1), "nuovo-2": () => nuovo(2), "nuovo-3": () => nuovo(3), "nuovo-pronto": pronto,
    caricamento, vuoto, errore, settimana: settimanaChiusa,
  };
  window.FOGLI = FOGLI;
})();
