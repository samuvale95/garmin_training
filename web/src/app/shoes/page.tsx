import { ScarpeView } from "@/components/v2/profile/ScarpeView";

export const metadata = { title: "Passo · Scarpe" };

/** W1-U: `?from=` is where the back button returns (validated by safeReturnHref). */
export default async function Page({ searchParams }: { searchParams: Promise<{ [key: string]: string | string[] | undefined }> }) {
  const from = (await searchParams).from;
  return <ScarpeView from={typeof from === "string" ? from : null} />;
}
