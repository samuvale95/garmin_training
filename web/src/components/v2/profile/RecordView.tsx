"use client";

import { Card, Row, ScreenHeader } from "@/components/v2";
import { formatDistance } from "@/lib/format";
import { useDisplayUnits } from "@/lib/settings";
import { useRecords } from "@/lib/queries";
import { useScreenReady } from "@/lib/useScreenReady";
import { LoadError, LoadingCards } from "./parts";
import { formatDay, formatRaceTime } from "./format";
import { RECORD_ORDER } from "./ProfileView";
import s from "./profile.module.css";

/** Record personali (mock-up `record`): best times found in the runs, with the date. */
export function RecordView() {
  const units = useDisplayUnits();
  const records = useRecords();
  useScreenReady(!records.isPending);

  return (
    <div className={s.screen}>
      <ScreenHeader title="Record personali" back="/profile" />
      {records.isPending ? (
        <LoadingCards count={1} height={240} />
      ) : records.isError ? (
        <LoadError title="Non riesco a leggere i record" onRetry={() => records.refetch()} track="records" />
      ) : (
        <>
          <Card variant="flat">
            {RECORD_ORDER.map(({ key, long, distance }) => {
              const rec = records.data.records[key];
              return (
                <Row
                  key={key}
                  href={rec?.activity_id ? `/forma/corsa/${rec.activity_id}` : undefined}
                  label={distance == null ? long : formatDistance(distance, units, 2)}
                  sub={rec ? `${formatDay(rec.date)}${rec.source === "best_effort" ? ", dentro una corsa più lunga" : ""}` : "Nessuna corsa di questa distanza, ancora"}
                  value={<span className="t-num" style={{ fontSize: 20 }}>{rec ? formatRaceTime(rec.time_s) : "—"}</span>}
                />
              );
            })}
          </Card>
          <p className={s.foot}>Li trovo da solo nelle corse dell&apos;orologio, anche dentro corse più lunghe.</p>
        </>
      )}
    </div>
  );
}
