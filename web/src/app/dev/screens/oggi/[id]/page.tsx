import { notFound } from "next/navigation";
import { OggiFixture } from "./OggiFixture";
import { OGGI_FIXTURE_IDS } from "./ids";

export const metadata = { title: "Passo · Oggi (fixture)" };

/** Dev-only fixtures of the Oggi screens (W1-O), one per mock-up id, so every state can
 * be screenshotted without a backend. 404 in production. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  if (process.env.NODE_ENV === "production") notFound();
  const { id } = await params;
  if (!(OGGI_FIXTURE_IDS as readonly string[]).includes(id)) notFound();
  return <OggiFixture id={id} />;
}
