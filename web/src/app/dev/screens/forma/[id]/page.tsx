import { notFound } from "next/navigation";
import { FormaFixtures } from "./FormaFixtures";

export const metadata = { title: "Passo · Forma (fixture)" };

/** W1-F screens with fixture data, for screenshots. `?state=loading|empty|error` shows
 * the non-ready states. Development only. */
export default async function FormaFixturePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ state?: string }> }) {
  if (process.env.NODE_ENV === "production") notFound();
  const { id } = await params;
  const { state } = await searchParams;
  return <FormaFixtures id={id} state={state ?? null} />;
}
