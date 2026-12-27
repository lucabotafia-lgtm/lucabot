import type { Metadata, Viewport } from "next";
import "./globals.css";
import { Shell } from "@/components/Shell";
import { THEME_BOOT, ThemeProvider } from "@/components/Theme";
import { PwaRegistro } from "@/components/PwaRegistro";
import { AJUSTES_BOOT } from "@/lib/ajustes-boot";

export const metadata: Metadata = {
  title: "LucaBot · Tu Coach Financiero Personal",
  description: "Libre para gastar, Hoy, Transacciones, Flujo de caja y Presupuestos. Registra por WhatsApp, revisa aquí.",
  applicationName: "LucaBot",
  icons: { icon: "/icon.svg", apple: "/icons/apple-touch-icon.png" },
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "LucaBot", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#F3F5F7" },
    { media: "(prefers-color-scheme: dark)", color: "#0F1419" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es-PE" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT }} />
        <script dangerouslySetInnerHTML={{ __html: AJUSTES_BOOT }} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;700&family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet" />
      </head>
      <body>
        <ThemeProvider>
          <Shell>{children}</Shell>
          <PwaRegistro />
        </ThemeProvider>
      </body>
    </html>
  );
}
