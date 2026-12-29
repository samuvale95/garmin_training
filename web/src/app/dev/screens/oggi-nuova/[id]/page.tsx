import { notFound } from "next/navigation";
import { OGGI_FIXTURE_IDS } from "../../oggi/[id]/ids";
import { OggiFixture } from "../../oggi/[id]/OggiFixture";

export const metadata = { title: "Passo · Oggi" };

/** Gli stessi identificativi di `/dev/screens/oggi/[id]`. 404 in produzione. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  if (process.env.NODE_ENV === "production") notFound();
  const { id } = await params;
  if (!(OGGI_FIXTURE_IDS as readonly string[]).includes(id)) notFound();
  return <OggiFixture key={id} id={id} />;
}
