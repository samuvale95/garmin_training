import s from "./agents.module.css";

export const usd = (value: number) => `${value.toFixed(2)} $`;

export function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString("it-IT", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function Json({ value }: { value: unknown }) {
  return <pre className={s.pre}>{JSON.stringify(value, null, 2)}</pre>;
}
