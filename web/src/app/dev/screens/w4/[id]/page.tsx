import { notFound } from "next/navigation";
import { FixtureScreen } from "./FixtureScreen";

export const metadata = { title: "Passo · fixture W4" };

/** Dev-only (404 in production): W4 pages with fixture data, for screenshots.
 * `/dev/screens/w4/<id>?tema=notte|grafite|carta&stato=vuoto` */
export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ [key: string]: string | string[] | undefined }> }) {
  if (process.env.NODE_ENV === "production") notFound();
  const { id } = await params;
  const { stato, tema } = await searchParams;
  return <FixtureScreen id={id} empty={stato === "vuoto"} tema={typeof tema === "string" ? tema : null} />;
}
