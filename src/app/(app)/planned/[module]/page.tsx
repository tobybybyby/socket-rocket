import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader, Section } from "@/components/page-parts";
import { ToneBadge } from "@/components/status-badge";
import { PLANNED } from "@/config/navigation";

export default async function PlannedPage({ params }: PageProps<"/planned/[module]">) {
  const { module } = await params;
  const planned = PLANNED.find((p) => p.slug === module);
  if (!planned) notFound();
  return (
    <>
      <PageHeader title={planned.label} description="This module is not built yet. Nothing on this page is operational.">
        <ToneBadge tone="neutral">Planned · Phase {planned.phase}</ToneBadge>
      </PageHeader>
      <div className="grid gap-4 lg:grid-cols-2">
        <Section title={`What Phase ${planned.phase} will add`}>
          <ul className="list-inside list-disc space-y-1 text-sm">
            {planned.will.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </Section>
        <Section title="Already in place">
          <p className="text-sm">{planned.ready}</p>
          <Link href="/settings?tab=roadmap" className="mt-3 inline-block text-sm font-medium text-primary hover:underline">
            See the roadmap
          </Link>
        </Section>
      </div>
    </>
  );
}
