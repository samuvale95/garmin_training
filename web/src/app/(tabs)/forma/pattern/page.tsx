"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { PatternScreen } from "@/components/v2/forma/containers";
import { Skeleton } from "@/components/v2/Skeleton";

function PatternFromQuery() {
  const params = useSearchParams();
  return <PatternScreen metric={params.get("m")} />;
}

/** Pattern (mock-up `pattern`): `?m=sonno|hrv|rhr` picks the correlation. */
export default function PatternPage() {
  return (
    <Suspense fallback={<Skeleton height={260} />}>
      <PatternFromQuery />
    </Suspense>
  );
}
