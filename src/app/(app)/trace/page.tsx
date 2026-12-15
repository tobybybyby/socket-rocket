import { redirect } from "next/navigation";

/** The Phase 2 scan screen is now Product Journey; old links keep working. */
export default async function TracePage({ searchParams }: PageProps<"/trace">) {
  const raw = (await searchParams).q;
  const q = (Array.isArray(raw) ? raw[0] : raw) ?? "";
  redirect(q ? `/journey?q=${encodeURIComponent(q)}` : "/journey");
}
