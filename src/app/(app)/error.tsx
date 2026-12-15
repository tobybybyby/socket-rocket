"use client";

import { Button } from "@/components/ui/button";

export default function ErrorState({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div role="alert" className="panel max-w-lg space-y-2 p-4">
      <h1 className="text-base font-semibold">This screen could not be loaded</h1>
      <p className="text-sm text-muted-foreground">Nothing was changed. {error.digest && `Reference ${error.digest}.`}</p>
      <Button onClick={reset}>Try again</Button>
    </div>
  );
}
