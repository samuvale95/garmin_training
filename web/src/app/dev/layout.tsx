import type { ReactNode } from "react";
import { ThemeParam } from "./ThemeParam";

export default function DevLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <ThemeParam />
      {children}
    </>
  );
}
