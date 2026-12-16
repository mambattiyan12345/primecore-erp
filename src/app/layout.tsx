import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "PrimeCore ERP — Open-Source Cloud ERP",
  description:
    "Unified Multi-Currency Double-Entry Cloud ERP with Keyboard-First Power Mode and Modern SaaS UX.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen font-sans">{children}</body>
    </html>
  );
}
