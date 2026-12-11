import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Stamped on every interaction event so a pattern can be tied to the build that caused it.
  env: {
    NEXT_PUBLIC_APP_VERSION: (process.env.GIT_COMMIT ?? process.env.RENDER_GIT_COMMIT ?? process.env.VERCEL_GIT_COMMIT_SHA ?? "dev").slice(0, 8),
  },
  /* config options here */
  // Consente al dev server di rispondere alle richieste provenienti da
  // dispositivi sulla stessa rete locale (es. telefono via QR code).
  allowedDevOrigins: ["192.168.*.*", "10.*.*.*", "172.16.*.*"],

  // D7: v1 destinations folded into the 3 tabs. Temporary (307): the old URLs may still sit
  // in bookmarks, back stacks and notifications. Specific sub-paths come before the
  // catch-alls because the first match wins.
  async redirects() {
    const r = (source: string, destination: string) => ({ source, destination, permanent: false });
    return [
      r("/activities", "/forma/corse"),
      r("/body/prontezza", "/forma/prontezza"),
      r("/body/stato", "/today"),
      r("/body/conflict", "/today"),
      r("/body/fuel", "/today/cibo"),
      r("/body/fuel/diario", "/today/cibo/diario"),
      r("/body/fuel/history", "/today/cibo"),
      r("/body", "/forma"),
      r("/body/:path*", "/forma"),
      r("/nutrition", "/today/cibo"),
      r("/progress", "/forma"),
      r("/summary", "/forma"),
      r("/coach", "/forma/coach"),
      r("/coach/:path*", "/forma/coach"),
    ];
  },

  experimental: {
    // Route transitions run through React's <ViewTransition> (see RouteTransition.tsx).
    // The browser snapshots the outgoing screen and animates the two snapshots on the
    // compositor, so the incoming page's mount cost -- every screen here is a client
    // component that reads the query cache and localStorage on mount -- happens *before*
    // the animation starts instead of stalling it halfway through.
    viewTransition: true,
  },
};

export default nextConfig;
