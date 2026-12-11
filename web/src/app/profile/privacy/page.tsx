import { PrivacyView } from "@/components/v2/profile/PrivacyView";

export const metadata = { title: "Passo · Privacy e account" };

/** W1-U: the view calls useScreenReady itself (client component). */
export default function Page() {
  return <PrivacyView />;
}
