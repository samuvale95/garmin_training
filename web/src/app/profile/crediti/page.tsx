import { CreditiView } from "@/components/v2/profile/CreditiView";

export const metadata = { title: "Passo · Crediti AI" };

/** W1-U: the view calls useScreenReady itself (client component). */
export default function Page() {
  return <CreditiView />;
}
