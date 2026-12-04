// Shift is the throttle now, and the break is two taps of the stick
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
const clear=()=>{restartGame(); while(graceTimer>0) step(); for(let i=0;i<10;i++) step();};
const tap = k => { h.keydown({key:k, repeat:false}); step(); h.keyup({key:k}); };
const wait = secs => { for (let i = 0; i < Math.round(60*secs); i++) step(); };

// 1. Shift opens the throttle, B closes it, V does nothing at all any more
clear();
const idle = throttle;
h.keydown({key:'shift', repeat:false}); wait(2); h.keyup({key:'shift'});
const fast = throttle;
h.keydown({key:'b', repeat:false}); wait(2); h.keyup({key:'b'});
const slow = throttle;
clear();
h.keydown({key:'v', repeat:false}); wait(2); h.keyup({key:'v'});
const onV = throttle;
console.error(`throttle: idle ${idle.toFixed(2)}, holding shift ${fast.toFixed(2)}, then B ${slow.toFixed(2)}, holding V ${onV.toFixed(2)}`);
console.assert(fast > idle + 0.2, 'shift opens the throttle');
console.assert(slow < fast - 0.2, 'B still closes it');
console.assert(Math.abs(onV - idle) < 0.02, 'V is not a control any more');

// 2. Two quick taps of W break upward, and it costs a third of the bar
clear();
const bar = breakEnergy;
tap('w'); tap('w');
console.error(`double tap W: break running ${breakTimer > 0}, direction ${breakDir}, bar ${bar.toFixed(2)} -> ${breakEnergy.toFixed(2)}`);
console.assert(breakTimer > 0 && breakDir === 1, 'W twice breaks upward');
console.assert(Math.abs((bar - breakEnergy) - BREAK_COST) < 1e-6, 'and costs one break off the bar');

// 3. S twice breaks downward
clear(); wait(1);
tap('s'); tap('s');
console.error(`double tap S: break running ${breakTimer > 0}, direction ${breakDir}`);
console.assert(breakTimer > 0 && breakDir === -1, 'S twice breaks downward');

// 4. It has to be quick. A pair just over the window is two taps, a pair just under is a break.
clear();
const bar2 = breakEnergy;
tap('w'); wait(DOUBLE_TAP + 0.05); tap('w');
console.error(`taps ${(DOUBLE_TAP+0.05).toFixed(2)}s apart: break running ${breakTimer > 0}`);
console.assert(breakTimer <= 0, 'a pair just too slow is just flying');
console.assert(Math.abs(breakEnergy - bar2) < 1e-6, 'and costs nothing');
clear();
tap('w'); wait(DOUBLE_TAP - 0.05); tap('w');
console.error(`taps ${(DOUBLE_TAP-0.05).toFixed(2)}s apart: break running ${breakTimer > 0}`);
console.assert(breakTimer > 0, 'a pair inside the window is a break');
// Trimming your height with the stick must not cost you the bar
clear();
const bar2b = breakEnergy;
for (let i = 0; i < 6; i++) { tap('w'); wait(0.25); }
console.error(`six taps a quarter-second apart (trimming height): bar ${bar2b.toFixed(2)} -> ${breakEnergy.toFixed(2)}`);
console.assert(Math.abs(breakEnergy - bar2b) < 1e-6, 'tapping the stick to trim height is not a break');

// 5. Three taps is one break, not two
clear();
const bar3 = breakEnergy;
tap('w'); tap('w'); tap('w');
console.error(`three taps: bar ${bar3.toFixed(2)} -> ${breakEnergy.toFixed(2)} (one break is ${BREAK_COST.toFixed(2)})`);
console.assert(Math.abs((bar3 - breakEnergy) - BREAK_COST) < 1e-6, 'the second tap is spent, so three taps is one break');

// 6. Shift on its own no longer breaks
clear();
const bar4 = breakEnergy;
h.keydown({key:'shift', repeat:false}); wait(0.5); h.keyup({key:'shift'});
console.error(`shift alone: break running ${breakTimer > 0}, bar ${bar4.toFixed(2)} -> ${breakEnergy.toFixed(2)}`);
console.assert(breakTimer <= 0 && Math.abs(breakEnergy - bar4) < 1e-6, 'shift is the throttle, not the break');
process.exit(failed ? 1 : 0);
