import { notFound } from "next/navigation";
import { FixtureScreen } from "./FixtureScreen";

export const metadata = { title: "Passo · fixture Profilo" };

/** Dev-only (404 in production): W1-U screens with fixture data, for screenshots. */
export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ [key: string]: string | string[] | undefined }> }) {
  if (process.env.NODE_ENV === "production") notFound();
  const { id } = await params;
  const { stato } = await searchParams;
  return <FixtureScreen id={id} empty={stato === "vuoto"} />;
}
