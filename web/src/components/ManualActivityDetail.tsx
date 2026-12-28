"use client";

import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { DeleteConfirmStrip, DetailScaffold } from "@/components/DetailScaffold";
import { ErrorNotice } from "@/components/ErrorNotice";
import { ManualActivityModal } from "@/components/ManualActivityModal";
import { Button, Card, Row } from "@/components/v2";
import { ApiError } from "@/lib/apiFailure";
import { describeError } from "@/lib/errorText";
import { formatDistance, formatFullDate } from "@/lib/format";
import { MANUAL_ACTIVITY_SPORTS, manualActivityHref } from "@/lib/manualActivity";
import { useDeleteManualActivity } from "@/lib/queries";
import { useDisplayUnits } from "@/lib/settings";
import type { StoredActivity } from "@/lib/types";

export function ManualActivityDetail({ activity, back }: { activity: StoredActivity; back: string }) {
  const router = useRouter();
  const units = useDisplayUnits();
  const remove = useDeleteManualActivity();
  const [confirm, setConfirm] = useState(false);
  const [editing, setEditing] = useState(false);
  const pathname = usePathname();
  const sport = MANUAL_ACTIVITY_SPORTS.find((entry) => entry.id === activity.sport)?.label ?? activity.label;

  return (
    <DetailScaffold
      backHref={back}
      caption="Attività senza orologio"
      error={<ErrorNotice advice={remove.isError ? describeError(remove.error, "Non riesco a eliminare l’attività.") : null} />}
      confirm={confirm && (
        <DeleteConfirmStrip
          message="Eliminare questa attività dal calendario?"
          isDeleting={remove.isPending}
          onCancel={() => { remove.reset(); setConfirm(false); }}
          onConfirm={() => remove.mutate(activity.activity_id, {
            onSuccess: () => router.replace(back),
            onError: (error) => { if (error instanceof ApiError && error.status === 404) router.replace(back); },
          })}
        />
      )}
      footer={!confirm && (
        <div className="ui-cta">
          {/* A copy cached before the server sent the notes would save them as empty. */}
          {activity.notes !== undefined && <Button variant="secondary" onClick={() => setEditing(true)} data-track="manual-activity.edit">Modifica</Button>}
          <Button variant="ghost" onClick={() => setConfirm(true)} data-track="manual-activity.delete">Elimina attività</Button>
        </div>
      )}
    >
      <Card inset>
        <h1 style={{ margin: "0 0 12px", overflowWrap: "anywhere" }}>{activity.title || activity.label}</h1>
        <Row label="Sport" value={sport} />
        <Row label="Data" value={formatFullDate(activity.day)} />
        <Row label="Durata" value={`${activity.minutes.toLocaleString("it-IT", { maximumFractionDigits: 2 })} min`} />
        {activity.distance_km != null && <Row label="Distanza" value={formatDistance(activity.distance_km, units, 2)} />}
        {activity.rpe != null && <Row label="Sforzo percepito" value={`${activity.rpe}/10`} />}
        {activity.notes && <Row label="Note" sub={<span style={{ whiteSpace: "pre-wrap" }}>{activity.notes}</span>} />}
      </Card>
      <ManualActivityModal
        isOpen={editing}
        onClose={() => setEditing(false)}
        activity={activity}
        onSaved={(saved) => {
          // The day or the sport may have changed: show the activity where it now is.
          const href = manualActivityHref(saved);
          if (href !== pathname) router.replace(href);
        }}
      />
    </DetailScaffold>
  );
}
