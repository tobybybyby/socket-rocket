export default function UnavailablePage() {
  return (
    <main className="mx-auto max-w-xl p-8">
      <h1 className="text-xl font-semibold">SOCKET-ROCKET WMS</h1>
      <p className="mt-2 text-muted-foreground">
        There is nothing to sign in to. Either Demo Mode is off (real sign-in is not implemented yet) or the demonstration data
        is missing. For the demonstration, set DEMO_MODE to true and run “npm run db:reset”.
      </p>
    </main>
  );
}
