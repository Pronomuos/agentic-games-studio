import { Server } from "colyseus";
import { WebSocketTransport } from "@colyseus/ws-transport";
import { createServer } from "node:http";
import { PongRoom } from "./rooms/PongRoom.js";
import { ArenaRoom } from "./rooms/ArenaRoom.js";

const port = Number(process.env.PORT ?? 2567);

const gameServer = new Server({
  transport: new WebSocketTransport({
    server: createServer(),
  }),
});

gameServer.define("pong", PongRoom);
gameServer.define("arena", ArenaRoom);

gameServer.listen(port).then(() => {
  console.log(`Multiplayer listening on :${port}`);
});
