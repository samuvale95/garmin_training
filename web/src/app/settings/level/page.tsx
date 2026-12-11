import { LivelloView } from "@/components/v2/profile/LivelloView";

export const metadata = { title: "Passo · Livello" };

/** W1-U: the view calls useScreenReady itself (client component). */
export default function Page() {
  return <LivelloView />;
}
