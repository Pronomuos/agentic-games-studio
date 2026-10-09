#!/usr/bin/env node
const webUrl = (process.env.PLATFORM_WEB_PUBLIC_URL ?? "https://games.flumen.tech").replace(/\/$/, "");
const apiUrl = (process.env.PLATFORM_API_PUBLIC_URL ?? webUrl).replace(/\/$/, "");
const oauthResourceUrl = process.env.FLUMEN_GAMES_UPLOAD_RESOURCE_URL?.replace(/\/$/, "")
  ?? `${apiUrl}/api/games-upload`;

async function requireOk(url, predicate) {
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok) throw new Error(`${url} returned ${response.status}`);
  if (predicate) {
    const body = await response.text();
    if (!predicate(body)) throw new Error(`${url} unexpected body: ${body.slice(0, 200)}`);
  }
}

await requireOk(`${apiUrl}/health`, (body) => body.includes("flumen-platform-api"));
await requireOk(webUrl);
const uploadGames = await fetch(`${apiUrl}/api/games-upload/games`);
if (uploadGames.status !== 401) throw new Error(`/api/games-upload/games expected 401, got ${uploadGames.status}`);

const metadataUrl = `${apiUrl}/.well-known/oauth-authorization-server`;
const authMetadata = await fetch(metadataUrl);
if (!authMetadata.ok) throw new Error(`oauth-authorization-server returned ${authMetadata.status}`);
const metadata = await authMetadata.json();
if (!metadata.token_endpoint) throw new Error("oauth-authorization-server missing token_endpoint");
if (!metadata.device_authorization_endpoint && !metadata.token_endpoint.includes("/api/auth")) {
  throw new Error("oauth-authorization-server missing device_authorization_endpoint");
}
const meProbe = await fetch(`${apiUrl}/api/games-upload/me`);
if (meProbe.status !== 401) throw new Error(`/api/games-upload/me expected 401, got ${meProbe.status}`);

const cliDcr = await fetch(`${apiUrl}/api/auth/oauth2/register`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    client_name: "cli-smoke",
    application_type: "native",
    redirect_uris: ["http://127.0.0.1/callback"],
    token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "urn:ietf:params:oauth:grant-type:device_code", "refresh_token"],
    response_types: ["code"],
    scope: "games:read games:write games:publish offline_access",
  }),
});
if (!cliDcr.ok) throw new Error(`cli oauth2/register returned ${cliDcr.status}: ${(await cliDcr.text()).slice(0, 200)}`);
const cliClient = await cliDcr.json();

const tokenProbe = await fetch(`${apiUrl}/api/auth/oauth2/token`, {
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({ grant_type: "client_credentials", client_id: "invalid-smoke-client" }),
});
if (tokenProbe.status === 415) throw new Error("oauth2/token rejects application/x-www-form-urlencoded (fix formbody)");

const slashAuthorize = await fetch(
  `${apiUrl}/api/auth/oauth2/authorize?response_type=code&client_id=${encodeURIComponent(cliClient.client_id)}&redirect_uri=${encodeURIComponent("http://127.0.0.1/callback")}&scope=games%3Aread&code_challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&code_challenge_method=S256&resource=${encodeURIComponent(`${oauthResourceUrl}/`)}`,
  { redirect: "manual" },
);
const slashLocation = slashAuthorize.headers.get("location") ?? "";
if (slashAuthorize.status === 302) {
  if (slashLocation.includes("invalid_target")) throw new Error(`trailing-slash resource rejected: ${slashLocation.slice(0, 200)}`);
  if (!slashLocation.includes("/sign-in")) throw new Error(`expected sign-in redirect, got ${slashLocation.slice(0, 200)}`);
} else if (slashAuthorize.status !== 200) {
  throw new Error(`authorize expected 200 or 302, got ${slashAuthorize.status}`);
}

console.log("Platform production smoke checks passed (Games Upload CLI OAuth).");

if (process.argv.includes("--publish")) {
  const { publishGame, publishStatus } = await import("../packages/games-publish/dist/index.js");
  const title = "Flumen Publish Smoke";
  const staticResult = await publishGame({
    title,
    visibility: "unlisted",
    files: [
      { path: "index.html", content: '<!doctype html><meta charset="utf-8"><h1>static-smoke-ready</h1>' },
    ],
  });
  if (Object.hasOwn(staticResult, "deploymentId") || Object.hasOwn(staticResult, "releaseId") || Object.hasOwn(staticResult, "generation") || Object.hasOwn(staticResult, "requestKey")) {
    throw new Error("static publish leaked an internal deployment, release, generation, or requestKey identifier");
  }

  const sourceResult = await publishGame({
    gameId: staticResult.gameId,
    visibility: "unlisted",
    kind: "source",
    files: [
      { path: "package.json", content: JSON.stringify({ name: "flumen-publish-smoke", private: true, scripts: { build: "node build.mjs" } }) },
      { path: "build.mjs", content: 'import { mkdir, writeFile } from "node:fs/promises"; await mkdir("dist"); await writeFile("dist/index.html", "<!doctype html><h1>source-smoke-ready</h1>");' },
    ],
  });
  if (sourceResult.gameId !== staticResult.gameId || sourceResult.status !== "ready") throw new Error("source publish did not replace the current game");

  const beforeFailure = await fetch(`${apiUrl}/api/games/${encodeURIComponent(sourceResult.gameId)}`).then((response) => response.json());
  if (!beforeFailure.playUrl) throw new Error("source smoke game has no playUrl");
  const sourceHtml = await fetch(beforeFailure.playUrl).then((response) => response.text());
  if (!sourceHtml.includes("source-smoke-ready")) throw new Error("source build artifact is not live");

  let failure = "";
  try {
    await publishGame({
      gameId: staticResult.gameId,
      visibility: "unlisted",
      kind: "source",
      files: [
        { path: "package.json", content: JSON.stringify({ name: "flumen-publish-smoke-failure", private: true, scripts: { build: "node fail.mjs" } }) },
        { path: "fail.mjs", content: 'console.error("intentional-smoke-build-error"); process.exit(1);' },
      ],
    });
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error);
  }
  if (!failure.includes("build_failed") || !failure.includes("intentional-smoke-build-error") || !failure.includes("previously published game")) {
    throw new Error(`failed source build was not actionable: ${failure.slice(-1_000)}`);
  }
  const failedStatus = await publishStatus(staticResult.gameId);
  if (failedStatus.status !== "failed" || failedStatus.publicUrl !== sourceResult.publicUrl) throw new Error("failed build replaced or hid the working game");
  const afterFailure = await fetch(`${apiUrl}/api/games/${encodeURIComponent(sourceResult.gameId)}`).then((response) => response.json());
  if (afterFailure.playUrl !== beforeFailure.playUrl) throw new Error("failed build changed the active artifact");
  console.log(`Publication smoke passed (static, source build, failure preservation): ${sourceResult.publicUrl}`);
}
