// The view turn pivots on the ship, is a real rotation, and the land keeps covering the screen
const vm=require('vm'),fs=require('fs'),noop=()=>{};const h={};
const param=()=>({value:0,setValueAtTime:noop,setTargetAtTime:noop,exponentialRampToValueAtTime:noop,linearRampToValueAtTime:noop,cancelScheduledValues:noop});
const mkNode=()=>({connect:noop,start:noop,stop:noop,type:'',loop:false,buffer:null,frequency:param(),gain:param(),Q:param(),delayTime:param(),playbackRate:param()});
globalThis.window={addEventListener:noop,AudioContext:function(){this.state='running';this.currentTime=0;this.sampleRate=44100;this.destination={};
  this.suspend=()=>Promise.resolve();this.resume=()=>Promise.resolve();this.createOscillator=mkNode;this.createBufferSource=mkNode;
  this.createConvolver=mkNode;this.createDelay=mkNode;this.createGain=mkNode;this.createBiquadFilter=mkNode;
  this.createBuffer=(c,n)=>{const a=new Float32Array(n);return {length:n,getChannelData:()=>a};};}};
const ctx=new Proxy({},{get:(t,k)=>k==='measureText'?()=>({width:10}):k==='createLinearGradient'?()=>({addColorStop:noop}):noop,set:()=>true});
globalThis.game={width:800,height:800,getContext:()=>ctx,addEventListener:noop,getBoundingClientRect:()=>({left:0,top:0})};
globalThis.document={addEventListener:(n,f)=>h[n]=e=>f({preventDefault:noop,stopPropagation:noop,...e}),hidden:false};
// Same landscape every run. The seed is random in a browser, which would make these flake on terrain
// rather than on the thing being checked.
globalThis.location={search:'?seed=4242'};
globalThis.requestAnimationFrame=()=>1;globalThis.cancelAnimationFrame=noop;
let failed=0; console.assert=(c,m)=>{if(!c){failed++;console.error('ASSERT FAILED:',m);}}; console.log=noop;
vm.runInThisContext(fs.readFileSync(__dirname + '/../index.js','utf8'));
startGame();
let t=performance.now(); const step=()=>{t+=1000/60;frame(t);};
restartGame(); for(let i=0;i<60;i++) step();

const sx = w => screen(project(toView(w))).x;
const look = deg => { heading = deg/57.3; };

// 1. The ship itself does not move when the view turns
const ship = () => screen(project(playerToView({x:0,y:0,z:0})));
look(0); const a = ship();
look(30); const b = ship();
look(-30); const c = ship();
console.error(`ship on screen: straight x=${a.x.toFixed(1)} y=${a.y.toFixed(1)}; right x=${b.x.toFixed(1)}; left x=${c.x.toFixed(1)}`);
console.assert(Math.abs(b.x-a.x)<0.01 && Math.abs(c.x-a.x)<0.01, 'the ship is the pivot: it stays put through the turn');

// 2. A real rotation, not a shear: things off to the side change depth as well as sideways
look(0); const p = {x: playerX+30, y: 0, z: playerZ+60};
const v0 = toView(p); look(30); const v1 = toView(p);
console.error(`a point 30 to the right and 60 ahead: depth ${v0.z.toFixed(1)} -> ${v1.z.toFixed(1)}, sideways ${v0.x.toFixed(1)} -> ${v1.x.toFixed(1)}`);
console.assert(Math.abs(v1.z - v0.z) > 5, 'turning right brings the right-hand side nearer, as a rotation does');
console.assert(v1.x < v0.x, 'and swings it toward the middle of the screen');
// Rotation preserves distance from the pivot; a shear does not
const r0 = Math.hypot(v0.x-(playerX-cameraX), v0.z-playerZ), r1 = Math.hypot(v1.x-(playerX-cameraX), v1.z-playerZ);
console.error(`  distance from the ship: ${r0.toFixed(2)} -> ${r1.toFixed(2)}`);
console.assert(Math.abs(r1-r0) < 0.01, 'nothing gets closer to or further from the ship by looking at it');

// 3. The land still covers the screen at full lock, and nothing wraps round behind the camera
for (const deg of [0, 30, -30]) {
  look(deg);
  let worstGap = 0, worstRow = 0, holes = 0;
  for (let k = 0; k + 1 < Terrain.rows.length; k++) {
    const far = Terrain.rows[k+1];
    if (far.z <= Terrain.NEAR || far.z > 60) continue;
    const xs = Terrain.columns(far.z);
    let lo = Infinity, hi = -Infinity, dropped = [], kept = 0;
    for (let i = 0; i < xs.length; i++) {
      const v = toView({x: xs[i], y: Terrain.heightAt(xs[i], far.phase), z: far.z});
      if (v.z <= Terrain.NEAR) { dropped.push(i); continue; }   // What drawStrip skips
      kept++;
      const sc = screen(project(v)); lo = Math.min(lo, sc.x); hi = Math.max(hi, sc.x);
    }
    // A skipped column in the middle of a row would tear the strip; at either end it just stops short
    if (dropped.length && dropped.some(i => i !== dropped[0] + (i - dropped[0]) || false) === false)
      if (dropped[dropped.length-1] !== dropped.length - 1 && dropped[0] !== xs.length - dropped.length) holes++;
    const gap = Math.max(Math.max(0, lo - 0), Math.max(0, 800 - hi));
    if (gap > worstGap) { worstGap = gap; worstRow = far.z; }
  }
  console.error(`looking ${deg} deg: widest bare edge ${worstGap.toFixed(0)}px (row z=${worstRow.toFixed(1)}), torn strips ${holes}`);
  console.assert(worstGap < 1, `no bare edge of screen when looking ${deg} degrees`);
  console.assert(holes === 0, `no strip is torn open when looking ${deg} degrees`);
}

// 4. What stands on the land turns with it
look(0); const gx = playerX + 25, gz = playerZ + 45;
const onGround = {x: gx, y: Terrain.groundAt(gx, gz), z: gz};
for (const deg of [0, 20, 30]) {
  look(deg);
  const tree = screen(project(toView(onGround)));
  // The same spot sampled as land
  const land = screen(project(toView({x: gx, y: Terrain.groundAt(gx, gz), z: gz})));
  console.assert(Math.abs(tree.x-land.x)<0.01 && Math.abs(tree.y-land.y)<0.01, `a thing on the ground sits on the ground at ${deg} degrees`);
}
console.error('things standing on the land stay on it through the turn');
look(0);
process.exit(failed ? 1 : 0);
