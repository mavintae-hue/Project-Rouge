import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Project Rouge v2 — 2.5D Hex Open-World D&D RPG",
  description:
    "Roam a 3-floor 2.5D Hexagon world (Lv 1–20) with a 3-hero D&D party, Bonfires, NPC side quests, 28 spells, and Ignivar the Elder Red Dragon.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          href="https://fonts.googleapis.com/css2?family=Cinzel:wght@500;700;900&family=Inter:wght@400;500;600;700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="bg-[#0c0b10] text-[#ede4d3] font-sans antialiased overflow-hidden select-none">
        {children}
      </body>
    </html>
  );
}
