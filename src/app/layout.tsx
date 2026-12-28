import type { Metadata } from "next";
import { Cinzel, Inter } from "next/font/google";
import "./globals.css";

const cinzel = Cinzel({
  subsets: ["latin"],
  weight: ["500", "700", "900"],
  variable: "--font-cinzel",
});

const inter = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-inter",
});

export const metadata: Metadata = {
  title: "Project Rouge — Isometric D&D 5.5E Roguelike Arena",
  description:
    "A hand-painted dark-fantasy isometric diamond-grid roguelike arena powered by D&D 5.5E tactical combat rules, PixiJS v8, and custom painted assets.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${cinzel.variable} ${inter.variable}`}>
      <body className="bg-[#0c0b10] text-[#ede4d3] font-sans antialiased overflow-hidden select-none">
        {children}
      </body>
    </html>
  );
}
