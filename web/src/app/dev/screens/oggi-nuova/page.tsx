import { notFound } from "next/navigation";
import { OggiFixture } from "../oggi/[id]/OggiFixture";

export const metadata = { title: "Passo · Oggi" };

/** L'indirizzo della proposta approvata: oggi è la Oggi dell'app. 404 in produzione. */
export default function Page() {
  if (process.env.NODE_ENV === "production") notFound();
  return <OggiFixture id="oggi_pre" />;
}
