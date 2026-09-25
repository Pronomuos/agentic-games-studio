import { Room } from "@colyseus/core";
import { Schema, type } from "@colyseus/schema";

class PongState extends Schema {
  @type("number") ballX = 0.5;
  @type("number") ballY = 0.5;
  @type("number") p1Y = 0.5;
  @type("number") p2Y = 0.5;
}

export class PongRoom extends Room {
  maxClients = 4;
  private vx = 0.008;
  private vy = 0.006;
  declare state: PongState;

  onCreate(options: { roomName?: string }) {
    this.setState(new PongState());
    if (options.roomName) {
      this.setMetadata({ roomName: options.roomName });
    }
    this.setSimulationInterval(() => this.tick(), 1000 / 30);

    this.onMessage("paddle", (client, message: { y: number }) => {
      if (typeof message.y !== "number") return;
      const y = Math.max(0.05, Math.min(0.95, message.y));
      if (this.clients.length <= 1 || client.sessionId === this.clients[0]?.sessionId) {
        this.state.p1Y = y;
      } else {
        this.state.p2Y = y;
      }
    });
  }

  private tick() {
    let ballX = this.state.ballX + this.vx;
    let ballY = this.state.ballY + this.vy;
    if (ballX <= 0.02 || ballX >= 0.98) this.vx *= -1;
    if (ballY <= 0.02 || ballY >= 0.98) this.vy *= -1;
    this.state.ballX = ballX;
    this.state.ballY = ballY;
  }
}
