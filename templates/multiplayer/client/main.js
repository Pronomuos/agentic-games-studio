
import { Client } from '@colyseus/sdk';
const canvas=document.querySelector('canvas'),context=canvas.getContext('2d'),status=document.querySelector('#status');
let room;
async function connect(){
 try{
  const url=await window.Flumen.ready;
  const client=new Client(url.replace(/^http/,'ws'));
  room=await client.joinOrCreate('arena');
  room.onMessage('players',players=>{context.clearRect(0,0,640,400);for(const p of players){context.fillStyle=p.id===room.sessionId?'#a5efbf':'#aeafff';context.beginPath();context.arc(p.x,p.y,14,0,Math.PI*2);context.fill()}status.textContent=players.length+' players · tap or click to move'});
  room.onLeave(()=>{status.textContent='Reconnecting…';window.Flumen.reconnect().then(()=>location.reload()).catch(()=>{})});
 }catch{status.textContent='Could not connect. Reload to retry.'}
}
canvas.addEventListener('pointerdown',event=>{if(!room)return;const rect=canvas.getBoundingClientRect();room.send('move',{x:(event.clientX-rect.left)*640/rect.width,y:(event.clientY-rect.top)*400/rect.height})});
await connect();
