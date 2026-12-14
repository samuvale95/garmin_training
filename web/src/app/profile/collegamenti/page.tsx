import { CollegamentiView } from "@/components/v2/profile/CollegamentiView";

export const metadata = { title: "Passo · Collegamenti" };

/** W1-U: the view calls useScreenReady itself (client component). */
export default function Page() {
  return <CollegamentiView />;
}
