import { notFound } from "next/navigation";
import { PianoFixture } from "./PianoFixture";

export const metadata = { title: "Passo · Piano (fixture)" };

/** Piano screens on fixture data, one per mock-up id, for screenshots. Development only. */
export default async function PianoFixturePage({ params }: { params: Promise<{ id: string }> }) {
  if (process.env.NODE_ENV === "production") notFound();
  const { id } = await params;
  return <PianoFixture id={id} />;
}
