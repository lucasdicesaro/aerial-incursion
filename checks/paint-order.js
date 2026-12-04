// Things are drawn in the order you see them, so a hill still hides what is behind it when the view is turned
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
restartGame(); while (graceTimer > 0) step();
for (let i = 0; i < 60 * 25; i++) step();   // Let the world fill up with drones, scenery and crates

// Everything the renderer is handed, less the strips
const scene = () => [...Backdrop.items(), ...Scenery.objects, ...Landscape.objects,
                     ...missiles.map(m => missileItem(m)), ...Pickups.items()]
                    .filter(o => o.x !== undefined && o.z > Terrain.NEAR && o.z < 60);
const stripKeys = () => Terrain.strips().map(s => ({world: s.z, view: toView(s).z}));

// An object is wrongly ordered against a strip when the two disagree about which is nearer: the strip is
// nearer in the picture (so it must be painted last, over the object) but farther in world coordinates (so
// the old sort painted it first, behind). That is a hill failing to hide what is behind it.
function inversions(keyOf) {
  const objs = scene(), strips = stripKeys();
  let bad = 0, total = 0;
  for (const o of objs) {
    const ov = toView(o).z;
    for (const s of strips) {
      total++;
      const nearerInView = s.view < ov;
      const paintedLast = keyOf(s) < keyOf(o);   // Lower key = drawn later = on top
      if (nearerInView !== paintedLast) bad++;
    }
  }
  return {bad, total, objs: objs.length};
}
const byWorld = {world: o => o.world ?? o.z, name: 'sorting on world depth'};
const byView  = {world: o => o.view ?? toView(o).z, name: 'sorting on view depth'};

for (const deg of [0, 20, 30, -30]) {
  heading = deg/57.3;
  const w = inversions(byWorld.world), v = inversions(byView.world);
  console.error(`looking ${String(deg).padStart(3)} deg, ${w.objs} things in the scene:`);
  console.error(`    on world depth: ${w.bad} of ${w.total} wrongly ordered against a strip`);
  console.error(`    on view depth:  ${v.bad} of ${v.total}`);
  console.assert(v.bad === 0, `nothing is mis-ordered at ${deg} degrees`);
  if (deg === 0) console.assert(w.bad === 0, 'looking straight ahead the two agree, so nothing changed there');
  if (Math.abs(deg) === 30) console.assert(w.bad > 0, 'the old sort really did get it wrong once turned');
}
heading = 0;
process.exit(failed ? 1 : 0);
