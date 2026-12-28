import { existsSync, globSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';

const directory = dirname(fileURLToPath(import.meta.url));
const root = resolve(directory, '../..');
const requireFromWeb = createRequire(join(root, 'web/package.json'));
const sharp = requireFromWeb('sharp');
const puppeteer = requireFromWeb('puppeteer-core');
const outFlag = process.argv.indexOf('--out');
const outDir = outFlag > 0 ? resolve(process.argv[outFlag + 1]) : directory;
const read = (file) => readFileSync(join(directory, file), 'utf8');
const readData = (file) => JSON.parse(read(file));
const doc = readData('panoramica.json');
const animations = readData('animazioni.json');
const features = readData('funzionalita.json');
const algorithms = readData('algoritmi.json');

const sections = [
  ['copertina', 'Copertina e indice'],
  ['panoramica', 'Panoramica generale'],
  ['schema', 'Schema dell’app'],
  ['animazioni', 'Animazioni'],
  ['usate', 'Funzionalità usate'],
  ['altre', 'Funzionalità non usate, spente o parziali'],
  ['glossario', 'Glossario delle sigle'],
  ['algoritmi', 'Algoritmi per area'],
  ['legenda', 'Legenda e limiti'],
];

// Reads the page of every linked anchor from the PDF written by Chromium (plain dictionaries).
function sectionPages(bytes) {
  const pdf = Buffer.from(bytes).toString('latin1');
  const objects = new Map([...pdf.matchAll(/(?:^|\n)(\d+) 0 obj\b([\s\S]*?)endobj/g)].map((m) => [m[1], m[2]]));
  const catalog = [...objects.values()].find((body) => /\/Type\s*\/Catalog/.test(body));
  const order = [];
  const walk = (ref) => {
    const body = objects.get(ref);
    if (!/\/Type\s*\/Pages\b/.test(body)) return order.push(ref);
    for (const kid of body.match(/\/Kids\s*\[([^\]]*)\]/)[1].matchAll(/(\d+) 0 R/g)) walk(kid[1]);
  };
  walk(catalog.match(/\/Pages\s+(\d+) 0 R/)[1]);
  const inlineDests = catalog.match(/\/Dests\s*<<([\s\S]*?)>>/);
  const dests = inlineDests ? inlineDests[1] : objects.get(catalog.match(/\/Dests\s+(\d+) 0 R/)[1]);
  return Object.fromEntries(sections.slice(1).map(([id]) => {
    const found = dests.match(new RegExp('/' + id + '\\s*\\[\\s*(\\d+) 0 R'));
    if (!found) throw new Error('Pagina non trovata per la sezione ' + id);
    return [id, order.indexOf(found[1]) + 1];
  }));
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

// Long technical names may wrap only after / _ . : or before a capital, never mid-word.
function breakable(html) {
  return html.replace(/(<[^>]*>)|([^\s<>]{13,})/g, (match, tag) => tag ? match :
    match.replace(/(?<=[^\s/_.:(>])([/_.:])(?=[^\s/_.:,;)])|([a-z])(?=[A-Z])/g, '$1$2<wbr>'));
}

function inline(text) {
  return breakable(format(text)).replaceAll(' · ', '\u00a0· ');
}

function format(text) {
  return escapeHtml(text).replace(/`([^`]+)`|\*\*(.+?)\*\*/g, (_, code, bold) => {
    if (code !== undefined) return '<code>' + code + '</code>';
    return '<strong>' + bold.replace(/`([^`]+)`/g, '<code>$1</code>') + '</strong>';
  });
}

function notes(text) {
  const [lead, ...details] = text.split('\n');
  if (details.length === 0) return '<p>' + inline(lead) + '</p>';
  const items = details.map((line) => '<li>' + inline(line.replace(/^(?:- |\d+\. )/, '')) + '</li>');
  return '<p>' + inline(lead) + '</p><ul>' + items.join('') + '</ul>';
}

