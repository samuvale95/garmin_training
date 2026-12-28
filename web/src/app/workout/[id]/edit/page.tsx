"use client";

import { Suspense, useEffect } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { SkeletonEditorForm } from "@/components/skeletons";
import { useScreenReady } from "@/lib/useScreenReady";

/** A workout that exists only on the watch calendar is no longer edited in place: it is
 * copied into Passo first. Old links land on its detail, where «Copia in Passo» is. */
function Redirect() {
  const params = useParams<{ id: string }>();
  const date = useSearchParams().get("date") ?? "";
  const router = useRouter();
  useEffect(() => {
    router.replace(`/workout/${params.id}?date=${date}`);
  }, [router, params.id, date]);
  return <SkeletonEditorForm />;
}

export default function WorkoutEditPage() {
  useScreenReady(true);
  return (
    <Suspense fallback={<SkeletonEditorForm />}>
      <Redirect />
    </Suspense>
  );
}
