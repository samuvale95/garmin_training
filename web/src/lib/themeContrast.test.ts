import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

/** WCAG AA (4.5:1) for every text/background pair of the three themes, read from the
 * tokens in globals.css. Translucent colours are flattened over the page background. */
const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");

type Tokens = Record<string, string>;
type Rgba = [number, number, number, number];

function declarations(block: string): Tokens {
  return Object.fromEntries([...block.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}

const shared: Tokens = Object.assign({}, ...[...css.matchAll(/\n:root \{([\s\S]*?)\n\}/g)].map((m) => declarations(m[1])));

function theme(name: string): Tokens {
  const start = css.indexOf(`:root[data-theme="${name}"] {`);
  assert.notEqual(start, -1, name);
  return { ...shared, ...declarations(css.slice(start, css.indexOf("\n}", start))) };
}

function colour(value: string, tokens: Tokens): Rgba {
  if (value.startsWith("var(")) return colour(tokens[value.slice(4, -1)], tokens);
  if (value.startsWith("#")) {
    const hex = value.length === 4 ? [...value.slice(1)].map((c) => c + c).join("") : value.slice(1);
    return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)).concat(1) as Rgba;
  }
  const rgb = /^rgb\(([\d ]+)\/\s*([\d.]+)\)$/.exec(value);
  if (rgb) return [...rgb[1].trim().split(/\s+/).map(Number), Number(rgb[2])] as Rgba;
  const mix = /^color-mix\(in srgb,\s*(.+?)\s+(\d+)%,\s*(.+)\)$/.exec(value);
  assert.ok(mix, `unsupported colour: ${value}`);
  const first = colour(mix[1], tokens);
  const share = Number(mix[2]) / 100;
  if (mix[3] === "transparent") return [first[0], first[1], first[2], first[3] * share];
  const second = colour(mix[3], tokens);
  return first.map((c, i) => c * share + second[i] * (1 - share)) as Rgba;
}

function over(front: Rgba, back: Rgba): Rgba {
  return [0, 1, 2].map((i) => front[i] * front[3] + back[i] * (1 - front[3])).concat(1) as Rgba;
}

function luminance([r, g, b]: Rgba): number {
  const linear = (x: number) => (x / 255 <= 0.04045 ? x / 255 / 12.92 : ((x / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

function contrast(text: string, background: string, tokens: Tokens): number {
  const page = colour(tokens["--bg"], tokens);
  const back = over(colour(background, tokens), page);
  const [low, high] = [luminance(over(colour(text, tokens), back)), luminance(back)].sort((a, b) => a - b);
  return (high + 0.05) / (low + 0.05);
}

const PAIRS: [string, string][] = [
  ["--text", "--bg"],
  ["--text", "--accent-mark"],
  ["--text-muted", "--bg"],
  ["--text-muted", "--surface"],
  ["--text-muted", "--surface-sunk"],
  ["--text-muted", "--sheet"],
  ["--brand-text", "--bg"],
  ["--brand-text", "--surface"],
  ["--brand-text", "--surface-sunk"],
  ["--brand-text", "--accent-soft"],
  ["--brand-text", "--sheet"],
  ["--ok", "--bg"],
  ["--ok", "--ok-soft"],
  ["--warn", "--bg"],
  ["--warn", "--warn-soft"],
  ["--danger", "--bg"],
  ["--danger", "--surface"],
  ["--danger", "--danger-soft"],
  ["--danger", "--sheet"],
  ["--stage-text", "--stage-bg"],
  ["--stage-muted", "--stage-bg"],
  ["--phase-base-ink", "--phase-base"],
  ["--phase-build-ink", "--phase-build"],
  ["--phase-peak-ink", "--phase-peak"],
  ["--phase-taper-ink", "--phase-taper"],
];

for (const name of ["carta", "grafite", "notte"]) {
  test(`theme ${name}: text pairs reach 4.5:1`, () => {
    const tokens = theme(name);
    const failures = PAIRS.map(([text, background]) => [text, background, contrast(`var(${text})`, `var(${background})`, tokens)] as const)
      .filter(([, , ratio]) => ratio < 4.5)
      .map(([text, background, ratio]) => `${text} on ${background}: ${ratio.toFixed(2)}`);
    for (const stop of tokens["--primary"].match(/#[0-9a-fA-F]{6}|var\([\w-]+\)/g) ?? []) {
      const ratio = contrast("var(--on-primary)", stop, tokens);
      if (ratio < 4.5) failures.push(`--on-primary on ${stop}: ${ratio.toFixed(2)}`);
    }
    assert.deepEqual(failures, []);
  });
}
