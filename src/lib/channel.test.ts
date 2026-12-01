import { test } from "node:test";
import assert from "node:assert/strict";
import { channelOf, channelOrSource } from "./channel.ts";
import { clickChannel } from "./click-signals.ts";

const OWN = "cuponlab.com";

test("channelOf: search engines, assistants, social networks, mail and Telegram by referrer", () => {
  assert.equal(channelOf("https://www.google.com/", "", OWN), "google");
  assert.equal(channelOf("https://www.google.es/", "", OWN), "google");
  assert.equal(channelOf("android-app://com.google.android.googlequicksearchbox/", "", OWN), "google");
  assert.equal(channelOf("https://www.bing.com/", "", OWN), "bing");
  assert.equal(channelOf("https://duckduckgo.com/", "", OWN), "buscador");
  assert.equal(channelOf("https://chatgpt.com/", "", OWN), "chatgpt");
  assert.equal(channelOf("https://claude.ai/", "", OWN), "claude");
  assert.equal(channelOf("https://www.perplexity.ai/", "", OWN), "perplexity");
  assert.equal(channelOf("https://gemini.google.com/", "", OWN), "gemini"); // not Google search
  assert.equal(channelOf("https://copilot.microsoft.com/", "", OWN), "copilot");
  assert.equal(channelOf("https://chat.deepseek.com/", "", OWN), "ia");
  assert.equal(channelOf("https://mail.google.com/", "", OWN), "email");
  assert.equal(channelOf("https://l.facebook.com/", "", OWN), "redes");
  assert.equal(channelOf("https://t.co/", "", OWN), "redes");
  assert.equal(channelOf("https://t.me/", "", OWN), "telegram");
  assert.equal(channelOf("https://www.forocoches.com/foro/x", "", OWN), "web");
});

test("channelOf: no referrer is direct; our own site is unknown; utm_source wins", () => {
  assert.equal(channelOf("", "", OWN), "directo");
  assert.equal(channelOf("https://cuponlab.com/tiendas/fnac", "", OWN), "");
  assert.equal(channelOf("https://www.cuponlab.com/", "", OWN), "");
  assert.equal(channelOf("", "chatgpt.com", OWN), "chatgpt"); // ChatGPT tags its links
  assert.equal(channelOf("https://www.google.com/", "telegram", OWN), "telegram");
  assert.equal(channelOf("", "newsletter", OWN), "email");
  assert.equal(channelOf("", "Black Friday 2026", OWN), "blackfriday2026"); // any other campaign, as a word
  assert.equal(channelOf("not a url", "", OWN), "");
});

test("clickChannel: the page's ?c=, else what the link itself says", () => {
  assert.equal(clickChannel("google", "tienda"), "google");
  assert.equal(clickChannel("Goo-gle!", "tienda"), "google");
  assert.equal(clickChannel(null, "claude"), "claude"); // a link the assistant gave out through the MCP
  assert.equal(clickChannel(null, "telegram"), "telegram");
  assert.equal(clickChannel(null, "externo"), "web");
  assert.equal(clickChannel(null, "tienda"), "");
});

test("channelOrSource: the recorded channel, else what a campaign origin says", () => {
  assert.equal(channelOrSource("google", "chatgptcom"), "google");
  assert.equal(channelOrSource("", "chatgptcom"), "chatgpt");
  assert.equal(channelOrSource("", "perplexityai"), "perplexity");
  assert.equal(channelOrSource("", "telegram"), "telegram");
  assert.equal(channelOrSource("", "chatgpt"), "chatgpt"); // the MCP
  assert.equal(channelOrSource("", "tienda"), "");
  assert.equal(channelOrSource("", "portada"), "");
  assert.equal(channelOrSource("", ""), "");
});
