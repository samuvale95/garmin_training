"use client";

import { useParams } from "next/navigation";
import { CorsaScreen } from "@/components/v2/forma/containers";

/** Analisi della corsa (mock-up `corsa`) for a stored activity id. */
export default function CorsaPage() {
  const { id } = useParams<{ id: string }>();
  return <CorsaScreen activityId={Number(id)} back="/forma/corse" />;
}
