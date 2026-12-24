import type { Metadata, Viewport } from "next";
import { Plus_Jakarta_Sans, Space_Grotesk } from "next/font/google";
import "./globals.css";
import PwaRegistrar from "@/components/public/PwaRegistrar";
import PwaInstallPrompt from "@/components/public/PwaInstallPrompt";

const jakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-jakarta",
  display: "swap",
});

const spaceGrotesk = Space_Grotesk({
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  variable: "--font-display",
  display: "swap",
});

export const viewport: Viewport = {
  themeColor: "#050608",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
};

export const metadata: Metadata = {
  metadataBase: new URL("https://radionexo.co"),
  title: {
    default: "RADIO NEXO En Vivo — Emisora Online 24/7 | Donde Todo Conecta",
    template: "%s | RADIO NEXO",
  },
  description:
    "Escucha RADIO NEXO en vivo gratis 24/7. Emisora online HD con DJs en directo, reggaetón, pop, salsa, electrónica, chat en vivo y pedidos de canciones en tiempo real.",
  keywords: [
    "Radio Nexo",
    "radionexo.co",
    "radio online en vivo",
    "emisora online en vivo",
    "radio en vivo gratis",
    "emisora online Colombia",
    "música en vivo 24/7",
    "reggaetón en vivo",
    "pop y electrónica online",
    "DJ en vivo",
    "pedir canciones radio online",
    "chat radio en vivo",
  ],
  authors: [{ name: "RADIO NEXO", url: "https://radionexo.co" }],
  creator: "RADIO NEXO",
  publisher: "RADIO NEXO",
  category: "music",
  alternates: {
    canonical: "https://radionexo.co",
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
  openGraph: {
    type: "website",
    locale: "es_CO",
    url: "https://radionexo.co",
    siteName: "RADIO NEXO",
    title: "RADIO NEXO En Vivo — Más que música, somos conexión",
    description:
      "Sintoniza nuestra señal HD 24/7 con DJs en cabina, chat en vivo, pedidos musicales y la mejor selección de éxitos.",
  },
  twitter: {
    card: "summary_large_image",
    title: "RADIO NEXO En Vivo — Emisora Online 24/7",
    description:
      "Escucha RADIO NEXO en vivo gratis 24/7 con DJs en directo, chat y pedidos en tiempo real.",
  },
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Radio Nexo",
  },
  icons: {
    icon: [
      { url: "/favicon_nexo.png", type: "image/png" },
      { url: "/icon-192.png", type: "image/png", sizes: "192x192" },
      { url: "/icon-512.png", type: "image/png", sizes: "512x512" },
    ],
    shortcut: "/favicon_nexo.png",
    apple: [
      { url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
    ],
  },
};

const RADIO_STATION_JSON_LD = {
  "@context": "https://schema.org",
  "@type": "RadioStation",
  name: "RADIO NEXO",
  alternateName: "Radio Nexo En Vivo",
  url: "https://radionexo.co",
  logo: "https://radionexo.co/icon-512.png",
  image: "https://radionexo.co/opengraph-image",
  description:
    "Emisora online en vivo 24/7 con DJs en directo, chat interactivo, pedidos musicales y señal HD.",
  inLanguage: "es",
  broadcastFrequency: "Online HD 128kbps",
  sameAs: [
    "https://whatsapp.com/channel/0029VbE8iyG6BIEmBpfKPK0g",
    "https://discord.gg/9AksstuAC",
  ],
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="es" className={`dark h-full ${jakarta.variable} ${spaceGrotesk.variable}`}>
      <head>
        <link rel="manifest" href="/manifest.json" />
        <link rel="icon" href="/favicon_nexo.png" type="image/png" sizes="any" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
        <meta name="apple-mobile-web-app-title" content="Radio Nexo" />
        <meta name="mobile-web-app-capable" content="yes" />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(RADIO_STATION_JSON_LD) }}
        />
      </head>
      <body className="min-h-full flex flex-col bg-[#050608] text-[#f3f4f6] font-sans antialiased selection:bg-[#e5b45f] selection:text-black">
        <PwaRegistrar />
        {children}
        <PwaInstallPrompt />
      </body>
    </html>
  );
}
