"use client";

import { useParams } from "next/navigation";
import { StravaCmpScreen } from "@/components/v2/forma/containers";

/** Orologio e Strava (mock-up `strava_cmp`). */
export default function CorsaStravaPage() {
  const { id } = useParams<{ id: string }>();
  return <StravaCmpScreen activityId={Number(id)} back={`/forma/corsa/${id}`} />;
}
