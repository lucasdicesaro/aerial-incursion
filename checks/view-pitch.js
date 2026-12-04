// Looking up and down: the arrows pitch the view the same way they swing it, and the skyline comes along
const vm=require('vm'),fs=require('fs'),noop=()=>{};const h={};
const param=()=>({value:0,setValueAtTime:noop,setTargetAtTime:noop,exponentialRampToValueAtTime:noop,linearRampToValueAtTime:noop,cancelScheduledValues:noop});
const mkNode=()=>({connect:noop,start:noop,stop:noop,type:'',loop:false,buffer:null,frequency:param(),gain:param(),Q:param(),delayTime:param(),playbackRate:param()});
globalThis.window={addEventListener:noop,AudioContext:function(){this.state='running';this.currentTime=0;this.sampleRate=44100;this.destination={};
  this.suspend=()=>Promise.resolve();this.resume=()=>Promise.resolve();this.createOscillator=mkNode;this.createBufferSource=mkNode;
  this.createConvolver=mkNode;this.createDelay=mkNode;this.createGain=mkNode;this.createBiquadFilter=mkNode;
  this.createBuffer=(c,n)=>{const a=new Float32Array(n);return {length:n,getChannelData:()=>a};};}};
let moves=[];
const ctx=new Proxy({},{get:(t,k)=>k==='measureText'?()=>({width:10}):k==='createLinearGradient'?()=>({addColorStop:noop}):(k==='moveTo'||k==='lineTo'?((x,y)=>moves.push([x,y])):noop),set:()=>true});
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
const clear=()=>{restartGame(); while(graceTimer>0) step();};

// 1. The up arrow looks up, bounded and smooth, and the ship is untouched
clear();
h.keydown({key:'arrowup', repeat:false});
let prev = pitch, biggest = 0; const marks = [];
for (let i = 0; i < 60*3; i++) { step(); biggest = Math.max(biggest, Math.abs(pitch-prev)); prev = pitch;
  if (i % 30 === 29) marks.push(pitch); }
h.keyup({key:'arrowup'});
console.error(`holding the up arrow: ${marks.map(m=>(m*57).toFixed(0)).join(', ')} degrees at half-second steps`);
console.error(`  largest single frame of tilt: ${(biggest*57).toFixed(2)} degrees; heading drifted ${(heading*57).toFixed(2)} deg`);
console.assert(pitch > LOOK_MAX*0.95, 'the up arrow reaches the full thirty degrees');
console.assert(biggest*57 < 1.0, 'no frame jumps the view');
console.assert(Math.abs(heading) < 0.001, 'looking up does not swing it sideways');
const shipBefore = (()=>{pitch=0;return screen(project(playerToView({x:0,y:0,z:0})));})();
for (const d of [25, -25]) { pitch = d/57.3; const s = screen(project(playerToView({x:0,y:0,z:0})));
  console.assert(Math.abs(s.x-shipBefore.x)<0.01 && Math.abs(s.y-shipBefore.y)<0.01, `the ship is the pivot looking ${d} degrees`); }
console.error('the ship stays put through the tilt, as it does through the turn');

// 2. The down arrow goes the other way and letting go comes back
pitch = 0; pitchVel = 0;
h.keydown({key:'arrowdown', repeat:false});
for (let i = 0; i < 60*3; i++) step();
const down = pitch;
h.keyup({key:'arrowdown'});
for (let i = 0; i < 60*3; i++) step();
console.error(`the down arrow: ${(down*57).toFixed(0)} degrees, back to ${(pitch*57).toFixed(1)} on release`);
console.assert(down < -LOOK_MAX*0.95, 'the down arrow looks down');
console.assert(Math.abs(pitch) < 0.02, 'and it comes back to level');

// 3. Looking up and down moves the world on screen the right way, and the skyline comes with it
const ahead = {x: playerX, y: Terrain.groundAt(playerX, playerZ+60), z: playerZ+60};
pitch = 0; const flat = screen(project(toView(ahead))).y, hFlat = horizonY();
pitch = 25/57.3; const up = screen(project(toView(ahead))).y, hUp = horizonY();
pitch = -25/57.3; const dn = screen(project(toView(ahead))).y, hDn = horizonY();
console.error(`ground 60 ahead, screen y: level ${flat.toFixed(0)}, looking up ${up.toFixed(0)}, looking down ${dn.toFixed(0)}`);
console.error(`skyline, screen y: level ${hFlat.toFixed(0)}, looking up ${hUp.toFixed(0)}, looking down ${hDn.toFixed(0)}`);
console.assert(up > flat + 20, 'looking up pushes the ground down the screen');
console.assert(dn < flat - 20, 'looking down brings it up');
console.assert(hUp > hFlat + 20 && hDn < hFlat - 20, 'the skyline moves with the land, not against it');
pitch = 0;

