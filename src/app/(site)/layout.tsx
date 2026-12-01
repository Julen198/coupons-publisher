import type { Metadata } from "next";
import { Archivo, JetBrains_Mono } from "next/font/google";
import Link from "next/link";
import Script from "next/script";
import { Suspense } from "react";
import { contactEmail, siteUrl } from "@/lib/site-text";
import { EVENT_PAGES } from "@/lib/event-pages";
import { consentDefaultsScript, gaMeasurementId, googleSiteVerification } from "@/lib/analytics";
import { Analytics, CookieSettingsLink } from "./analytics";
import { ChannelTag } from "./channel-tag";
import { FooterCategories, LiveFooterCategories, LiveHeader } from "./live-header";
import { SeoDrawer } from "./seo-panel";
import { HeaderCategoryProvider, SiteHeader } from "./site-header";
import { Flash } from "./flash";
import { Toaster } from "./toast";
import "./site.css";

const archivo = Archivo({ variable: "--font-archivo", subsets: ["latin"], weight: ["400", "500", "600", "700", "800"] });
const jetbrains = JetBrains_Mono({ variable: "--font-jetbrains", subsets: ["latin"], weight: ["500", "700"] });

// Linked from every page's footer: the shopping dates people search for most
const FOOTER_EVENTS = EVENT_PAGES.filter((e) => ["black-friday", "cyber-monday", "navidad", "rebajas-de-enero", "rebajas-de-verano"].includes(e.slug));

// The public deals site: indexable (the root layout keeps the panel out of search engines)
export const metadata: Metadata = {
  metadataBase: new URL(siteUrl()),
  title: { default: "CuponLab: chollos y códigos descuento verificados", template: "%s | CuponLab" },
  description: "Chollos y códigos descuento de tiendas españolas, cada uno con su fecha de caducidad y si está comprobado.",
  robots: { index: true, follow: true },
  openGraph: { siteName: "CuponLab", locale: "es_ES", type: "website" },
  // Search Console's "HTML tag" check (GOOGLE_SITE_VERIFICATION); left out when unset
  ...(googleSiteVerification() ? { verification: { google: googleSiteVerification() } } : {}),
};

export default function SiteLayout({ children, modal }: LayoutProps<"/">) {
  // Google Analytics 4 (GA_MEASUREMENT_ID): production only, so local and preview visits don't count
  const gaId = process.env.NODE_ENV === "production" ? gaMeasurementId() : "";
  return (
    <div className={`cl ${archivo.variable} ${jetbrains.variable}`}>
      <HeaderCategoryProvider>
      {/* the header reads the search box and the active section from the URL */}
      <Suspense fallback={<SiteHeader />}>
        <LiveHeader />
      </Suspense>
      {/* development only: decided on the server, so production ships neither the markup nor the drawer code */}
      {process.env.NODE_ENV !== "production" && (
        <Suspense fallback={null}>
          <SeoDrawer />
        </Suspense>
      )}
      {/* every page reads the database at request time */}
      <div id="contenido">
        <Suspense fallback={<div className="wrap loading"><p className="crumbs">Cargando chollos…</p></div>}>{children}</Suspense>
      </div>
      <footer className="foot">
        <div className="wrap">
          <span>© CuponLab · Chollos y códigos descuento verificados</span>
          <nav aria-label="Categorías y fechas de ofertas" className="foot-links">
            <Suspense fallback={<FooterCategories />}>
              <LiveFooterCategories />
            </Suspense>
            {FOOTER_EVENTS.map((e) => (
              <span key={e.slug}>
                {" · "}
                <Link href={`/ofertas/${e.slug}`}>{e.name}</Link>
              </span>
            ))}
          </nav>
          <span>
            <Link href="/tiendas">Tiendas</Link> · <Link href="/marcas">Marcas</Link> · <Link href="/calendario">Calendario de ofertas</Link> · <Link href="/metodologia">Metodología</Link> ·{" "}
            <Link href="/aviso-de-afiliacion">Aviso de afiliación</Link> · <Link href="/aviso-legal">Aviso legal</Link>
            {gaId && (
              <>
                {" "}· <CookieSettingsLink />
              </>
            )}
            {contactEmail() && (
              <>
                {" "}· <Link href="/contacto">Contacto</Link>
              </>
            )}
          </span>
        </div>
      </footer>
      {/* the sign-in modal when /entrar is opened from inside the site */}
      <Suspense fallback={null}>{modal}</Suspense>
      <Toaster />
      {/* tags each /go link with how the reader reached the site (Google, Bing, ChatGPT…) as it is followed */}
      <ChannelTag />
      {gaId && (
        <>
          {/* consent defaults before gtag.js: no analytics cookies until the reader accepts */}
          <script dangerouslySetInnerHTML={{ __html: consentDefaultsScript(gaId) }} />
          <Script src={`https://www.googletagmanager.com/gtag/js?id=${gaId}`} strategy="afterInteractive" />
          <Analytics />
        </>
      )}
      {/* after the Toaster, so its listener is up when the sign-in flash fires */}
      <Suspense fallback={null}>
        <Flash />
      </Suspense>
      </HeaderCategoryProvider>
    </div>
  );
}
