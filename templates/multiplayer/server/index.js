import { createServer } from 'node:http';
import { Server, Room } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
class ArenaRoom extends Room {
  maxClients=8;
  players=new Map();
  onCreate(){
    this.setSimulationInterval(()=>this.publish(),100);
    this.onMessage('move',(client,message)=>{const p=this.players.get(client.sessionId);if(!p||!Number.isFinite(message?.x)||!Number.isFinite(message?.y))return;p.x=Math.max(14,Math.min(626,message.x));p.y=Math.max(14,Math.min(386,message.y));this.publish()});
  }
  publish(){this.broadcast('players',[...this.players.values()])}
  onJoin(client){this.players.set(client.sessionId,{id:client.sessionId,x:100+Math.random()*440,y:100+Math.random()*200});this.publish()}
  onLeave(client){this.players.delete(client.sessionId);this.publish()}
}
const http=createServer();
const server=new Server({transport:new WebSocketTransport({server:http})});
server.define('arena',ArenaRoom);
await server.listen(Number(process.env.PORT||8080),'0.0.0.0');
console.log('Arena ready');
