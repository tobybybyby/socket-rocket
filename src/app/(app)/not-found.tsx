import Link from "next/link";

export default function NotFound() {
  return (
    <div className="space-y-2">
      <h2 className="text-xl font-semibold">Not found</h2>
      <p className="text-sm text-muted-foreground">No record has that code.</p>
      <Link href="/journey" className="text-sm font-medium text-primary underline">
        Scan or type another code
      </Link>
    </div>
  );
}
