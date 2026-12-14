import { notFound } from "next/navigation";
import { KitGallery } from "./KitGallery";

export const metadata = { title: "Passo · UI kit" };

/** Primitive gallery for Wave 0 review: every v2 primitive in its states, 3 themes.
 * Development only. */
export default function KitPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <KitGallery />;
}
