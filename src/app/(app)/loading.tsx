export default function Loading() {
  return (
    <div role="status" aria-label="Loading SOCKET-ROCKET WMS" className="space-y-4">
      <div className="h-7 w-52 animate-pulse rounded bg-secondary" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="panel h-28 animate-pulse" />
        ))}
      </div>
      <div className="panel h-72 animate-pulse" />
    </div>
  );
}
