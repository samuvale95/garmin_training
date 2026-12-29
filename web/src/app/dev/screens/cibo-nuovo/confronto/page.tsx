import { notFound } from "next/navigation";
import { Confronto } from "./Confronto";

export const metadata = { title: "Passo · Cibo, prima e dopo" };

/** Cibo attuale e proposta affiancati. 404 in produzione. */
export default function Page() {
  if (process.env.NODE_ENV === "production") notFound();
  return <Confronto />;
}
