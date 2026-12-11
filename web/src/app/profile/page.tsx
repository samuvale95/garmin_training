"use client";

import { useRouter } from "next/navigation";
import { IconButton } from "@/components/v2/Button";
import { ScreenHeader } from "@/components/v2/ScreenHeader";
import { useScreenReady } from "@/lib/useScreenReady";

/** Placeholder (W0) so links and D7 redirects resolve; the real screen is built in Wave 1 (W1-U). */
export default function Page() {
  useScreenReady(true);
  const router = useRouter();
  return (
    <>
      <ScreenHeader title="Profilo" back="/today" action={<IconButton icon="gear" label="Impostazioni" onClick={() => router.push("/settings")} data-track="profile.settings" />} />
      <p className="ui-pad t-muted">Questa schermata arriva a breve.</p>
    </>
  );
}
