import { notFound } from "next/navigation";
import { FixturesA } from "./FixturesA";

export const metadata = { title: "Passo · fixture primo accesso" };

/** Dev-only fixtures of the first-run screens (outside the app frame, like the real
 * routes). `?id=<mock-up id>`. 404 in production. */
export default async function Page({ searchParams }: { searchParams: Promise<{ [key: string]: string | string[] | undefined }> }) {
  if (process.env.NODE_ENV === "production") notFound();
  const { id } = await searchParams;
  return <FixturesA id={typeof id === "string" ? id : "benvenuto"} />;
}
