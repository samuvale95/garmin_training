import { ZoneView } from "@/components/v2/profile/ZoneView";

export const metadata = { title: "Passo · Zone" };

/** W1-U: the view calls useScreenReady itself (client component). */
export default function Page() {
  return <ZoneView />;
}
