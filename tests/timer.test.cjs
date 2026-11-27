const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync(require('node:path').join(__dirname,'../timer.html'),'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
function boot({saved,now=1800000000000,failStorage=false,wake=false}={}) {
  const nodes = new Map(), handlers = {}, storage = new Map(saved?[['holdem_blind_timer_v1',saved]]:[]);
  class Element {
    constructor(){this.textContent='';this.style={};this.children=[];this.listeners={};this.disabled=false;this.hidden=false;this.value='0';this.attributes={};this.classList={toggle(){}};}
    append(child){this.children.push(child);} setAttribute(k,v){this.attributes[k]=v;} removeAttribute(k){delete this.attributes[k];} addEventListener(k,v){this.listeners[k]=v;}
  }
  for(const match of html.matchAll(/id="([^"]+)"/g))nodes.set(match[1],new Element());
  const document={visibilityState:'visible',getElementById:id=>nodes.get(id),createElement:()=>new Element(),querySelectorAll:()=>nodes.get('schedule').children,addEventListener:(k,v)=>handlers[k]=v};
  let clock=now, interval, releases=0, requests=0, tones=0, confirms=true;
  class FakeDate extends Date {static now(){return clock;}}
  class AudioContext {
    constructor(){this.state='suspended';this.currentTime=0;this.destination={};}
    async resume(){this.state='running';}
    createOscillator(){return {frequency:{},connect(){},start(){tones++;},stop(){}};}
    createGain(){return {gain:{setValueAtTime(){},linearRampToValueAtTime(){},exponentialRampToValueAtTime(){}},connect(){}};}
  }
  const navigator=wake?{wakeLock:{async request(){requests++;return {async release(){releases++;},addEventListener(){}};}}}:{};
  const context=vm.createContext({document,navigator,Date:FakeDate,console,localStorage:{getItem:k=>{if(failStorage)throw Error();return storage.get(k)??null;},setItem:(k,v)=>{if(failStorage)throw Error();storage.set(k,v);}},setInterval:fn=>interval=fn});
  context.window={AudioContext,confirm:()=>confirms,addEventListener:(k,v)=>handlers[k]=v};
  vm.runInContext(script,context);
  return {nodes,storage,handlers,eval:code=>vm.runInContext(code,context),click:async id=>nodes.get(id).listeners.click(),tick:ms=>{clock+=ms;interval();},advance:ms=>clock+=ms,confirm:v=>confirms=v,get requests(){return requests;},get releases(){return releases;},get tones(){return tones;},document};
}
const M=60000;
test('14 levels plus break total 180 minutes; exact requested blind order and ante threshold',()=>{
  const b=boot();assert.equal(b.eval('offset'),180*M);assert.equal(b.eval('STAGES.length'),15);
  assert.deepEqual(JSON.parse(b.eval('JSON.stringify(STAGES.filter(s=>s.level).map(s=>[s.sb,s.bb,s.duration/MINUTE]))')),[[100,200,15],[200,400,15],[300,600,15],[400,800,15],[500,1000,15],[600,1200,15],[800,1600,15],[1000,2000,10],[1500,3000,10],[2500,5000,10],[4000,8000,10],[6000,12000,10],[10000,20000,10],[20000,40000,10]]);
  assert.equal(b.eval('STAGES[4].start'),60*M);assert.equal(b.eval('STAGES[9].start'),120*M);
});
test('start, pause and resume preserve time without counting paused interval',async()=>{
  const b=boot();await b.click('toggle');b.tick(12345);assert.equal(b.eval('state.elapsed'),12345);await b.click('toggle');b.tick(50000);assert.equal(b.eval('state.elapsed'),12345);await b.click('toggle');b.tick(1000);assert.equal(b.eval('state.elapsed'),13345);
});
test('automatic break entry and exit; boundary notifications produce tones',async()=>{
  const b=boot();await b.click('toggle');b.tick(60*M);assert.equal(b.nodes.get('clock').textContent,'05:00');assert.equal(b.nodes.get('blind').textContent,'잠시 쉬어가세요');assert.equal(b.tones,3);b.tick(5*M);assert.equal(b.nodes.get('blind').textContent,'500 / 1,000');assert.equal(b.tones,6);
});
test('119:59 accepts rebuy; exactly 120:00 closes and applies BB ante',async()=>{
  const b=boot();await b.click('toggle');b.tick(120*M-1000);await b.click('rebuys-plus');assert.equal(b.eval('state.rebuys'),1);b.tick(1000);assert.equal(b.nodes.get('rebuys-plus').disabled,true);assert.equal(b.nodes.get('ante').textContent,'BB 앤티 3,000');await b.click('rebuys-plus');assert.equal(b.eval('state.rebuys'),1);await b.click('rebuys-minus');assert.equal(b.eval('state.rebuys'),0);
});
test('rebuy event synchronizes time even before next interval callback',async()=>{
  const b=boot();await b.click('toggle');b.advance(120*M);await b.click('rebuys-plus');assert.equal(b.eval('state.rebuys'),0);
});
test('counter bounds and chip calculation up to 680,000',async()=>{
  const b=boot();for(let i=0;i<25;i++)await b.click('rebuys-plus');assert.equal(b.eval('state.rebuys'),20);assert.equal(b.nodes.get('total-chips').textContent,'680,000');for(let i=0;i<20;i++)await b.click('players-minus');assert.equal(b.eval('state.players'),1);assert.equal(b.nodes.get('average-chips').textContent,'680,000');for(let i=0;i<20;i++)await b.click('players-plus');assert.equal(b.eval('state.players'),14);for(let i=0;i<25;i++)await b.click('rebuys-minus');assert.equal(b.eval('state.rebuys'),0);
});
test('previous, next and selected jump pause at exact stage start; cancelled navigation is inert',async()=>{
  const b=boot();await b.click('toggle');b.tick(1000);b.confirm(false);await b.click('next-level');assert.equal(b.eval('state.running'),true);b.confirm(true);await b.click('next-level');assert.equal(b.eval('state.elapsed'),15*M);assert.equal(b.eval('state.running'),false);await b.click('previous');assert.equal(b.eval('state.elapsed'),0);b.nodes.get('jump').value='9';await b.click('jump-button');assert.equal(b.eval('state.elapsed'),120*M);assert.equal(b.nodes.get('rebuys-plus').disabled,true);
});
test('running reload catches up across multiple levels and pause reload stays paused',async()=>{
  const b=boot();await b.click('toggle');b.tick(M);const saved=b.storage.get('holdem_blind_timer_v1');const c=boot({saved,now:1800000000000+121*M});assert.equal(c.eval('state.elapsed'),121*M);assert.equal(c.nodes.get('ante').textContent,'BB 앤티 3,000');await b.click('toggle');const d=boot({saved:b.storage.get('holdem_blind_timer_v1'),now:1800000000000+150*M});assert.equal(d.eval('state.elapsed'),M);assert.equal(d.eval('state.running'),false);
});
test('visibility and pagehide save; background catch-up includes break',async()=>{
  const b=boot();await b.click('toggle');b.document.visibilityState='hidden';b.handlers.visibilitychange();b.advance(66*M);b.document.visibilityState='visible';b.handlers.visibilitychange();assert.equal(b.eval('state.elapsed'),66*M);assert.equal(b.nodes.get('clock').textContent,'14:00');b.advance(1000);b.handlers.pagehide();assert.equal(JSON.parse(b.storage.get('holdem_blind_timer_v1')).elapsed,66*M+1000);
});
test('180 minute end stops automatically; reset confirmation clears counts and timeline',async()=>{
  const b=boot();await b.click('rebuys-plus');await b.click('players-minus');await b.click('toggle');b.tick(181*M);assert.equal(b.eval('state.elapsed'),180*M);assert.equal(b.eval('state.running'),false);assert.equal(b.nodes.get('clock').textContent,'00:00');assert.equal(b.nodes.get('toggle').disabled,true);b.confirm(false);await b.click('reset');assert.equal(b.eval('state.elapsed'),180*M);b.confirm(true);await b.click('reset');assert.equal(b.eval('state.elapsed'),0);assert.equal(b.eval('state.players'),14);assert.equal(b.eval('state.rebuys'),0);
});
test('corrupted or blocked storage does not prevent timer operation',async()=>{
  for(const options of [{saved:'{'},{saved:JSON.stringify({version:1,elapsed:-1})},{failStorage:true}]){const b=boot(options);assert.equal(b.nodes.get('storage-error').hidden,false);await b.click('toggle');b.tick(1000);assert.equal(b.eval('state.elapsed'),1000);}
});
test('sound toggle and audio test; wake preference can be disabled while paused',async()=>{
  const b=boot();await b.click('sound');await b.click('sound-test');assert.equal(b.tones,0);await b.click('sound');await b.click('sound-test');assert.equal(b.tones,3);await b.click('wake');assert.equal(b.eval('state.wake'),false);await b.click('wake');assert.equal(b.eval('state.wake'),true);
});
test('wake lock acquired on start, released on pause, reacquired on return',async()=>{
  const b=boot({wake:true});await b.click('toggle');await new Promise(setImmediate);assert.equal(b.requests,1);await b.click('toggle');assert.equal(b.releases,1);await b.click('toggle');await new Promise(setImmediate);assert.equal(b.requests,2);b.document.visibilityState='hidden';b.handlers.visibilitychange();b.eval('lock=null');b.document.visibilityState='visible';b.handlers.visibilitychange();await new Promise(setImmediate);assert.equal(b.requests,3);
});
test('standalone HTML has no external script/style dependencies; legacy index only adds entry link',()=>{
  assert.doesNotMatch(html,/<script[^>]+src=|<link[^>]+href=/i);assert.match(html,/viewport-fit=cover/);assert.match(html,/@media\(orientation:landscape\)/);
  // Snapshot of the original index at ff71e7a, excluding the added navigation link.
  const current=fs.readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
  const cleaned=current.split(/\r?\n/).filter(line=>!line.includes('href="./timer.html"')).join('\n');
  assert.equal(require('node:crypto').createHash('sha256').update(cleaned).digest('hex'),'6cc64bcc26e08603f5f03c6482b89d89ff0aee40eccac81597443a10512466c7');
});