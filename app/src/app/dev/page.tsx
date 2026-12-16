import { notFound } from "next/navigation";
import DevClient from "./DevClient";

// Debug harness: local development only, never shipped to production.
export default function DevPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <DevClient />;
}
