# Romax Creator Tools

Local MCP server and CLI for uploading ready web-game exports to Romax. The user's Telegram Mini App approves the device and performs final public publishing; this package can only create drafts.

```sh
npx -y @romax/creator-tools connect CODE
npx -y @romax/creator-tools games
npx -y @romax/creator-tools deploy --game GAME_ID --dir dist
npx -y @romax/creator-tools status DEPLOYMENT_ID
```

For an MCP client, configure a stdio server with command `npx` and arguments `-y`, `@romax/creator-tools`, `mcp`. In the agent conversation: call `connect_romax` with the Mini App code, ask the user to approve the device, then call `finish_connection`, `list_games`, `deploy_preview` and `deployment_status`.

`ROMAX_API_URL` defaults to `https://games-api.flumen.tech`; override it for staging/local development. Set `XDG_CONFIG_HOME` to control where the revocable device credential is stored. The build directory must contain `index.html` at the root and must not contain source secrets, symlinks or hardlinks.
