import { safeReturnHref } from "@/lib/navigation";
import { CollegamentiView } from "@/components/v2/profile/CollegamentiView";

export const metadata = { title: "Passo · Collegamenti" };

/** W1-U: the view calls useScreenReady itself (client component). */
export default async function Page({ searchParams }: { searchParams: Promise<{ from?: string }> }) {
  const { from } = await searchParams;
  return <CollegamentiView back={safeReturnHref(from ?? null, "/profile")} />;
}
