import { RecordView } from "@/components/v2/profile/RecordView";

export const metadata = { title: "Passo · Record personali" };

/** W1-U: the view calls useScreenReady itself (client component). */
export default function Page() {
  return <RecordView />;
}
