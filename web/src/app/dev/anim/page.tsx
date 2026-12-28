import { notFound } from "next/navigation";
import { AnimGallery } from "./AnimGallery";

export const metadata = { title: "Passo · Animazioni" };

/** All the app's animations on one page, real components, no API. Development only. */
export default function AnimPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <AnimGallery />;
}
