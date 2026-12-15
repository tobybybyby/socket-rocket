import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "VoltFlow WMS – Electrical Distribution Intelligence",
  description: "Warehouse management prototype for an electrical supplies distribution centre in Vietnam.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full">{children}</body>
    </html>
  );
}
