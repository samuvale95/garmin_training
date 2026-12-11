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

  // D7: v1 destinations folded into the 3 tabs. Temporary (307) while v2 is being built;
  // the destinations are W0 placeholders until their Wave 1 screens land. Sub-routes
  // (/body/load, /coach/allenarsi, …) are untouched: only the old tab roots move.
  async redirects() {
    return [
      { source: "/activities", destination: "/forma/corse", permanent: false },
      { source: "/body", destination: "/forma", permanent: false },
      { source: "/nutrition", destination: "/today/cibo", permanent: false },
      { source: "/progress", destination: "/forma", permanent: false },
      { source: "/summary", destination: "/forma", permanent: false },
      { source: "/coach", destination: "/forma/coach", permanent: false },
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
