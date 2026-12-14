import { NotificheView } from "@/components/v2/profile/NotificheView";

export const metadata = { title: "Passo · Notifiche" };

/** W1-U: the view calls useScreenReady itself (client component). */
export default function Page() {
  return <NotificheView />;
}
