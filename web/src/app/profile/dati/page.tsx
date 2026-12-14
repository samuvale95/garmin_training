import { DatiView } from "@/components/v2/profile/DatiView";

export const metadata = { title: "Passo · Dati personali" };

/** W1-U: the view calls useScreenReady itself (client component). */
export default function Page() {
  return <DatiView />;
}