function table(columns, rows, widths, className = '') {
  const cols = widths.map((width) => '<col style="width:' + width + '%">').join('');
  const head = columns.map((col) => '<th scope="col">' + escapeHtml(col) + '</th>').join('');
  const body = rows.map((row) =>
    '<tr>' + row.map((cell) => '<td>' + cell + '</td>').join('') + '</tr>',
  ).join('\n');
  return '<table class="' + className + '"><colgroup>' + cols + '</colgroup><thead><tr>' +
    head + '</tr></thead><tbody>' + body + '</tbody></table>';
}

function section(id, content) {
  const [, title] = sections.find(([key]) => key === id);
  return '<section id="' + id + '"><h2>' + escapeHtml(title) + '</h2>' + content + '</section>';
}

function definitionList(pairs) {
  return '<dl class="map">' + pairs.map(([name, description]) =>
    '<div><dt>' + inline(name) + '</dt><dd>' + inline(description) + '</dd></div>',
  ).join('') + '</dl>';
}

const toc = sections.slice(1).map(([id, title]) =>
  '<li><a href="#' + id + '"><span>' + escapeHtml(title) + '</span><span class="page" data-page="' + id + '"></span></a></li>',
).join('');

const cover = '<section class="cover" id="copertina"><p class="date">' + escapeHtml(doc.date) +
  '</p><h1>Passo<br>Panoramica dell’app</h1><p class="lead">' + inline(doc.intro) +
  '</p><nav aria-label="Indice"><h3>Indice</h3><ol>' + toc + '</ol></nav></section>';

function flowBox([title, description]) {
  return '<div class="flow-box"><strong>' + inline(title) + '</strong>' + inline(description) + '</div>';
}

const [ai, manual, api, database, inbound, outbound] = doc.flow;
const down = '<div class="flow-arrow" aria-hidden="true">↓</div>';
const overview = section('panoramica',
  '<h3>La mappa delle schermate</h3>' + definitionList(doc.navigation) +
  '<h3>Come passano i dati</h3><div class="flow" aria-label="Flusso dei dati">' +
  '<div class="flow-pair">' + flowBox(ai) + flowBox(manual) + '</div>' + down + flowBox(api) + down +
  flowBox(database) + '<div class="flow-pair"><div><div class="flow-arrow">↑</div>' + flowBox(inbound) +
  '</div><div>' + down + flowBox(outbound) + '</div></div></div>' +
  '<h3>Primo avvio</h3>' + definitionList(doc.onboarding) + '<p>' + inline(doc.onboardingNote) + '</p>',
);

const tree = section('schema', '<p>' + inline(doc.treeIntro) + '</p>' + doc.tree.map(({ tab, screens }) =>
  '<div class="tree"' + (tab === 'Forma' ? ' style="break-before:page"' : '') + '><h3>' + escapeHtml(tab) + '</h3><ul>' + screens.map(([name, actions, route]) =>
    '<li><strong>' + inline(name) + '</strong><ul>' + actions.map((action) => '<li>' + inline(action) + '</li>').join('') +
    '</ul><span class="ref">' + breakable(escapeHtml(route)) + '</span></li>').join('') + '</ul></div>').join(''));

const marker = (prefix, index) => prefix + String(index + 1).padStart(3, '0');

const animationRows = await Promise.all(animations.map(async (animation, index) => {
  const width = 228;
  const height = 302;
  const padding = 4;
  const columns = 5;
  const atlas = join(root, 'web/public/anim', animation.id + '.png');
  const source = sharp(atlas);
  const size = await source.metadata();
  if (animation.pose >= animation.frames ||
      size.width !== columns * (width + 2 * padding) ||
      size.height !== Math.ceil(animation.frames / columns) * (height + 2 * padding)) {
    throw new Error('Atlante incompatibile: ' + basename(atlas));
  }
  const bytes = await source.extract({
    left: (animation.pose % columns) * (width + 2 * padding) + padding,
    top: Math.floor(animation.pose / columns) * (height + 2 * padding) + padding,
    width, height,
  }).png().toBuffer();
  const original = animation.origin === 'omni';
  const technique = original ? 'Clip Gemini Omni · originale' :
    'Disegnata da codice · da rifare con Gemini Omni';
  const sourceFile = animation.origin === 'gesti' ? 'render_runner.py' : 'render_sports.py';
  const detail = original ? 'Filmato trasformato in immagini.' : 'Disegno prodotto da ' + sourceFile + '.';
  return [
    '<img class="sprite" alt="' + escapeHtml(animation.figure) + '" src="data:image/png;base64,' +
      bytes.toString('base64') + '">',
    '<strong>' + inline(animation.name) + '</strong><span class="ref">' + marker('A', index) +
      ' · <code>' + escapeHtml(animation.id) + '.png</code> · Attiva</span><p>' + inline(animation.figure) + '</p>',
    inline(animation.usage),
    '<strong>' + technique + '</strong><span class="ref">' + detail + ' ' + animation.frames +
      ' fotogrammi · ' + escapeHtml(animation.cycle) + ' a ciclo.</span>',
  ];
}));

