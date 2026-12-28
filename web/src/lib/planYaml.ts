import { isRepeatBlock } from "./types";
import type { RaceGoal, Step, TrainingSession } from "./types";

function y(value: string): string {
  // YAML double-quoted scalars follow JSON escaping rules, so this is a safe,
  // dependency-free way to emit any string value correctly.
  return JSON.stringify(value);
}

function formatPace(secondsPerKm: number): string {
  const minutes = Math.floor(secondsPerKm / 60);
  const seconds = secondsPerKm % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/** One step as YAML list-item lines, at the given indent -- the same shape whether the
 * step sits at the top level or inside a `repeat:` block, only deeper. */
function stepLines(step: Step, indent: string): string[] {
  const lines = [
    `${indent}- type: ${step.type}`,
    `${indent}  duration_type: ${step.duration_type}`,
    `${indent}  duration_value: ${step.duration_value}`,
  ];
  if (step.target_pace) {
    const range = `${formatPace(step.target_pace.slower_sec_per_km)}-${formatPace(step.target_pace.faster_sec_per_km)}`;
    lines.push(`${indent}  target_pace: ${y(range)}`);
  }
  if (step.note) {
    lines.push(`${indent}  note: ${y(step.note)}`);
  }
  if (step.exercise) lines.push(`${indent}  exercise: ${y(step.exercise)}`);
  for (const key of ["target_power", "target_hr", "target_cadence"] as const) {
    const r = step[key];
    if (r) lines.push(`${indent}  ${key}: ${y(`${r.low}-${r.high}`)}`);
  }
  if (step.stroke) lines.push(`${indent}  stroke: ${step.stroke}`);
  if (step.equipment) lines.push(`${indent}  equipment: ${step.equipment}`);
  return lines;
}

function formatTargetTime(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  const mmss = `${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
  return hours > 0 ? `${hours}:${mmss}` : mmss;
}

/** Reflects the current in-browser plan (including edits from the body-conflict
 * screen) back into the file format described in the project README.
 *
 * The goal goes out first, as it does in the file: leaving it out would mean a plan
 * downloaded from the app comes back without the race it was written for -- the
 * round-trip silently losing the one field the user can't re-derive. */
export function serializePlanToYaml(sessions: TrainingSession[], goal?: RaceGoal | null): string {
  const lines: string[] = [];
  if (goal) {
    lines.push("goal:");
    lines.push(`  race_date: ${y(goal.race_date)}`);
    if (goal.name) lines.push(`  name: ${y(goal.name)}`);
    lines.push(`  distance_km: ${goal.distance_km}`);
    if (goal.target_time_seconds != null) lines.push(`  target_time: ${y(formatTargetTime(goal.target_time_seconds))}`);
  }
  lines.push("sessions:");
  for (const session of sessions) {
    lines.push(`  - date: ${y(session.date)}`);
    lines.push(`    sport: ${session.sport}`);
    lines.push(`    title: ${y(session.title)}`);
    if (session.description) lines.push(`    description: ${y(session.description)}`);
    // The file format knows "key" and "flexible" (the default) only.
    if (session.priority === "key") lines.push(`    priority: key`);
    if (session.min_duration_minutes != null) lines.push(`    min_duration_minutes: ${session.min_duration_minutes}`);
    if (session.pool_length_m != null) lines.push(`    pool_length: ${session.pool_length_m}`);
    if (session.steps.length > 0) {
      lines.push("    steps:");
      for (const item of session.steps) {
        if (isRepeatBlock(item)) {
          lines.push(`      - repeat: ${item.reps}`);
          lines.push("        steps:");
          for (const step of item.steps) lines.push(...stepLines(step, "          "));
          continue;
        }
        lines.push(...stepLines(item, "      "));
      }
    }
    if (session.short_variant) {
      if (session.is_short_active) lines.push("    is_short_active: true");
      lines.push("    short_variant:");
      lines.push(`      title: ${y(session.short_variant.title)}`);
      if (session.short_variant.description) lines.push(`      description: ${y(session.short_variant.description)}`);
      if (session.short_variant.steps && session.short_variant.steps.length > 0) {
        lines.push("      steps:");
        for (const item of session.short_variant.steps) {
          if (isRepeatBlock(item)) {
            lines.push(`        - repeat: ${item.reps}`);
            lines.push("          steps:");
            for (const step of item.steps) lines.push(...stepLines(step, "            "));
            continue;
          }
          lines.push(...stepLines(item, "        "));
        }
      }
    }
  }
  return `${lines.join("\n")}\n`;
}

export function downloadPlanYaml(sessions: TrainingSession[], filename = "piano.yaml", goal?: RaceGoal | null) {
  const blob = new Blob([serializePlanToYaml(sessions, goal)], { type: "text/yaml" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export async function downloadEnrichedPlanYaml(planId?: string, filename = "piano-passo-arricchito.yaml") {
  const { apiGetBlob } = await import("./apiClient");
  const blob = await apiGetBlob("/plan/export", {
    enriched: "true",
    ...(planId ? { plan_id: planId } : {}),
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

// ---- the file a user brings: errors in their words, and an example to start from ---------

export interface YamlProblem {
  /** 1-based line in the file, when it can be told. */
  line: number | null;
  text: string;
}

/** The parser's messages (training_plan/parser.py) in Italian. Unknown ones pass as they are. */
const PROBLEMS: [RegExp, (m: RegExpMatchArray) => string][] = [
  [/^missing required field '(\w+)'/, (m) => `manca il campo ${m[1]}`],
  [/^invalid date (.+), expected format/, (m) => `la data ${m[1]} va scritta come AAAA-MM-GG`],
  [/^invalid sport (.+), expected/, (m) => `lo sport ${m[1]} non esiste: usa running, cycling, swimming, strength_training, calisthenics o other`],
  [/^expected a mapping of fields/, () => "servono righe «campo: valore»"],
  [/^invalid or missing 'type'/, () => "type deve essere warmup, interval, recovery, rest o cooldown"],
  [/^invalid or missing 'duration_type'/, () => "duration_type deve essere time, distance o reps"],
  [/^'duration_value' must/, () => "duration_value deve essere un numero maggiore di zero"],
  [/^repetitions must/, () => "le ripetizioni devono essere un numero intero"],
  [/^unknown exercise (.+)$/, (m) => `esercizio sconosciuto: ${m[1]}`],
  [/^unknown stroke (.+), expected/, (m) => `stile sconosciuto: ${m[1]}`],
  [/^unknown equipment (.+), expected/, (m) => `attrezzo sconosciuto: ${m[1]}`],
  [/^invalid (target_\w+) (.+), expected/, (m) => `${m[1]} ${m[2]} non va: scrivi un numero o un intervallo come 150-175`],
  [/^'repeat' must/, () => "repeat deve essere un numero intero di ripetizioni"],
  [/^a repeat block needs/, () => "il blocco repeat ha bisogno di almeno una fase in steps"],
  [/^repeat blocks cannot be nested/, () => "un repeat non può stare dentro un altro repeat"],
  [/^steps must be a list/, () => "steps deve essere un elenco"],
  [/^invalid priority/, () => "priority deve essere key o flexible"],
  [/^invalid min_duration_minutes/, () => "min_duration_minutes deve essere un numero maggiore di zero"],
  [/^short_variant must/, () => "short_variant deve avere title e steps"],
  [/^invalid is_short_active/, () => "is_short_active deve essere true o false"],
  [/^invalid pool_length/, () => "pool_length è la vasca in metri, per esempio 25"],
  [/^'race_date'/, () => "race_date manca o non è nel formato AAAA-MM-GG"],
  [/^'distance_km'/, () => "distance_km manca o non è una distanza"],
  [/^'target_time'/, () => "target_time va scritto come 1:45:00 o 45:00"],
];

/** Line of the Nth item (0-based) of the `sessions:` list. */
function entryLine(lines: string[], index: number): number | null {
  const start = lines.findIndex((l) => /^sessions\s*:/.test(l));
  if (start < 0) return null;
  let indent: number | null = null;
  let seen = 0;
  for (let i = start + 1; i < lines.length; i++) {
    const match = /^(\s*)-(\s|$)/.exec(lines[i]);
    if (match && (indent === null || match[1].length === indent)) {
      indent = match[1].length;
      if (seen === index) return i + 1;
      seen += 1;
    } else if (/^[^\s#-]/.test(lines[i])) {
      return null;
    }
  }
  return null;
}

export function describeYamlProblems(details: string[], yaml: string): YamlProblem[] {
  const lines = yaml.split(/\r?\n/);
  return details.map((detail) => {
    const atLine = /alla riga (\d+)/.exec(detail);
    if (atLine) return { line: Number(atLine[1]), text: detail };
    const entry = /^entry #(\d+)(?: \((['"])(.*?)\2\))?(?:, (step|block) #(\d+))?(?:, step #(\d+))?: (.*)$/.exec(detail);
    const goal = /^goal: (.*)$/.exec(detail);
    const rest = entry ? entry[7] : goal ? goal[1] : detail;
    const known = PROBLEMS.find(([pattern]) => pattern.test(rest));
    const text = known ? known[1](rest.match(known[0])!) : rest;
    if (goal) return { line: null, text: `Gara: ${text}` };
    if (!entry) return { line: null, text };
    const [, n, , title, kind, position, inner] = entry;
    const where = [`Seduta ${n}${title ? ` «${title}»` : ""}`, kind ? `${kind === "block" ? "blocco" : "fase"} ${position}` : null, inner ? `fase ${inner}` : null]
      .filter(Boolean)
      .join(", ");
    return { line: entryLine(lines, Number(n) - 1), text: `${where}: ${text}` };
  });
}

/** A small, valid file with dates ahead of `today`, offered as a download. */
export function samplePlanYaml(today = new Date()): string {
  const day = (ahead: number) => {
    const d = new Date(today);
    d.setDate(d.getDate() + ahead);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  return `# Un file di esempio per Passo. Una voce per seduta.
# sport: running, cycling, swimming, strength_training, calisthenics, other
sessions:
  - date: "${day(2)}"
    sport: running
    title: Corsa lenta
    description: Ritmo da conversazione.
    steps:
      - type: interval
        duration_type: time
        duration_value: 40          # minuti

  - date: "${day(4)}"
    sport: running
    title: Ripetute 5x400
    steps:
      - type: warmup
        duration_type: time
        duration_value: 10
      - repeat: 5
        steps:
          - type: interval
            duration_type: distance
            duration_value: 0.4     # km
            target_pace: "4:40-4:30"
          - type: recovery
            duration_type: time
            duration_value: 2
      - type: cooldown
        duration_type: time
        duration_value: 10
`;
}

export function downloadText(content: string, filename: string, type = "text/yaml") {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
