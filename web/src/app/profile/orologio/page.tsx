import { safeReturnHref } from "@/lib/navigation";
import { OrologioView } from "@/components/v2/profile/OrologioView";

export const metadata = { title: "Passo · Orologio" };

/** W1-U: the view calls useScreenReady itself (client component). */
export default async function Page({ searchParams }: { searchParams: Promise<{ from?: string }> }) {
  const { from } = await searchParams;
  return <OrologioView back={safeReturnHref(from ?? null, "/profile")} />;
}
