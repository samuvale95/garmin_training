import { notFound } from "next/navigation";
import { PrimaFixture } from "./PrimaFixture";

export const metadata = { title: "Passo · Cibo, oggi" };

/** Il cibo com'è adesso, per il confronto. 404 in produzione. */
export default function Page() {
  if (process.env.NODE_ENV === "production") notFound();
  return <PrimaFixture />;
}
