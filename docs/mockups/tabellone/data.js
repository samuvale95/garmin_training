/* Dati finti ma coerenti: un solo atleta, un solo piano. I totali si calcolano, non si scrivono. */
(function () {
  "use strict";

  const TIPI = {
    facile: { nome: "Facile", zona: "z2" },
    /* seduta mista: colore dello sforzo prevalente (facile) e punta veloce in cima */
    allunghi: { nome: "Facile e allunghi", breve: "Allunghi", zona: "z2", punte: true },
    lungo: { nome: "Lungo", zona: "z2" },
    ripetute: { nome: "Ripetute", zona: "z4" },
    fartlek: { nome: "Fartlek", zona: "z3" },
    medio: { nome: "Medio", zona: "z3" },
    ritmo: { nome: "Ritmo gara", zona: "z3" },
    forza: { nome: "Forza", zona: "" },
    gara: { nome: "Mezza maratona", breve: "Gara", zona: "z4" },
    riposo: { nome: "Riposo", zona: "" },
  };

  // [martedì, giovedì, sabato, domenica] come [tipo, km]; il mercoledì è forza.
  const SETTIMANE = [
    ["Base", ["facile", 6], ["fartlek", 7], ["facile", 5], ["lungo", 10]],
    ["Base", ["facile", 6], ["ripetute", 8], ["facile", 6], ["lungo", 11]],
    ["Base", ["facile", 7], ["medio", 8.5], ["facile", 6.5], ["lungo", 12]],
    ["Scarico", ["facile", 6], ["facile", 6], ["facile", 5], ["lungo", 10]],
    ["Costruzione", ["facile", 7], ["ripetute", 10], ["facile", 7], ["lungo", 13]],
    ["Costruzione", ["facile", 8], ["ripetute", 10.4], ["allunghi", 7], ["lungo", 16]],
    ["Costruzione", ["facile", 8], ["medio", 11], ["facile", 8], ["lungo", 17]],
    ["Scarico", ["facile", 7], ["facile", 8], ["facile", 6], ["lungo", 12]],
    ["Picco", ["facile", 9], ["ripetute", 11], ["facile", 8], ["lungo", 18]],
    ["Picco", ["facile", 10], ["ritmo", 11], ["facile", 8], ["lungo", 19]],
    ["Rifinitura", ["facile", 8], ["medio", 9], ["facile", 6], ["lungo", 12]],
    ["Gara", ["facile", 6], ["facile", 4], ["riposo", 0], ["gara", 21.1]],
  ];
  /* chilometri veri di [martedì, giovedì, sabato, domenica]; la sesta settimana è in corso */
  const FATTI = [[6.1, 7, 5.1, 10.1], [5.8, 8, 5.4, 11], [7.1, 8.6, 6.6, 12.1], [6, 6.1, 5, 10], [7.2, 10.3, 7.2, 13.1], [8]];
  const COL = [1, 3, 5, 6];
  const INIZIO = Date.UTC(2026, 11, 28); // lunedì 28 dicembre 2026
  const GIORNI = ["Lun", "Mar", "Mer", "Gio", "Ven", "Sab", "Dom"];
  const GIORNI_LUNGHI = ["Lunedì", "Martedì", "Mercoledì", "Giovedì", "Venerdì", "Sabato", "Domenica"];
  const MESI = ["gen", "feb", "mar", "apr", "mag", "giu", "lug", "ago", "set", "ott", "nov", "dic"];

  const data = (settimana, giorno) => new Date(INIZIO + (settimana * 7 + giorno) * 864e5);
  const giornoMese = (d) => `${d.getUTCDate()} ${MESI[d.getUTCMonth()]}`;
  const somma = (a) => Math.round(a.reduce((s, v) => s + v, 0) * 10) / 10;

  const piano = SETTIMANE.map(([fase, mar, gio, sab, dom], i) => {
    const giorni = [
      ["riposo", 0], mar, [i === 11 ? "riposo" : "forza", 0], gio, ["riposo", 0], sab, dom,
    ].map(([tipo, km], g) => ({ tipo, km, g, data: data(i, g) }));
    (FATTI[i] || []).forEach((v, k) => { giorni[COL[k]].fatto = v; });
    const da = data(i, 0), a = data(i, 6);
    return {
      n: i + 1, fase, giorni,
      km: somma(giorni.map((x) => x.km)),
      fatti: FATTI[i] ? somma(FATTI[i]) : null,
      date: da.getUTCMonth() === a.getUTCMonth()
        ? `${da.getUTCDate()}–${giornoMese(a)}`
        : `${giornoMese(da)} – ${giornoMese(a)}`,
    };
  });

  /* La seduta di oggi: giovedì 4 febbraio. Tempi in secondi, passo in secondi al km. */
  const fasi = [{ nome: "Riscaldamento", corto: "Riscaldamento", sec: 900, km: 2.5, passo: 360, zona: "z2", figura: "run" }];
  for (let k = 1; k <= 6; k++) {
    fasi.push({ nome: `Ripetuta ${k} di 6`, corto: "800 m", sec: 220, km: 0.8, passo: 275, zona: "z4", figura: "intervals", rip: k });
    if (k < 6) fasi.push({ nome: `Recupero ${k} di 5`, corto: "Recupero", sec: 120, km: 0.3, passo: 400, zona: "z1", figura: "run" });
  }
  fasi.push({ nome: "Defaticamento", corto: "Defaticamento", sec: 600, km: 1.6, passo: 375, zona: "z2", figura: "run" });
  let t = 0;
  fasi.forEach((f) => { f.da = t; t += f.sec; });

  const seduta = {
    fasi,
    sec: t,
    km: somma(fasi.map((f) => f.km)),
    rip: 6,
    passoRip: 275,
  };

  const fatta = { ripetute: [276, 273, 274, 271, 275, 277], km: 10.6, sec: 58 * 60, fc: 152, tolleranza: 5 };
  fatta.passoMedio = Math.round(fatta.ripetute.reduce((s, v) => s + v, 0) / fatta.ripetute.length);

  const progressi = {
    passoFacile: [374, 371, 368, 364, 361, 358],
    previsione: [7100, 7000, 6910, 6860, 6770, 6700],
    forbice: [6510, 6900],
    obiettivo: 6600,
    record: [
      ["1 km", "4:12", "7 gen"],
      ["5 km", "23:48", "22 nov 2026"],
      ["10 km", "49:55", "25 ott 2026"],
      ["Uscita più lunga", "13,1 km", "31 gen"],
    ],
  };

  const km = (v) => (Number.isInteger(v) ? String(v) : v.toFixed(1).replace(".", ","));
  const passo = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;
  const durata = (s) => (s % 60 === 0 ? `${s / 60} min` : passo(s));
  const tempo = (s) => `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;

  /* funzioni di Oggi: una proposta, l'orologio fermo, la seconda attività, il cibo */
  const oggi = {
    proposta: { titolo: "Domenica 14 km invece di 16?", perche: "Due notti corte di fila. Decidi tu.", da: 16, a: 14 },
    orologio: { titolo: "Il Garmin è fermo da 3 giorni", perche: "Sincronizzalo con Garmin Connect." },
    doppia: { ora: "19:00", nome: "Forza", min: 30 },
    cibo: { kcal: 1240, obiettivo: 2300, consiglio: "Prima di correre: 40 g di carboidrati.", pasti: [["Colazione", "Yogurt, avena, banana", 520], ["Pranzo", "Riso, pollo, verdure", 720]] },
  };
  const zoneDolore = ["Piede", "Caviglia", "Polpaccio", "Stinco", "Ginocchio", "Coscia"];

  window.PASSO = {
    oggi, zoneDolore,
    TIPI, GIORNI, GIORNI_LUNGHI, piano, seduta, fatta, progressi,
    SETT: 5, // indice della settimana in corso (la sesta)
    gara: { nome: "Mezza di primavera", data: "21 marzo", tra: 45 },
    data, giornoMese, somma, km, passo, durata, tempo,
  };
})();
