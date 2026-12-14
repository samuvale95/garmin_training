import { ProfileView } from "@/components/v2/profile/ProfileView";

export const metadata = { title: "Passo · Profilo" };

/** W1-U: the view calls useScreenReady itself (client component). */
export default function Page() {
  return <ProfileView />;
}