// 4. Turning left and right carries the mountains round
const near = Mountains.ranges[Mountains.ranges.length - 1];
const skyline = () => { // The near range on its own: the far one slides at its own rate and would blur this
  const all = Mountains.ranges;
  Mountains.ranges = [near];
  moves = []; Mountains.draw();
  Mountains.ranges = all;
  return moves.reduce((a,m)=>a+m[0],0)/moves.length;
};
heading = 0; const m0 = skyline();
heading = 0.3; const mR = skyline();
heading = -0.3; const mL = skyline();
heading = 0;
console.error(`mountain skyline centre of mass: level ${m0.toFixed(0)}px, looking right ${mR.toFixed(0)}, looking left ${mL.toFixed(0)}`);
// The skyline repeats every span, so compare the shift modulo one repeat
const span = near.step * near.period;
const wrap = d => ((d + span/2) % span + span) % span - span/2;
console.error(`  shift from level: looking right ${wrap(mR-m0).toFixed(0)}px, looking left ${wrap(mL-m0).toFixed(0)}px`);
console.assert(Math.abs(wrap(mR-m0)) > 50, 'the mountains swing when the view turns');
console.assert(wrap(mR-m0) * wrap(mL-m0) < 0, 'and swing opposite ways for the two directions');
// They are at infinity, so the angle they swing through should match what a far object does
heading = 0.3;
const far = screen(project(toView({x: playerX, y: playerY, z: playerZ + 4000}))).x;
heading = 0; const far0 = screen(project(toView({x: playerX, y: playerY, z: playerZ + 4000}))).x;
console.error(`  a point four thousand out moves ${(far-far0).toFixed(0)}px; the mountains move ${(mR-m0).toFixed(0)}px`);
console.assert(Math.abs((far-far0) - wrap(mR-m0)) < 20, 'the mountains swing by the same angle as the far distance');

// 5. The screen stays covered with the view turned and tilted, and no strip is torn open
// Rows behind the ship cannot reach both edges on their own and are not meant to: what matters is that the
// strips together leave no bare background, and that none of them has a hole punched in the middle.
for (const [hd, pt] of [[0,0],[0,25],[0,-25],[30,25],[-30,-25],[30,-25],[-30,25]]) {
  heading = hd/57.3; pitch = pt/57.3;
  const spans = [], torn = [];
  for (let k = 0; k + 1 < Terrain.rows.length; k++) {
    const far = Terrain.rows[k+1];
    if (far.z <= Terrain.NEAR || far.z > 60) continue;
    const xs = Terrain.columns(far.z);
    let lo = Infinity, hi = -Infinity, kept = [];
    for (let i = 0; i < xs.length; i++) {
      const v = toView({x: xs[i], y: Terrain.heightAt(xs[i], far.phase), z: far.z});
      if (v.z <= Terrain.NEAR) continue;   // What drawStrip skips
      kept.push(i);
      const sc = screen(project(v)); lo = Math.min(lo, sc.x); hi = Math.max(hi, sc.x);
    }
    if (kept.length && kept[kept.length-1] - kept[0] !== kept.length - 1) torn.push(far.z.toFixed(1));
    if (kept.length > 1) spans.push([lo, hi]);
  }
  spans.sort((a, b) => a[0] - b[0]);
  let reach = 0;
  for (const [lo, hi] of spans) if (lo <= reach) reach = Math.max(reach, hi);
  console.error(`heading ${hd} / pitch ${pt}: land covers the screen out to ${Math.min(reach,800).toFixed(0)} of 800px, torn strips ${torn.length}`);
  console.assert(reach >= 800, `no bare background at heading ${hd} pitch ${pt}`);
  console.assert(torn.length === 0, `no strip torn open at heading ${hd} pitch ${pt} (${torn.join()})`);
}
heading = 0; pitch = 0;
process.exit(failed ? 1 : 0);
