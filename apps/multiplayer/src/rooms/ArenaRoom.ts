import { Room } from "@colyseus/core";
import { ArraySchema, Schema, type } from "@colyseus/schema";

class Player extends Schema {
  @type("string") id: string;
  @type("number") x = 0;
  @type("number") z = 0;

  constructor(id: string) {
    super();
    this.id = id;
  }
}

class ArenaState extends Schema {
  @type([Player]) players = new ArraySchema<Player>();
}

export class ArenaRoom extends Room {
  maxClients = 8;
  declare state: ArenaState;

  onCreate(options: { roomName?: string }) {
    this.setState(new ArenaState());
    if (options.roomName) {
      this.setMetadata({ roomName: options.roomName });
    }

    this.onMessage("move", (client, message: { dx?: number; dz?: number }) => {
      const player = this.state.players.find(
        (p: Player) => p.id === client.sessionId,
      );
      if (!player) return;
      const speed = 0.15;
      player.x += (message.dx ?? 0) * speed;
      player.z += (message.dz ?? 0) * speed;
      player.x = Math.max(-3.5, Math.min(3.5, player.x));
      player.z = Math.max(-3.5, Math.min(3.5, player.z));
    });
  }

  onJoin(client: { sessionId: string }) {
    this.state.players.push(
      new Player(client.sessionId),
    );
    const p = this.state.players[this.state.players.length - 1]!;
    p.x = (Math.random() - 0.5) * 4;
    p.z = (Math.random() - 0.5) * 4;
  }

  onLeave(client: { sessionId: string }) {
    const idx = this.state.players.findIndex(
      (p: Player) => p.id === client.sessionId,
    );
    if (idx >= 0) {
      this.state.players.splice(idx, 1);
    }
  }
}
