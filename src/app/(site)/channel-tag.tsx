"use client";

import { useEffect } from "react";
import { channelOf } from "@/lib/channel";

// How the reader reached CuponLab, read once when the site first loads in this tab: document.referrer and the landing
// URL's utm_source. Moving around the site afterwards is client-side navigation, which changes neither, so a click
// several pages later still knows it came from Google. Nothing is stored (no cookie, no storage): a full reload or a
// new tab starts over, and then the channel reads as unknown.
const landing = typeof window === "undefined" ? null : { referrer: document.referrer, utm: new URLSearchParams(location.search).get("utm_source") ?? "" };

export function landingChannel(): string {
  return landing ? channelOf(landing.referrer, landing.utm, location.hostname) : "";
}

// "/go/cuponlab/12?o=tienda" → "/go/cuponlab/12?o=tienda&c=google" (relative or absolute, as given)
export function withChannel(href: string): string {
  const c = landingChannel();
  if (!c) return href;
  const u = new URL(href, location.origin);
  if (u.origin !== location.origin || !u.pathname.startsWith("/go/")) return href;
  u.searchParams.set("c", c);
  return /^https?:/i.test(href) ? u.href : `${u.pathname}${u.search}${u.hash}`;
}

// Adds ?c=<channel> to a /go link just before it is followed (click, middle click, long press or "open in new tab"),
// so /go can count the click and put the channel in the network's clickref. The rendered pages stay the same for everyone.
function tag(e: Event) {
  const a = (e.target as Element | null)?.closest?.("a[href]");
  if (!(a instanceof HTMLAnchorElement)) return;
  const href = a.getAttribute("href") ?? "";
  if (!href.includes("/go/")) return;
  const tagged = withChannel(href);
  if (tagged !== href) a.setAttribute("href", tagged);
}

const EVENTS = ["pointerdown", "click", "auxclick", "contextmenu", "keydown"] as const;

export function ChannelTag() {
  useEffect(() => {
    EVENTS.forEach((ev) => document.addEventListener(ev, tag, { capture: true }));
    return () => EVENTS.forEach((ev) => document.removeEventListener(ev, tag, { capture: true }));
  }, []);
  return null;
}