const animationSection = section('animazioni',
  '<p>' + inline(doc.animationNotes[3]) + '</p>' +
  '<p>' + inline(doc.animationNotes[0]) + '</p><p>' + inline(doc.animationNotes[1]) + '</p>' +
  '<h3>Illustrazioni e transizioni</h3><p>' + inline(doc.animationNotes[2]) + '</p>' +
  table(['Fotogramma', 'Figura', 'Dove e quando si vede', 'Tecnica e stato'], animationRows, [15, 20, 43, 22]),
);

let featureIndex = 0;
const featureGroups = features.map((group) => ({
  ...group,
  entries: group.rows.map((row) => ({ row, id: marker('F', featureIndex++) })),
}));

function isInUse(group, row) {
  return group.title !== 'Flag e configurazioni' &&
    /^(attiv|usata)/i.test(row[group.status]) && !/da confermare/i.test(row[group.status]);
}

const featureWidths = {
  'Pagine web': [15, 27, 14, 23, 21],
  'Endpoint API': [13, 36, 16, 35],
  'Comandi CLI': [30, 17, 25, 28],
  'Strumenti MCP': [35, 14, 18, 33],
  'Processi automatici': [30, 15, 26, 29],
  Integrazioni: [23, 16, 32, 29],
  'Account e amministrazione': [37, 17, 24, 22],
  'Flag e configurazioni': [38, 42, 20],
  'Collegamenti web mancanti': [39, 15, 46],
  'Componenti senza ingresso': [39, 15, 46],
};

function featureTables(used) {
  return featureGroups.map((group) => {
    const entries = group.entries.filter(({ row }) => isInUse(group, row) === used);
    if (!entries.length) return '';
    const rows = entries.map(({ row, id }) =>
      row.map((cell, index) => inline(cell) + (index === 0 ? '<span class="ref">' + id + '</span>' : '')),
    );
    const widths = featureWidths[group.title];
    const suffix = group.title === 'Flag e configurazioni' ?
      '<p>La tabella indica anche le funzioni attive che si possono spegnere.</p>' : '';
    return '<h3>' + escapeHtml(group.title) + '</h3>' + suffix + table(group.columns, rows, widths);
  }).join('');
}

let algorithmIndex = 0;
const algorithmTables = algorithms.map(({ title, entries }, groupIndex) => {
  const rows = entries.map(({ name, purpose, inputs, how, file, status, caller }) => [
    '<strong>' + inline(name) + '</strong><span class="ref">' + marker('C', algorithmIndex++) +
      ' · ' + inline(status) + '</span><span class="ref">' + inline(file) + '</span>',
    '<p><strong>A cosa serve.</strong> ' + inline(purpose) + '</p>' +
      '<p><strong>Dati in ingresso.</strong> ' + inline(inputs) + '.</p>' +
      notes(how) + (caller ? '<p class="ref">Chiamato da ' + inline(caller) + '</p>' : ''),
  ]);
  return '<h3>' + (groupIndex + 1) + '. ' + inline(title) + '</h3>' +
    table(['Calcolo, stato e file', 'Scopo, dati e regola'], rows, [26, 74], 'algorithm');
}).join('');

