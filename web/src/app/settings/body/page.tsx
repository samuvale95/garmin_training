import { PesoView } from "@/components/v2/profile/PesoView";

export const metadata = { title: "Passo · Peso" };

/** W1-U: the view calls useScreenReady itself (client component). */
export default function Page() {
  return <PesoView />;
}
