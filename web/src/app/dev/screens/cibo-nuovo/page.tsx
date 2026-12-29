import { notFound } from "next/navigation";
import { connection } from "next/server";
import { CiboFixture } from "./CiboFixture";

export const metadata = { title: "Passo · Cibo, proposta" };

/** Proposta per inserire il cibo. 404 in produzione. */
export default async function Page() {
  if (process.env.NODE_ENV === "production") notFound();
  // Lo stato è nell'indirizzo: resa a richiesta, o cambiando solo `?stato` la build di
  // prova riusa la pagina precaricata e resta dov'era.
  await connection();
  return <CiboFixture />;
}
