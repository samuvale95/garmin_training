"use client";

import { Welcome } from "@/components/v2/onboarding/Welcome";
import { useScreenReady } from "@/lib/useScreenReady";

/** Mock-up `benvenuto`: the signed-out entry. After Google the app returns to `/`, which
 * routes a new account into the first run and an existing one to Oggi. */
export default function LoginPage() {
  useScreenReady(true);
  return <Welcome />;
}
