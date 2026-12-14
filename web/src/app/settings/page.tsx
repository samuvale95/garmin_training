import { ImpostazioniView } from "@/components/v2/profile/ImpostazioniView";

export const metadata = { title: "Passo · Impostazioni" };

/** W1-U: the view calls useScreenReady itself (client component). */
export default function Page() {
  return <ImpostazioniView />;
}
