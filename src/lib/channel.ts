// The arrival channel of a reader: how they reached CuponLab before clicking (Google, Bing, an AI assistant, a social
// network, Telegram, directly…). Pure, so the site's click tagger (channel-tag.tsx), /go and the tests agree.
// No server-only imports: the site's client bundle loads it.
// It is not the click's origin (clicks.source = where on CuponLab the button was): a reader who comes from Google to a
// store page and clicks there is source "tienda", channel "google". Both go in the network clickref and in the stats.
import { assistantOfSource } from "./ai-traffic.ts";

// Same shape as a click source (see sourceParam in click-signals.ts): a short lowercase word, so it can close the clickref
const word = (raw: string): string => {
  const s = raw.trim().toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 16);
  return /^[a-z][a-z0-9]{0,15}$/.test(s) ? s : "";
};

// Panel labels; any other channel (a campaign's utm_source) shows as written
export const CHANNEL_LABEL: Record<string, string> = {
  "": "Sin canal",
  directo: "Directo",
  google: "Google",
  bing: "Bing",
  buscador: "Otros buscadores",
  chatgpt: "ChatGPT",
  claude: "Claude",
  perplexity: "Perplexity",
  gemini: "Gemini",
  copilot: "Copilot",
  ia: "Otros asistentes de IA",
  redes: "Redes sociales",
  telegram: "Telegram",
  email: "Email",
  web: "Otras webs",
};

const ASSISTANT_CHANNEL: Record<string, string> = { ChatGPT: "chatgpt", Claude: "claude", Perplexity: "perplexity", Gemini: "gemini", Copilot: "copilot" };

const NAMES: [RegExp, string][] = [
  // mail first: mail.google.com is not a Google search
  [/^(mail\.google\.com|com\.google\.android\.gm|outlook\.(live|office|office365)\.com|mail\.yahoo\.com|webmail\..+|email|newsletter|mail)$/, "email"],
  [/^(t\.me|telegram\.(org|me)|web\.telegram\.org|org\.telegram\.messenger|telegram)$/, "telegram"],
  [/^((www\.|m\.|lm\.|l\.)?facebook\.com|(www\.|l\.)?instagram\.com|t\.co|(www\.)?(x|twitter)\.com|(www\.)?tiktok\.com|(www\.|old\.)?reddit\.com|(www\.)?linkedin\.com|lnkd\.in|([a-z]+\.)?pinterest\.[a-z.]+|(www\.|m\.)?youtube\.com|youtu\.be|(www\.)?threads\.(net|com)|bsky\.app|wa\.me|(web\.|api\.)?whatsapp\.com|com\.(facebook|instagram|whatsapp|zhiliaoapp)\.[a-z.]+|facebook|instagram|twitter|x|tiktok|reddit|linkedin|pinterest|youtube|threads|whatsapp|social|redes)$/, "redes"],
  [/^((www\.)?google\.[a-z.]+|com\.google\.android\.googlequicksearchbox|google)$/, "google"],
  [/^((www\.|cn\.)?bing\.com|bing)$/, "bing"],
  [/^((html\.|lite\.)?duckduckgo\.com|([a-z]+\.)?search\.yahoo\.com|(www\.)?ecosia\.org|(www\.)?yandex\.[a-z.]+|(www\.)?qwant\.com|search\.brave\.com|(www\.)?startpage\.com|(www\.)?baidu\.com|(www\.)?ask\.com|duckduckgo|yahoo|ecosia|qwant)$/, "buscador"],
];

// A referrer's host, an Android app referrer's package or a utm_source → its channel, or "" when it's none of the known ones
function channelOfName(name: string): string {
  const s = name.trim().toLowerCase();
  if (!s) return "";
  const assistant = assistantOfSource(s);
  if (assistant) return ASSISTANT_CHANNEL[assistant] ?? "ia";
  for (const [re, channel] of NAMES) if (re.test(s)) return channel;
  return "";
}

// The channel a reader arrived by, from what the landing page saw: document.referrer, the landing URL's utm_source and
// the site's own host. "directo" with no referrer; "" when the referrer is our own site (a full reload or a link opened
// in a new tab: the real arrival is lost) or can't be read.
export function channelOf(referrer: string, utmSource: string, ownHost: string): string {
  if (utmSource.trim()) return channelOfName(utmSource) || word(utmSource);
  const r = referrer.trim();
  if (!r) return "directo";
  if (!URL.canParse(r)) return "";
  const u = new URL(r);
  const host = u.hostname.toLowerCase();
  if (u.protocol === "android-app:") return channelOfName(host) || "web";
  if (!/^https?:$/.test(u.protocol)) return "";
  const own = ownHost.toLowerCase().replace(/^www\./, "");
  if (own && (host === own || host.endsWith(`.${own}`))) return "";
  return channelOfName(host) || "web";
}

// The channel when the click didn't record one: a campaign word in the origin tells it (a page reached with
// ?utm_source=chatgpt.com gives its clicks the origin "chatgptcom"; ?utm_source=telegram, "telegram"). CuponLab's own
// page kinds (portada, tienda, chollo…) tell nothing: "".
export function channelOrSource(channel: string, source: string): string {
  if (channel) return channel;
  const s = source.trim().toLowerCase();
  return channelOfName(s) || channelOfName(s.replace(/(com|ai|es|org|net|me)$/, ".$1"));
}
