const vm=require('vm'),fs=require('fs'),noop=()=>{};
const param=()=>({value:0,setValueAtTime:noop,setTargetAtTime:noop,exponentialRampToValueAtTime:noop,linearRampToValueAtTime:noop,cancelScheduledValues:noop});
const mkNode=()=>({connect:noop,start:noop,stop:noop,type:'',loop:false,buffer:null,frequency:param(),gain:param(),Q:param(),delayTime:param(),playbackRate:param()});
globalThis.window={addEventListener:noop,AudioContext:function(){this.state='running';this.currentTime=0;this.sampleRate=44100;this.destination={};
  this.suspend=()=>Promise.resolve();this.resume=()=>Promise.resolve();this.createOscillator=mkNode;this.createBufferSource=mkNode;
  this.createConvolver=mkNode;this.createDelay=mkNode;this.createGain=mkNode;this.createBiquadFilter=mkNode;
  this.createBuffer=(c,n)=>{const a=new Float32Array(n);return {length:n,getChannelData:()=>a};};}};
const ctx=new Proxy({},{get:(t,k)=>k==='measureText'?()=>({width:10}):k==='createLinearGradient'?()=>({addColorStop:noop}):noop,set:()=>true});
globalThis.game={width:800,height:800,getContext:()=>ctx,addEventListener:noop,getBoundingClientRect:()=>({left:0,top:0})};
globalThis.document={addEventListener:noop,hidden:false};
// Same landscape every run. The seed is random in a browser, which would make these flake on terrain
// rather than on the thing being checked.
globalThis.location={search:'?seed=4242'};
globalThis.requestAnimationFrame=()=>1;globalThis.cancelAnimationFrame=noop;
console.log=noop;
vm.runInThisContext(fs.readFileSync(__dirname + '/../index.js','utf8'));
console.error(`loads clean. seed ${TERRAIN_SEED}, strip fade ${STRIP_FADE_Z}, margin ${TERRAIN_MARGIN}, rows ${Terrain.rows.length}, ground edge ${Terrain.edge().toFixed(0)} vs spawn ${Landscape.maxSpawnZ.toFixed(0)}`);
