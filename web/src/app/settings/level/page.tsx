import { safeReturnHref } from "@/lib/navigation";
import { LivelloView } from "@/components/v2/profile/LivelloView";

export const metadata = { title: "Passo · Livello" };

/** W1-U: the view calls useScreenReady itself (client component). */
export default async function Page({ searchParams }: { searchParams: Promise<{ from?: string }> }) {
  const { from } = await searchParams;
  return <LivelloView back={safeReturnHref(from ?? null, "/settings")} />;
}
