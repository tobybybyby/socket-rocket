import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "SOCKET-ROCKET WMS", template: "SOCKET-ROCKET WMS | %s" },
  description: "SOCKET-ROCKET WMS – Electrical Distribution Intelligence. Warehouse management prototype for an electrical supplies distribution centre in Vietnam.",
  applicationName: "SOCKET-ROCKET WMS",
  icons: { icon: "/icon.svg" },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full">{children}</body>
    </html>
  );
}