const html = '<!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
  '<title>' + escapeHtml(doc.title) + '</title><style>' + read('stampa.css') + '</style></head><body><main>' +
  cover + overview + tree + animationSection +
  section('usate', '<p>Ingressi collegati a schermate, strumenti o processi del prodotto. I riferimenti indicano dove trovarli.</p>' + featureTables(true)) +
  section('altre', '<p>Casi condizionati, percorsi senza collegamenti, funzioni disabilitate e verifiche aperte.</p>' + featureTables(false)) +
  section('glossario', table(['Sigla o termine', 'Che cosa vuol dire'], doc.glossary.map((row) => row.map(inline)), [24, 76])) +
  section('algoritmi', '<p>Le regole qui sotto sono quelle del codice. Le soglie dei livelli sono riportate nell’ordine livello 1, 2 e 3.</p>' + algorithmTables) +
  section('legenda', definitionList(doc.legend) + '<h3>Limiti di questa versione</h3><ul class="limits">' +
    doc.limits.map((limit) => '<li>' + inline(limit) + '</li>').join('') + '</ul>') + '</main></body></html>\n';

const htmlPath = join(outDir, 'Passo-panoramica.html');
writeFileSync(htmlPath, html);
if (!process.argv.includes('--solo-html')) {
  const candidates = [
    ...globSync(join(root, '../../.perso/browsers/chrome-headless-shell/*/*/chrome-headless-shell')),
    ...globSync(join(homedir(), 'Library/Caches/ms-playwright/chromium_headless_shell-*/*/chrome-headless-shell')),
    ...globSync(join(homedir(), '.cache/ms-playwright/chromium_headless_shell-*/*/chrome-headless-shell')),
  ];
  const executablePath = process.env.UX_BROWSER_PATH || candidates.find(existsSync);
  if (!executablePath) throw new Error('Chromium non trovato. Imposta UX_BROWSER_PATH al binario già installato.');
  const browserProfile = await mkdtemp(join(tmpdir(), 'passo-pdf-'));
  try {
    const browser = await puppeteer.launch({ executablePath, headless: true, pipe: true, userDataDir: browserProfile });
    try {
      const page = await browser.newPage();
      await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'load' });
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all([...document.images].map((image) => image.decode()));
      });
      // A code name that fits on one line of its box stays whole; only longer ones wrap.
      await page.emulateMediaType('print');
      await page.setViewport({ width: Math.round((210 - 30) / 25.4 * 96), height: 1000 });
      await page.evaluate(() => {
        for (const code of document.querySelectorAll('code')) {
          const box = code.closest('td, dd, li, p, .ref');
          const style = getComputedStyle(box);
          const room = box.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
          code.style.whiteSpace = 'nowrap';
          // Leaves space for the punctuation that may touch the name.
          // Chromium still breaks at <wbr> inside nowrap text, so a name that fits loses them.
          const marks = [...code.querySelectorAll('wbr')].map((mark) => {
            const next = document.createTextNode('');
            mark.replaceWith(next);
            return [next, mark];
          });
          if (code.getBoundingClientRect().width > room - 8) {
            code.style.whiteSpace = '';
            for (const [place, mark] of marks) place.replaceWith(mark);
          }
        }
      });
      // Two passes: the first one tells on which page each section starts.
      const options = { preferCSSPageSize: true, printBackground: true };
      const pages = sectionPages(await page.pdf(options));
      await page.evaluate((found) => {
        for (const cell of document.querySelectorAll('[data-page]')) cell.textContent = 'p. ' + found[cell.dataset.page];
      }, pages);
      const pdf = await page.pdf(options);
      if (JSON.stringify(sectionPages(pdf)) !== JSON.stringify(pages)) throw new Error('Indice non stabile: pagine cambiate.');
      writeFileSync(join(outDir, 'Passo-panoramica.pdf'), pdf);
      writeFileSync(htmlPath, await page.content() + '\n');
      console.log('Indice: ' + Object.entries(pages).map(([id, number]) => id + ' p.' + number).join(', '));
    } finally {
      await browser.close();
    }
  } finally {
    await rm(browserProfile, { recursive: true, force: true });
  }
}
const used = featureGroups.reduce((count, group) =>
  count + group.entries.filter(({ row }) => isInUse(group, row)).length, 0);
console.log(animations.length + ' animazioni · ' + featureIndex + ' voci di funzionalità (' +
  used + ' usate, ' + (featureIndex - used) + ' altre) · ' + algorithmIndex + ' voci algoritmiche');
