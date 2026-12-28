"use client";

import { useParams } from "next/navigation";
import { DetailScaffold } from "@/components/DetailScaffold";
import { ManualActivityDetail } from "@/components/ManualActivityDetail";
import { SkeletonDetailBody } from "@/components/skeletons";
import { Button, EmptyState } from "@/components/v2";
import { AppErrorState } from "@/components/v2/global-states";
import { useStoredActivities } from "@/lib/queries";
import { useScreenReady } from "@/lib/useScreenReady";

export default function ManualActivityPage() {
  const { day, id } = useParams<{ day: string; id: string }>();
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(day) && /^\d+$/.test(id);
  const query = useStoredActivities(day, day, valid, true);
  const activity = query.data?.activities.find((entry) => entry.source === "manual" && String(entry.activity_id) === id);
  const back = valid ? `/week?date=${day}` : "/week";
  const loading = valid && !activity && (query.isPending || query.isFetching);
  useScreenReady(!loading);

  if (activity) return <ManualActivityDetail activity={activity} back={back} />;
  return (
    <DetailScaffold backHref={back}>
      {loading ? <SkeletonDetailBody /> : valid && query.isError ? (
        <AppErrorState title="Non riesco a leggere l’attività" error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <EmptyState title="Attività non trovata" body="Controlla le attività registrate nel calendario."
          action={<Button href={back} data-track="manual-activity.back">Apri il calendario</Button>} />
      )}
    </DetailScaffold>
  );
}
