import { safeReturnHref } from "@/lib/navigation";
import { PrivacyView } from "@/components/v2/profile/PrivacyView";

export const metadata = { title: "Passo · Privacy e account" };

/** W1-U: the view calls useScreenReady itself (client component). */
export default async function Page({ searchParams }: { searchParams: Promise<{ from?: string }> }) {
  const { from } = await searchParams;
  return <PrivacyView back={safeReturnHref(from ?? null, "/profile")} />;
}
