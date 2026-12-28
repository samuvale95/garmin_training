"use client";

import { Suspense } from "react";
import { useParams } from "next/navigation";
import { DraftPreview } from "@/components/v2/piano/DraftPreview";
import { useProgramDraft } from "@/lib/programDrafts";
import { useScreenReady } from "@/lib/useScreenReady";

/** The common preview of a draft (waiting, failure, review and activation). */
export default function DraftPage() {
  const { id } = useParams<{ id: string }>();
  const query = useProgramDraft(id);
  useScreenReady(!query.isPending);
  return (
    <Suspense fallback={null}>
      <DraftPreview key={id} id={id} />
    </Suspense>
  );
}
