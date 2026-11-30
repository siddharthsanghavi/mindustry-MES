import type { Metadata } from "next";
import "./globals.css";
import { NavBar, Header } from "@/components/";
import {
  ObjectiveContextProvider,
  SettingsContextProvider,
  URLHandlerContextProvider,
} from "@/context";

export const metadata: Metadata = {
  title: "Mindustry SCADA",
  description:
    "Production calculator and flowchart planner for Mindustry (Serpulo & Erekir): exact building ratios, power generation, belts, boosters and ground affinities.",
  keywords: [
    "mindustry ratio", 
    "mindustry calculator",
    "mindustry scada",
    "factory optimizer", 
    "mindustry production chain", 
    "serpulo ratios", 
    "erekir calculator", 
    "mindustry schematic helper"
  ],
  // Original project by Duyrep (github.com/Duyrep/mindustry-calculator).
  authors: [{ name: "Duyrep" }, { name: "Turboi" }],
  openGraph: {
    title: "Mindustry SCADA",
    description: "Production calculator and flowchart planner for Mindustry (Serpulo & Erekir): exact building ratios, power generation, belts, boosters and ground affinities.",
    siteName: "Mindustry SCADA",
    images: [
      {
        url: "/og-image.png",
        width: 1200,
        height: 630,
        alt: "Mindustry SCADA Preview",
      },
    ],
    locale: "en_US",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Mindustry SCADA",
    description: "Production calculator and flowchart planner for Mindustry (Serpulo & Erekir): exact building ratios, power generation, belts, boosters and ground affinities.",
    images: ["/og-image.png"],
  },
  robots: {
    index: true,
    follow: true,
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark w-full" translate="no">
      <head>
        <meta charSet="UTF-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
      </head>
      <body>
        <SettingsContextProvider>
          <ObjectiveContextProvider>
            <URLHandlerContextProvider>
              <div className="fixed w-full z-10">
                <Header />
                <NavBar />
              </div>
              <main className="pt-24 p-2">{children}</main>
            </URLHandlerContextProvider>
          </ObjectiveContextProvider>
        </SettingsContextProvider>
      </body>
    </html>
  );
}
