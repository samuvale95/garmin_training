"use client";

import { QueryClient, type Query } from "@tanstack/react-query";
import dynamic from "next/dynamic";
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client";
import { createSyncStoragePersister } from "@tanstack/query-sync-storage-persister";
import { useEffect, useState } from "react";
import { isTransientError } from "@/lib/apiClient";
import { ServerWaking } from "@/components/ServerWaking";
import { AppNotice } from "@/components/AppNotice";
import { mayPersist, QUERY_CACHE_KEY } from "@/lib/queries";
import { invalidateRestoredCalendar } from "@/lib/calendarCache";

const ReactQueryDevtools =
  process.env.NODE_ENV === "development"
    ? dynamic(() => import("@tanstack/react-query-devtools").then((m) => m.ReactQueryDevtools), { ssr: false })
    : () => null;

/** Every answer this app shows comes from Garmin or Strava over the network, and none
 * of it changes second to second: a calendar only changes when this app writes to it,
 * and overnight wellness figures are computed once a day. So cached data is shown
 * immediately and revalidated behind the scenes (`refetchOnMount` stays at its default
 * `true`, which does exactly that when data is already present).
 *
 * `retry: 0` on purpose: a failing Garmin call is slow, and one automatic retry only
 * doubled the time the user stared at nothing before seeing the error.
 */
const STALE_TIME = 5 * 60_000;
/** How long an unused answer is kept -- and, since it doubles as the persister's
 * `maxAge`, how far back the restored cache reaches on a cold start.
 *
 * A week, not a day: past weeks and their activities never change (see
 * `rangeStaleTime` in queries.ts), so a calendar browsed on Monday should still open
 * instantly on Friday instead of re-paying a Garmin round-trip for the same answer.
 * The stored payload is small -- a week of workouts is a few hundred bytes of JSON --
 * and `gcTime` only bounds what is *kept*, never what is shown. */
const GC_TIME = 7 * 24 * 60 * 60_000;

/** Bump to discard every persisted cache after a shape change to the stored data. */
const PERSIST_BUSTER = "passo-v2";

/** Query keys whose cached value must never be restored from a previous page load:
 * the plan keeps its own per-account mirror (see `usePlanQuery`), a sync job's progress
 * belongs to the process that ran it, and access tokens are always read fresh. */
const VOLATILE_KEYS = ["plan-state", "sync-job", "admin-agents", "mcp-tokens"];

function isPersistable(query: Query): boolean {
  // Only finished answers. A query still in flight is dehydrated with its promise, which
  // JSON turns into `{}`; restoring it threw ("promise.then is not a function") and the
  // persister then discarded the *whole* cache -- so closing the app while anything was
  // loading, which is nearly always, made the next open start from nothing.
  return query.state.status === "success" && !VOLATILE_KEYS.includes(String(query.queryKey[0]));
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: STALE_TIME,
            gcTime: GC_TIME,
            // Only what a sleeping or restarting server causes is retried (see
            // isTransientError); a real error still shows at once, as before.
            retry: (failureCount, error) => failureCount < 3 && isTransientError(error),
            retryDelay: (attempt) => [2_000, 5_000, 10_000][attempt] ?? 10_000,
            refetchOnWindowFocus: false,
          },
        },
      })
  );

  // Persisting to localStorage is what makes a reload (or reopening the installed PWA)
  // paint real data instead of an empty screen: the cache is restored asynchronously
  // after mount, so it can't cause a hydration mismatch the way reading storage during
  // the first render would.
  const [persistOptions] = useState(() => ({
    persister: createSyncStoragePersister({
      // A write still pending when the account leaves must not bring its data back.
      storage: typeof window === "undefined" ? undefined : {
        getItem: (key: string) => window.localStorage.getItem(key),
        setItem: (key: string, value: string) => { if (mayPersist()) window.localStorage.setItem(key, value); },
        removeItem: (key: string) => window.localStorage.removeItem(key),
      },
      key: QUERY_CACHE_KEY,
    }),
    maxAge: GC_TIME,
    buster: PERSIST_BUSTER,
    dehydrateOptions: { shouldDehydrateQuery: isPersistable },
  }));

  // Register and automatically check for Service Worker updates
  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
    let regRef: ServiceWorkerRegistration | null = null;
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        regRef?.update().catch(() => {});
      }
    };
    const register = () => {
      navigator.serviceWorker
        .register("/sw.js")
        .then((reg) => {
          regRef = reg;
          reg.update().catch(() => {});
          document.addEventListener("visibilitychange", onVisibility);
        })
        .catch((err) => {
          console.debug("ServiceWorker registration note:", err);
        });
    };
    if (document.readyState === "complete") {
      register();
    } else {
      window.addEventListener("load", register, { once: true });
    }
    return () => {
      window.removeEventListener("load", register);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return (
    <PersistQueryClientProvider client={queryClient} persistOptions={persistOptions} onSuccess={() => invalidateRestoredCalendar(queryClient)}>
      <ServerWaking />
      <AppNotice />
      {children}
      {process.env.NODE_ENV === "development" && <ReactQueryDevtools initialIsOpen={false} />}
    </PersistQueryClientProvider>
  );
}
