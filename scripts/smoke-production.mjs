#!/usr/bin/env node
const apiUrl = process.env.API_PUBLIC_URL;
const appUrl = process.env.MINIAPP_PUBLIC_URL;
const multiplayerUrl = process.env.MULTIPLAYER_PUBLIC_URL;

if (!apiUrl || !appUrl || !multiplayerUrl) {
  throw new Error(
    "API_PUBLIC_URL, MINIAPP_PUBLIC_URL and MULTIPLAYER_PUBLIC_URL are required",
  );
}

async function requireOk(url) {
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok) throw new Error(`${url} returned ${response.status}`);
}

await requireOk(`${apiUrl.replace(/\/$/, "")}/health`);
await requireOk(`${apiUrl.replace(/\/$/, "")}/games/catalog`);
await requireOk(appUrl);

const multiplayerHttp = multiplayerUrl.replace(/^wss:/, "https:");
const multiplayerResponse = await fetch(multiplayerHttp, { redirect: "manual" });
if (multiplayerResponse.status >= 500) {
  throw new Error(
    `${multiplayerHttp} returned ${multiplayerResponse.status}`,
  );
}

console.log("Production smoke checks passed.");
