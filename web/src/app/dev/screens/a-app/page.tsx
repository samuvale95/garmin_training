import { notFound } from "next/navigation";
import { FixturesA } from "../a/FixturesA";

export const metadata = { title: "Passo · fixture stati" };

/** Dev-only fixtures of the global states inside the app frame (`?id=vuoto|caricamento|
 * offline|errore`). 404 in production. */
export default async function Page({ searchParams }: { searchParams: Promise<{ [key: string]: string | string[] | undefined }> }) {
  if (process.env.NODE_ENV === "production") notFound();
  const { id } = await searchParams;
  return <FixturesA id={typeof id === "string" ? id : "vuoto"} />;
}
