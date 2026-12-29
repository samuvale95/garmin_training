"use client";

import { Skeleton } from "@/components/motion/primitives";

/** Placeholders for the shapes each screen is about to fill.
 *
 * The rule they exist to enforce: a screen never renders nothing. Pages used to
 * `return null` until their data arrived, which on a slow Garmin call meant seconds of
 * an empty (and, on the detail screens, near-black) viewport -- read as "the app is
 * broken", not "the app is loading". These keep the layout on screen instead, so the
 * real content replaces a shape rather than appearing out of a void.
 *
 * Two palettes, because the app has two: the cream screens use `Skeleton`'s own sand
 * tone, while the detail screens sit on `--ink` and need a light-on-dark wash.
 */

const DARK_FILL = "rgba(246,238,218,.09)";

export function SkeletonBlock({
  width = "100%",
  height = 16,
  radius = 8,
  dark = false,
}: {
  width?: number | string;
  height?: number | string;
  radius?: number;
  dark?: boolean;
}) {
  if (!dark) return <Skeleton width={width} height={height} radius={radius} />;
  return <div aria-hidden="true" style={{ width, height, borderRadius: radius, background: DARK_FILL }} />;
}

/** Week agenda: date, sport glyph and session title. */
export function SkeletonDayCards({ count = 7 }: { count?: number }) {
  return (
    <div className="ui-loading-placeholder sk-week" role="status" aria-label="Carico la settimana">
      {Array.from({ length: count }, (_, index) => (
        <div className="sk-week-row" key={index}>
          <SkeletonBlock width={34} height={36} />
          <SkeletonBlock width={46} height={46} radius={15} />
          <SkeletonBlock width="60%" height={16} />
        </div>
      ))}
    </div>
  );
}

/** Session hero: sport, title, figures and intensity profile. */
export function SkeletonTodayHero() {
  return (
    <div className="ui-loading-placeholder" role="status" aria-label="Carico la seduta di oggi">
      <div className="sk-hero">
        <SkeletonBlock width={100} height={12} />
        <SkeletonBlock width="65%" height={54} />
        <div className="sk-metrics">
          {[0, 1, 2].map((index) => <SkeletonBlock key={index} width="72%" height={28} />)}
        </div>
        <SkeletonBlock height={112} radius={12} />
      </div>
    </div>
  );
}

/** Title and art, metrics and the first rows of the session structure. */
export function SkeletonDetailBody() {
  return (
    <div className="ui-loading-placeholder sk-detail" role="status" aria-label="Carico la seduta">
      <div className="sk-hero">
        <div className="sk-detail-heading">
          <div>
            <SkeletonBlock width="60%" height={12} />
            <SkeletonBlock width="90%" height={38} />
          </div>
          <SkeletonBlock width="clamp(44px, 16vw, 96px)" height="clamp(44px, 16vw, 96px)" radius={14} />
        </div>
        <div className="sk-metrics">
          {[0, 1, 2].map((index) => (
            <div className="sk-detail-metric" key={index}>
              <SkeletonBlock width="76%" height={26} />
              <SkeletonBlock width="65%" height={12} />
            </div>
          ))}
        </div>
      </div>
      <div className="sk-detail-steps">
        <SkeletonBlock width={96} height={20} />
        {[0, 1, 2].map((index) => (
          <div className="sk-detail-step" key={index}>
            <SkeletonBlock width="58%" height={16} />
            <SkeletonBlock width={52} height={16} />
          </div>
        ))}
      </div>
    </div>
  );
}

/** The workout form, while the workout it will be filled with is still being read
 * (`workout/[id]/edit`): the header row, the sport chips, the title card and a few step
 * rows, on the editor's own cream background. */
export function SkeletonEditorForm() {
  return (
    <div aria-hidden="true" style={{ minHeight: "calc(100dvh - var(--topnav-h, 0px))", background: "var(--bg)", padding: "22px 20px 40px" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <SkeletonBlock width={22} height={22} radius={6} />
        <SkeletonBlock width={90} height={13} radius={6} />
        <SkeletonBlock width={22} height={22} radius={6} />
      </div>
      <div style={{ marginTop: 18 }}>
        <SkeletonBlock width="65%" height={32} radius={8} />
      </div>
      <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
        {[64, 52, 60, 62].map((width, i) => (
          <SkeletonBlock key={i} width={width} height={34} radius={999} />
        ))}
      </div>
      <div style={{ marginTop: 18 }}>
        <SkeletonBlock height={82} radius={18} />
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 26 }}>
        {[0, 1, 2].map((i) => (
          <SkeletonBlock key={i} height={58} radius={14} />
        ))}
      </div>
    </div>
  );
}

/** The planned-vs-done panel on the `/strava` screens. */
export function SkeletonStravaPanel() {
  return (
    <div aria-hidden="true">
      <div style={{ display: "flex", gap: 10, marginTop: 20 }}>
        <div style={{ flex: 1 }}>
          <SkeletonBlock height={96} radius={18} />
        </div>
        <div style={{ flex: 1 }}>
          <SkeletonBlock height={96} radius={18} />
        </div>
      </div>
      {[0, 1, 2].map((i) => (
        <div key={i} style={{ marginTop: 10 }}>
          <SkeletonBlock height={62} radius={16} />
        </div>
      ))}
    </div>
  );
}
