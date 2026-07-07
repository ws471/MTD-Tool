import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "MTD Tool 1.0",
  description: "Self Assessment record-keeping for UK sole traders",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-GB">
      <body>{children}</body>
    </html>
  );
}
