import { redirect } from "next/navigation";

/** Il confronto prima e dopo non esiste più: la proposta è la Oggi dell'app. Le foto del
 * «prima» sono in `.delegations/oggi-integrata/`. */
export default function Page() {
  redirect("/dev/screens/oggi-nuova");
}
