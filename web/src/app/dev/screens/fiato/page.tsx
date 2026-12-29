import { notFound } from "next/navigation";
import { FiatoPrototype } from "./FiatoPrototype";

export const metadata = { title: "Passo · Fiato" };

export default function Page() {
  if (process.env.NODE_ENV === "production") notFound();
  return <FiatoPrototype />;
}
