import { OrologioView } from "@/components/v2/profile/OrologioView";

export const metadata = { title: "Passo · Orologio" };

/** W1-U: the view calls useScreenReady itself (client component). */
export default function Page() {
  return <OrologioView />;
}
