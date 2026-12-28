import { safeReturnHref } from "@/lib/navigation";
import { ZoneView } from "@/components/v2/profile/ZoneView";

export const metadata = { title: "Passo · Zone" };

/** W1-U: the view calls useScreenReady itself (client component). */
export default async function Page({ searchParams }: { searchParams: Promise<{ from?: string }> }) {
  const { from } = await searchParams;
  return <ZoneView back={safeReturnHref(from ?? null, "/profile")} />;
}
