"use client";

import { RunnerAnim } from "@/components/v2/RunnerAnim";
import { Skeleton } from "@/components/v2/Skeleton";
import { useWaitElapsed } from "@/lib/motion";

interface LoadingIndicator3DProps {
  label?: string;
  size?: number;
  sublabel?: string;
  minHeight?: number | string;
}

export function LoadingIndicator3D({
  label = "Caricamento…",
  sublabel,
  size = 96,
  minHeight = 240,
}: LoadingIndicator3DProps) {
  const elapsed = useWaitElapsed();
  return (
    <div className="ui-loading-placeholder sk-indicator" role="status" style={{ minHeight }}>
      <div style={{ width: size, aspectRatio: "393 / 521" }} aria-hidden="true">
        {elapsed ? <RunnerAnim /> : <Skeleton height="100%" />}
      </div>
      <p>{label}</p>
      {sublabel && <small>{sublabel}</small>}
    </div>
  );
}
