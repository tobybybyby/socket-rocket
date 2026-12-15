"use client";

/** A form that runs one analytics action and reports what happened. */
import { useActionState } from "react";
import { Toast } from "@/components/forms";
import { assignTask, loadDemoCosts, resetPlan, reviewRecommendation, saveCosts } from "@/server/analytics/actions";

const ACTIONS = { resetPlan, assignTask, saveCosts, loadDemoCosts, review: reviewRecommendation };

export function AnalyticsForm({ action, children, className }: { action: keyof typeof ACTIONS; children: React.ReactNode; className?: string }) {
  const [state, run, pending] = useActionState(ACTIONS[action] as typeof assignTask, null);
  return (
    <form action={run} className={className ?? "flex flex-wrap items-end gap-2"} aria-busy={pending}>
      {children}
      <Toast state={state} />
    </form>
  );
}

export const PrintButton = () => <button type="button" className="rounded-md border px-3 py-1.5 text-sm hover:bg-muted print:hidden" onClick={() => window.print()}>Print or save as PDF</button>;
