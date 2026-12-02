(function(){
'use strict';

var CATS=[{n:'Penn',l:''},{n:'Jobb',l:'J'},{n:'Admin',l:'A'},{n:'Privat',l:'P'},{n:'Hvile',l:'H'}];
var PH=['Hovedoppgave','Støtteoppgave','Støtteoppgave'];
var UW=1000;                 /* every field is 1000 units wide, ink is stored in these units */
var H_SLOT=190,H_PRI=190,H_DUMP=1500,H_JOURNAL=650,STEP_DUMP=750,STEP_JOURNAL=400;
var idb=null;
var metaC={},cur='',seq=0,drawing=false;
var F={};                    /* writing fields of the day on screen, by id */
var prevInk=[null,null,null];
var tool={k:'pen',c:0};
var undoStack=[];
var COL=['#e6ebf2','#6f9fdc','#9aa7ba','#c792ac','#7fb89c'];

function $(s){return document.querySelector(s);}
function el(tag,cls,text){var e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e;}
function pad(n){return String(n).padStart(2,'0');}
function keyOf(d){return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());}
function parseKey(k){var p=k.split('-').map(Number);return new Date(p[0],p[1]-1,p[2]);}
function addDays(k,n){var d=parseKey(k);d.setDate(d.getDate()+n);return keyOf(d);}
function cap(s){return s.charAt(0).toUpperCase()+s.slice(1);}
function todayKey(){return keyOf(new Date());}
function weekday(k){return parseKey(k).toLocaleDateString('nb-NO',{weekday:'long'});}
function fmtH(mins){return (mins/60).toLocaleString('nb-NO',{maximumFractionDigits:1})+' t';}

try{
  var cs=getComputedStyle(document.documentElement);
  ['--text','--c1','--c2','--c3','--c4'].forEach(function(n,i){var v=cs.getPropertyValue(n).trim();if(v)COL[i]=v;});
}catch(e){}

/* local storage: IndexedDB, with localStorage as fallback */
function openIdb(){
  return new Promise(function(res){
    try{
      var r=indexedDB.open('timeboxing',1);
      r.onupgradeneeded=function(){r.result.createObjectStore('kv');};
      r.onsuccess=function(){res(r.result);};
      r.onerror=function(){res(null);};
      r.onblocked=function(){res(null);};
    }catch(e){res(null);}
  });
}
function kvGet(key){
  return new Promise(function(res){
    if(!idb){var v=null;try{v=JSON.parse(localStorage.getItem('tbk:'+key));}catch(e){}res(v);return;}
    try{
      var q=idb.transaction('kv','readonly').objectStore('kv').get(key);
      q.onsuccess=function(){res(q.result===undefined?null:q.result);};
      q.onerror=function(){res(null);};
    }catch(e){res(null);}
  });
}
function kvSet(key,val){
  return new Promise(function(res){
    if(!idb){try{localStorage.setItem('tbk:'+key,JSON.stringify(val));}catch(e){}res();return;}
    try{
      var tx=idb.transaction('kv','readwrite');
      tx.objectStore('kv').put(val,key);
      tx.oncomplete=function(){res();};
      tx.onerror=function(){res();};
      tx.onabort=function(){res();};
    }catch(e){res();}
  });
}

/* day data */
function emptyMeta(){
  return {u:0,pri:[{t:'',d:false,m:0,x:false},{t:'',d:false,m:0,x:false},{t:'',d:false,m:0,x:false}],dump:'',j:'',s:{},ik:{},x:{b:0,j:0}};
}
function slotKey(k){return 's'+k.replace(':','');}
var SLOTS=[],SLOTSET={};
for(var hh=5;hh<=21;hh++){[0,30].forEach(function(m){var k=pad(hh)+':'+pad(m);SLOTS.push(k);SLOTSET[k]=1;});}
function clampInt(v,a,b){v=Math.round(Number(v)||0);return Math.max(a,Math.min(b,v));}
function norm(x){
  var e=emptyMeta();
  if(!x||typeof x!=='object')return e;
  e.u=Number(x.u)||0;
  if(Array.isArray(x.pri)){
    for(var i=0;i<3;i++){var p=x.pri[i];if(p&&typeof p==='object')e.pri[i]={t:String(p.t||''),d:!!p.d,m:Number(p.m)||0,x:!!p.x};}
  }
  e.dump=String(x.dump||'');
  e.j=String(x.j||'');
  if(x.s&&typeof x.s==='object'){
    Object.keys(x.s).forEach(function(k){
      if(!SLOTSET[k])return;
      var v=x.s[k]||{};var t=String(v.t||'');var c=clampInt(v.c,0,4);
      if(t||c)e.s[k]={t:t,c:c};
    });
  }
  if(x.ik&&typeof x.ik==='object'){Object.keys(x.ik).forEach(function(id){var n=Number(x.ik[id]);if(isFinite(n)&&n>0)e.ik[id]=n;});}
  if(x.x&&typeof x.x==='object'){e.x.b=clampInt(x.x.b,0,12);e.x.j=clampInt(x.x.j,0,12);}
  return e;
}
async function loadMeta(k){
  if(metaC[k])return metaC[k];
  var raw=await kvGet('m:'+k);
  if(!raw){try{raw=JSON.parse(localStorage.getItem('tb:'+k));}catch(e){}}
  metaC[k]=norm(raw);
  return metaC[k];
}

/* ink encoding */
function encodeStrokes(list){
  return list.map(function(s){
    var a=s.a,p=[],px=0,py=0;
    for(var i=0;i<a.length;i+=2){
      var x=Math.round(a[i]),y=Math.round(a[i+1]);
      if(i===0){p.push(x,y);}else{p.push(x-px,y-py);}
      px=x;py=y;
    }
    return {c:s.c,w:Math.round(s.w*100)/100,p:p};
  });
}
function decodeStrokes(arr){
  var out=[];
  if(!Array.isArray(arr))return out;
  arr.forEach(function(s){
    if(!s||!Array.isArray(s.p)||s.p.length<2)return;
    var a=[],x=Number(s.p[0])||0,y=Number(s.p[1])||0;
    a.push(x,y);
    for(var i=2;i+1<s.p.length;i+=2){x+=Number(s.p[i])||0;y+=Number(s.p[i+1])||0;a.push(x,y);}
    var w=Number(s.w);if(!isFinite(w))w=4;
    out.push({c:clampInt(s.c,0,4),w:Math.max(.3,Math.min(60,w)),a:a});
  });
  return out;
}

/* drawing */
function strokePath(ctx,a){
  var n=a.length/2;
  if(n===1){ctx.beginPath();ctx.arc(a[0],a[1],ctx.lineWidth/2,0,6.2832);ctx.fill();return;}
  ctx.beginPath();ctx.moveTo(a[0],a[1]);
  if(n===2){ctx.lineTo(a[2],a[3]);}
  else{
    for(var i=1;i<n-1;i++){
      var mx=(a[2*i]+a[2*i+2])/2,my=(a[2*i+1]+a[2*i+3])/2;
      ctx.quadraticCurveTo(a[2*i],a[2*i+1],mx,my);
    }
    ctx.lineTo(a[2*n-2],a[2*n-1]);
  }
  ctx.stroke();
}
function paintStrokes(ctx,list){
  list.forEach(function(s){
    ctx.strokeStyle=COL[s.c];ctx.fillStyle=COL[s.c];ctx.lineWidth=s.w;
    ctx.lineCap='round';ctx.lineJoin='round';
    strokePath(ctx,s.a);
  });
}
function redraw(f){
  var ctx=f.ctx;if(!ctx||!f.scale)return;
  ctx.setTransform(1,0,0,1,0,0);
  ctx.clearRect(0,0,f.cv.width,f.cv.height);
  ctx.setTransform(f.dpr*f.scale,0,0,f.dpr*f.scale,0,0);
  paintStrokes(ctx,f.strokes);
}
function liveSeg(f,a){
  var ctx=f.ctx,n=a.length/2;if(!ctx||n<2)return;
  ctx.setTransform(f.dpr*f.scale,0,0,f.dpr*f.scale,0,0);
  ctx.strokeStyle=COL[tool.c];ctx.lineWidth=f.pw;ctx.lineCap='round';ctx.lineJoin='round';
  ctx.beginPath();
  if(n===2){ctx.moveTo(a[0],a[1]);ctx.lineTo(a[2],a[3]);}
  else{
    var i=n-2;
    ctx.moveTo((a[2*i-2]+a[2*i])/2,(a[2*i-1]+a[2*i+1])/2);
    ctx.quadraticCurveTo(a[2*i],a[2*i+1],(a[2*i]+a[2*i+2])/2,(a[2*i+1]+a[2*i+3])/2);
  }
  ctx.stroke();
}
function drawMini(cv,list){
  var ctx=cv.getContext('2d');if(!ctx)return;
  var w=220,h=42,dpr=2;
  cv.width=w*dpr;cv.height=h*dpr;
  ctx.setTransform(dpr*w/UW,0,0,dpr*w/UW,0,0);
  paintStrokes(ctx,list);
}
var ro=null;
try{
  ro=new ResizeObserver(function(entries){
    entries.forEach(function(en){
      var f=en.target._f;if(!f)return;
      var r=en.target.getBoundingClientRect();
      if(r.width<2||r.height<2)return;
      var dpr=Math.min(window.devicePixelRatio||1,3);
      f.dpr=dpr;f.scale=r.width/UW;
      f.cv.width=Math.round(r.width*dpr);f.cv.height=Math.round(r.height*dpr);
      redraw(f);
    });
  });
}catch(e){ro=null;}

function distSeg(px,py,ax,ay,bx,by){
  var dx=bx-ax,dy=by-ay,l=dx*dx+dy*dy,t=l?((px-ax)*dx+(py-ay)*dy)/l:0;
  t=Math.max(0,Math.min(1,t));
  var cx=ax+t*dx,cy=ay+t*dy;
  return Math.sqrt((px-cx)*(px-cx)+(py-cy)*(py-cy));
}
function hitStroke(s,x,y,r){
  var a=s.a,rr=r+s.w/2;
  if(a.length===2)return Math.sqrt((a[0]-x)*(a[0]-x)+(a[1]-y)*(a[1]-y))<=rr;
  for(var i=0;i+3<a.length;i+=2){if(distSeg(x,y,a[i],a[i+1],a[i+2],a[i+3])<=rr)return true;}
  return false;
}

/* fields */
function makeField(id,H,textEl){
  var box=el('div','fld');
  var cv=el('canvas','ink');
  box.appendChild(textEl);box.appendChild(cv);
  var f={id:id,box:box,txt:textEl,cv:cv,ctx:null,H:H,strokes:[],u:0,scale:0,dpr:1,pw:2};
  try{f.ctx=cv.getContext('2d');}catch(e){}
  box._f=f;F[id]=f;
  setH(f,H);
  attachInk(f);
  if(ro)ro.observe(box);
  return f;
}
function setH(f,H){f.H=H;f.box.style.aspectRatio=UW+' / '+H;}
function attachInk(f){
  var cv=f.cv,st=null,erased=null,lastType='',moved=false;
  function pos(e){
    var r=cv.getBoundingClientRect();
    var s=r.width/UW||1;
    return {x:(e.clientX-r.left)/s,y:(e.clientY-r.top)/s};
  }
  function focusText(){try{f.txt.focus();}catch(e){}}
  function stylusGuard(e){
    if(tool.k==='text')return;
    var t=(e.touches&&e.touches[0])||(e.changedTouches&&e.changedTouches[0]);
    if(t&&t.touchType==='stylus'&&e.cancelable)e.preventDefault();
  }
  cv.addEventListener('touchstart',stylusGuard,{passive:false});
  cv.addEventListener('touchmove',stylusGuard,{passive:false});
  cv.addEventListener('pointerdown',function(e){
    lastType=e.pointerType;moved=false;
    if(e.pointerType==='touch')return;
    if(e.pointerType==='mouse'&&e.button!==0)return;
    if(tool.k==='text')return;
    e.preventDefault();
    try{cv.setPointerCapture(e.pointerId);}catch(x){}
    var p=pos(e);
    drawing=true;
    if(tool.k==='erase'){
      erased=[];eraseAt(f,p,erased);
    }else{
      f.pw=2.2/(f.scale||1);
      st={c:tool.c,w:f.pw,a:[p.x,p.y]};
      liveSeg(f,[p.x,p.y,p.x+.01,p.y]);
    }
  });
  cv.addEventListener('pointermove',function(e){
    if(!drawing||(!st&&!erased))return;
    moved=true;
    var evs=(e.getCoalescedEvents&&e.getCoalescedEvents())||[];
    if(!evs.length)evs=[e];
    for(var i=0;i<evs.length;i++){
      var p=pos(evs[i]);
      if(erased){eraseAt(f,p,erased);continue;}
      var a=st.a,n=a.length;
      var dx=p.x-a[n-2],dy=p.y-a[n-1];
      if(dx*dx+dy*dy<2.25)continue;
      a.push(p.x,p.y);
      liveSeg(f,a);
    }
  });
  function finish(e){
    if(e.pointerType==='touch'){
      if(!moved&&e.type==='pointerup')focusText();
      return;
    }
    if(tool.k==='text'){if(e.type==='pointerup')focusText();return;}
    if(!drawing)return;
    drawing=false;
    if(erased){
      if(erased.length){
        erased.sort(function(a,b){return a.i-b.i;});
        undoStack.push({t:'erase',f:f.id,items:erased});
        commitInk(f);redraw(f);derived();
      }
      erased=null;return;
    }
    if(st){
      var s=st;st=null;
      var prevCat=null;
      if(f.slot&&tool.c>0){prevCat=getCat(f.slot);setCat(f.slot,tool.c);}
      f.strokes.push(s);
      undoStack.push({t:'add',f:f.id,s:s,slot:f.slot||null,pc:prevCat});
      redraw(f);commitInk(f);derived();
    }
  }
  cv.addEventListener('pointerup',finish);
  cv.addEventListener('pointercancel',finish);
  cv.addEventListener('click',function(){
    if(tool.k==='text'||lastType==='touch')focusText();
  });
}
function eraseAt(f,p,list){
  var r=12/(f.scale||1),hit=false;
  for(var i=f.strokes.length-1;i>=0;i--){
    if(hitStroke(f.strokes[i],p.x,p.y,r)){
      list.push({i:i,s:f.strokes[i]});
      f.strokes.splice(i,1);hit=true;
    }
  }
  if(hit)redraw(f);
}
function undo(){
  var a=undoStack.pop();if(!a)return;
  var f=F[a.f];if(!f)return;
  if(a.t==='add'){
    var i=f.strokes.indexOf(a.s);if(i>=0)f.strokes.splice(i,1);
    if(a.slot&&a.pc!==null)setCat(a.slot,a.pc);
  }else{
    a.items.forEach(function(it){f.strokes.splice(Math.min(it.i,f.strokes.length),0,it.s);});
  }
  redraw(f);commitInk(f);derived();
}

/* saving: everything stays on this device */
function setSync(t){$('#sync').textContent=t;$('#jmeta').textContent=t;}
function touchMeta(k){
  var m=metaC[k];m.u=Date.now();
  kvSet('m:'+k,m);
  setSync('Lagret på denne enheten');
}
function commitInk(f){
  f.u=Date.now();
  kvSet('i:'+cur+':'+f.id,{u:f.u,st:encodeStrokes(f.strokes)});
  var m=metaC[cur];
  m.ik[f.id]=f.u;
  if(f.pri!==undefined&&!f.strokes.length&&!m.pri[f.pri].t.trim()){m.pri[f.pri].d=false;m.pri[f.pri].m=0;m.pri[f.pri].x=false;}
  touchMeta(cur);
  if(f.pri!==undefined)paintPri(f.pri);
}

/* build the page */
var grid=$('#grid');
SLOTS.forEach(function(k,i){
  if(i%2===0){
    var h=Number(k.slice(0,2));
    var row=el('div','hour'+(h>=18?' eve':''));
    row.id='row'+h;
    row.appendChild(el('span','hl',pad(h)));
    grid.appendChild(row);
  }
});
var slotUI={};
SLOTS.forEach(function(k){
  var row=$('#row'+Number(k.slice(0,2)));
  var inp=el('input','ftxt');inp.type='text';inp.maxLength=120;inp.autocomplete='off';
  inp.setAttribute('aria-label','Kl '+k);
  var f=makeField(slotKey(k),H_SLOT,inp);
  f.slot=k;
  f.box.classList.add('cell');
  var dot=el('button','dot');dot.type='button';
  var dit=el('button','dit','″');dit.type='button';
  dit.title='Fortsett forrige blokk';dit.setAttribute('aria-label','Fortsett forrige blokk');
  f.box.appendChild(dot);f.box.appendChild(dit);
  row.appendChild(f.box);
  slotUI[k]={f:f,dot:dot,dit:dit,txt:inp};
  inp.addEventListener('input',function(){setSlot(k,{t:inp.value});});
  dot.addEventListener('click',function(){var s=metaC[cur].s[k]||{c:0};setSlot(k,{c:((s.c||0)+1)%5});});
  dit.addEventListener('click',function(){
    var i=SLOTS.indexOf(k);if(i<1)return;
    var p=metaC[cur].s[SLOTS[i-1]]||{t:'',c:0};
    setSlot(k,{t:p.t,c:p.c||0});
  });
});

var chipEls=[];
(function(){
  var box=$('#chips');
  for(var i=1;i<=4;i++){
    var c=el('span','chip');c.style.setProperty('--cc','var(--c'+i+')');
    var tx=el('span','',CATS[i].n);
    c.appendChild(el('span','sw'));c.appendChild(tx);box.appendChild(c);chipEls.push({c:c,tx:tx});
  }
})();

var pris=[];
function buildPri(i){
  var row=el('div','pri');
  var chk=el('button','chk');chk.type='button';
  var inp=el('input','ftxt');inp.type='text';inp.maxLength=140;inp.autocomplete='off';
  inp.placeholder=PH[i];inp.setAttribute('aria-label','Prioritet '+(i+1));
  var f=makeField('p'+i,H_PRI,inp);f.pri=i;
  var tag=el('div','ptag');tag.hidden=true;
  row.appendChild(chk);row.appendChild(f.box);row.appendChild(tag);$('#pris').appendChild(row);
  pris.push({row:row,chk:chk,inp:inp,tag:tag,f:f});
  inp.addEventListener('input',function(){
    var p=metaC[cur].pri[i];p.t=inp.value;
    if(!p.t.trim()&&!f.strokes.length){p.d=false;p.m=0;p.x=false;}
    paintPri(i);derived();touchMeta(cur);
  });
  chk.addEventListener('click',function(){
    var p=metaC[cur].pri[i];if(!p.t.trim()&&!f.strokes.length)return;
    p.d=!p.d;paintPri(i);derived();touchMeta(cur);
  });
}
for(var pi=0;pi<3;pi++)buildPri(pi);

var dumpTxt=el('textarea','ftxt');dumpTxt.placeholder='Skriv eller tegn alt, sorter senere.';dumpTxt.setAttribute('aria-label','Brain dump');
var dumpF=makeField('b',H_DUMP,dumpTxt);dumpF.box.classList.add('box');$('#dumpMount').appendChild(dumpF.box);
var jTxt=el('textarea','ftxt');jTxt.placeholder='Hvordan gikk dagen? Hva fungerte, hva gjorde ikke det, og hva tar du med deg videre?';jTxt.setAttribute('aria-label','Dagbok for dagen');
var jF=makeField('j',H_JOURNAL,jTxt);jF.box.classList.add('box');$('#journalMount').appendChild(jF.box);
dumpTxt.addEventListener('input',function(){metaC[cur].dump=dumpTxt.value;touchMeta(cur);});
jTxt.addEventListener('input',function(){metaC[cur].j=jTxt.value;touchMeta(cur);});
$('#bMore').addEventListener('click',function(){var m=metaC[cur];m.x.b=Math.min(12,m.x.b+1);setH(dumpF,H_DUMP+STEP_DUMP*m.x.b);touchMeta(cur);});
$('#jMore').addEventListener('click',function(){var m=metaC[cur];m.x.j=Math.min(12,m.x.j+1);setH(jF,H_JOURNAL+STEP_JOURNAL*m.x.j);touchMeta(cur);});

/* toolbar */
var toolBtns=[];
(function(){
  var bar=$('#tools');
  function add(label,k,c,sw){
    var b=el('button','tool');b.type='button';
    if(sw){var s=el('span','sw');s.style.setProperty('--cc',sw);b.appendChild(s);}
    b.appendChild(el('span','',label));
    b.addEventListener('click',function(){setTool(k,c);});
    bar.appendChild(b);toolBtns.push({b:b,k:k,c:c});
    return b;
  }
  add('Penn','pen',0,'var(--text)');
  add('Jobb','pen',1,'var(--c1)');
  add('Admin','pen',2,'var(--c2)');
  add('Privat','pen',3,'var(--c3)');
  add('Hvile','pen',4,'var(--c4)');
  bar.appendChild(el('span','sep'));
  add('Visk','erase',0,null);
  add('Tekst','text',0,null);
  bar.appendChild(el('span','grow'));
  var u=el('button','tool','Angre');u.type='button';u.addEventListener('click',undo);bar.appendChild(u);
})();
function setTool(k,c){
  tool={k:k,c:c};
  toolBtns.forEach(function(t){t.b.setAttribute('aria-pressed',(t.k===k&&t.c===c)?'true':'false');});
  document.body.classList.toggle('tool-text',k==='text');
}
setTool('pen',0);

/* category helpers */
function getCat(k){var s=metaC[cur].s[k];return s?s.c||0:0;}
function setCat(k,c){setSlot(k,{c:c});}
function setSlot(k,patch){
  var m=metaC[cur];
  var s=Object.assign({t:'',c:0},m.s[k],patch);
  if(!s.t&&!s.c)delete m.s[k];else m.s[k]=s;
  paintSlot(k);derived();touchMeta(cur);
}

/* painting */
function paintSlot(k){
  var m=metaC[cur],s=m.s[k]||{t:'',c:0},u=slotUI[k];
  var c=s.c||0;
  u.f.box.classList.toggle('has',c>0);
  ['c1','c2','c3','c4'].forEach(function(n,i){u.f.box.classList.toggle(n,c===i+1);});
  u.dot.textContent=CATS[c].l;
  u.dot.setAttribute('aria-label',(c?'Kategori '+CATS[c].n:'Ingen kategori')+'. Trykk for å bytte');
  u.dot.title=c?CATS[c].n:'Velg kategori';
  if(u.txt.value!==s.t)u.txt.value=s.t;
}
function paintPri(i){
  var p=metaC[cur].pri[i],r=pris[i];
  var has=!!(p.t.trim()||r.f.strokes.length);
  if(r.inp.value!==p.t)r.inp.value=p.t;
  r.row.classList.toggle('done',p.d);
  r.chk.textContent=p.d?'✓':'';
  r.chk.setAttribute('aria-pressed',p.d?'true':'false');
  r.chk.setAttribute('aria-label',p.d?'Merk som ikke ferdig':'Merk som ferdig');
  if(p.m>0&&has){
    r.tag.hidden=false;
    r.tag.classList.toggle('warn',p.m>=2);
    r.tag.textContent=p.m>=2?('Flyttet '+p.m+' ganger. Kutt den, del den opp eller gi den bort.'):'Flyttet 1 gang';
  }else{r.tag.hidden=true;}
}
function slotHas(k){
  var s=metaC[cur].s[k];
  return !!((s&&s.t.trim())||F[slotKey(k)].strokes.length);
}
function derived(){
  var m=metaC[cur];
  var first=-1,last=-1,filled=0,mins=[0,0,0,0,0],needEve=false;
  SLOTS.forEach(function(k,i){
    var s=m.s[k];var has=slotHas(k);
    var prev=i>0?m.s[SLOTS[i-1]]:null;
    var prevUseful=!!(prev&&(prev.c>0||prev.t.trim()));
    slotUI[k].f.box.classList.toggle('canDit',!has&&!(s&&s.c)&&prevUseful);
    if(has){filled++;if(first<0)first=i;last=i;}
    if(s&&s.c)mins[s.c]+=30;
    if(has&&k>='18:00')needEve=true;
    if(s&&s.c&&k>='18:00')needEve=true;
  });
  for(var i=1;i<=4;i++){
    chipEls[i-1].tx.textContent=CATS[i].n+(mins[i]?' '+fmtH(mins[i]):'');
    chipEls[i-1].c.classList.toggle('on',mins[i]>0);
  }
  var note=$('#note');
  note.classList.remove('warn');
  var span=last-first+1;
  if(!filled){note.textContent='Ingen blokker lagt inn.';}
  else if(span>=6){
    var share=Math.round(filled/span*100);
    if(share>=75){note.textContent=share+' % planlagt. Hold 30 til 40 % åpent som buffer.';note.classList.add('warn');}
    else{note.textContent=share+' % planlagt.';}
  }else{note.textContent=fmtH(filled*30)+' planlagt.';}
  var used=0,done=0;
  m.pri.forEach(function(p,idx){if(p.t.trim()||pris[idx].f.strokes.length){used++;if(p.d)done++;}});
  $('#pmeta').textContent=used?(done+' av '+used+' ferdig'):'';
  var on=needEve||eveOn;
  document.body.classList.toggle('showEve',on);
  $('#eveBtn').textContent=on?'Skjul kveld':'Vis kveld til 22';
  $('#eveBtn').disabled=needEve;
}
function markNow(){
  SLOTS.forEach(function(k){slotUI[k].f.box.classList.remove('now');});
  if(cur!==todayKey())return;
  var n=new Date();
  var k=pad(n.getHours())+':'+(n.getMinutes()>=30?'30':'00');
  if(slotUI[k])slotUI[k].f.box.classList.add('now');
}
function paintCarry(){
  var pk=addDays(cur,-1),prev=metaC[pk];
  var list=$('#carryList');list.textContent='';
  var n=0;
  if(prev&&pk<=todayKey()){
    prev.pri.forEach(function(p,idx){
      var ink=prevInk[idx]||[];
      if((!p.t.trim()&&!ink.length)||p.d||p.x)return;
      n++;
      var li=el('div','carryItem');
      var body=el('div','ct');
      if(ink.length){var mini=el('canvas','mini');body.appendChild(mini);drawMini(mini,ink);}
      if(p.t.trim())body.appendChild(el('div','',p.t));
      li.appendChild(body);
      var b=el('button','btn small','Flytt hit');b.type='button';
      b.addEventListener('click',function(){carryOver(idx);});
      li.appendChild(b);list.appendChild(li);
    });
  }
  $('#carry').hidden=n===0;
  $('#carryTitle').textContent='Ikke ferdig fra '+weekday(pk);
  $('#carryNote').textContent='';
}
function carryOver(idx){
  var pk=addDays(cur,-1),prev=metaC[pk],d=metaC[cur];
  var src=prev.pri[idx];
  var slot=-1;
  for(var i=0;i<3;i++){if(!d.pri[i].t.trim()&&!pris[i].f.strokes.length){slot=i;break;}}
  if(slot<0){$('#carryNote').textContent='Alle tre plassene er i bruk. Fullfør eller fjern en først.';return;}
  d.pri[slot]={t:src.t,d:false,m:(src.m||0)+1,x:false};
  var f=pris[slot].f;
  f.strokes=decodeStrokes(encodeStrokes(prevInk[idx]||[]));
  redraw(f);
  src.x=true;
  touchMeta(pk);
  commitInk(f);
  paintAll();
}
function paintSwitch(){
  var b=$('#switchDay'),t=todayKey();
  if(cur===t){b.hidden=false;b.textContent='Planlegg i morgen';}
  else if(cur===addDays(t,1)){b.hidden=false;b.textContent='Tilbake til i dag';}
  else{b.hidden=true;}
}
function paintAll(){
  var m=metaC[cur];
  var date=parseKey(cur);
  $('#dlabel').textContent=cap(date.toLocaleDateString('nb-NO',{weekday:'long',day:'numeric',month:'long'}));
  var diff=Math.round((date-parseKey(todayKey()))/86400000);
  var rel=diff===0?'I dag':diff===1?'I morgen':diff===-1?'I går':'';
  $('#drel').textContent=rel?rel.toLowerCase():'';
  for(var i=0;i<3;i++)paintPri(i);
  if(dumpTxt.value!==m.dump)dumpTxt.value=m.dump;
  if(jTxt.value!==m.j)jTxt.value=m.j;
  setH(dumpF,H_DUMP+STEP_DUMP*m.x.b);
  setH(jF,H_JOURNAL+STEP_JOURNAL*m.x.j);
  SLOTS.forEach(paintSlot);
  derived();paintCarry();paintSwitch();markNow();
}
var eveOn=false;
try{eveOn=localStorage.getItem('tb:eve')==='1';}catch(e){}

async function setDate(k){
  var my=++seq;
  var pk=addDays(k,-1);
  await loadMeta(k);await loadMeta(pk);
  var ids=Object.keys(F),inks={};
  await Promise.all(ids.map(async function(id){inks[id]=await kvGet('i:'+k+':'+id);}));
  var pin=await Promise.all([0,1,2].map(function(i){return kvGet('i:'+pk+':p'+i);}));
  if(my!==seq)return;
  cur=k;undoStack.length=0;drawing=false;
  ids.forEach(function(id){
    var v=inks[id];F[id].strokes=v?decodeStrokes(v.st):[];F[id].u=v?(Number(v.u)||0):0;
    redraw(F[id]);
  });
  prevInk=pin.map(function(v){return v?decodeStrokes(v.st):null;});
  $('#copybox').hidden=true;$('#copied').textContent='';
  paintAll();
}

/* controls */
$('#prev').addEventListener('click',function(){setDate(addDays(cur,-1));});
$('#next').addEventListener('click',function(){setDate(addDays(cur,1));});
$('#goToday').addEventListener('click',function(){setDate(todayKey());});
$('#goTomorrow').addEventListener('click',function(){setDate(addDays(todayKey(),1));});
$('#switchDay').addEventListener('click',function(){
  var t=todayKey();
  setDate(cur===t?addDays(t,1):t);
  try{window.scrollTo(0,0);}catch(e){}
});
$('#eveBtn').addEventListener('click',function(){
  eveOn=!eveOn;
  try{localStorage.setItem('tb:eve',eveOn?'1':'0');}catch(e){}
  derived();
});
$('#copy').addEventListener('click',async function(){
  var d=metaC[cur];
  var lines=[$('#dlabel').textContent,'','Topp 3'];
  d.pri.forEach(function(p,i){if(p.t.trim())lines.push((i+1)+'. '+(p.d?'[x] ':'')+p.t);});
  lines.push('','Plan');
  SLOTS.forEach(function(k){var s=d.s[k];if(s&&s.t.trim())lines.push(k+' '+s.t+(s.c?' ('+CATS[s.c].n+')':''));});
  if(d.dump.trim()){lines.push('','Brain dump',d.dump.trim());}
  if(d.j.trim()){lines.push('','Dagbok',d.j.trim());}
  var text=lines.join('\n');
  var box=$('#copybox'),msg=$('#copied');
  try{
    await navigator.clipboard.writeText(text);
    box.hidden=true;msg.textContent='Kopiert';
  }catch(e){
    box.hidden=false;box.value=text;box.focus();box.select();
    msg.textContent='Kopiering ble blokkert. Teksten er markert, kopier den manuelt.';
  }
  setTimeout(function(){if(msg.textContent==='Kopiert')msg.textContent='';},2500);
});
document.addEventListener('visibilitychange',function(){
  if(!document.hidden){markNow();}
});
setInterval(markNow,60000);

/* backup: one JSON file with every day, ink included */
function kvAll(){
  return new Promise(function(res){
    var out={};
    if(!idb){
      try{
        for(var i=0;i<localStorage.length;i++){
          var lk=localStorage.key(i);
          if(lk&&lk.indexOf('tbk:')===0){try{out[lk.slice(4)]=JSON.parse(localStorage.getItem(lk));}catch(e){}}
        }
      }catch(e){}
      res(out);return;
    }
    try{
      var q=idb.transaction('kv','readonly').objectStore('kv').openCursor();
      q.onsuccess=function(){
        var c=q.result;
        if(c){out[String(c.key)]=c.value;c.continue();}else{res(out);}
      };
      q.onerror=function(){res(out);};
    }catch(e){res(out);}
  });
}
function validKey(k){return /^m:\d{4}-\d{2}-\d{2}$/.test(k)||/^i:\d{4}-\d{2}-\d{2}:[a-z0-9]+$/.test(k);}
function stamp(v){return v&&typeof v==='object'?(Number(v.u)||0):0;}
function backupMsg(t){
  var m=$('#backupMsg');m.textContent=t;
  clearTimeout(backupMsg.t);backupMsg.t=setTimeout(function(){if(m.textContent===t)m.textContent='';},6000);
}
$('#exportBtn').addEventListener('click',async function(){
  var all=await kvAll(),data={},days={};
  Object.keys(all).forEach(function(k){if(validKey(k)){data[k]=all[k];days[k.slice(2,12)]=1;}});
  var file={app:'timeboxing',versjon:1,eksportert:new Date().toISOString(),data:data};
  var name='timeboxing-'+todayKey()+'.json';
  var blob=new Blob([JSON.stringify(file)],{type:'application/json'});
  var n=Object.keys(days).length;
  try{
    var fileObj=new File([blob],name,{type:'application/json'});
    if(navigator.canShare&&navigator.canShare({files:[fileObj]})){
      await navigator.share({files:[fileObj],title:name});
      backupMsg('Eksportert '+n+(n===1?' dag.':' dager.'));
      return;
    }
  }catch(e){
    if(e&&e.name==='AbortError'){backupMsg('Eksport avbrutt.');return;}
  }
  var a=document.createElement('a');
  a.href=URL.createObjectURL(blob);a.download=name;
  document.body.appendChild(a);a.click();a.remove();
  setTimeout(function(){URL.revokeObjectURL(a.href);},10000);
  backupMsg('Eksportert '+n+(n===1?' dag.':' dager.'));
});
$('#importBtn').addEventListener('click',function(){$('#importFile').click();});
$('#importFile').addEventListener('change',async function(){
  var inp=this,file=inp.files&&inp.files[0];
  inp.value='';
  if(!file)return;
  var parsed=null;
  try{parsed=JSON.parse(await file.text());}catch(e){}
  if(!parsed||parsed.app!=='timeboxing'||!parsed.data||typeof parsed.data!=='object'){
    backupMsg('Fila ble ikke gjenkjent som en sikkerhetskopi fra Timeboxing.');return;
  }
  var added=0,kept=0;
  var keys=Object.keys(parsed.data).filter(validKey);
  for(var i=0;i<keys.length;i++){
    var k=keys[i],inc=parsed.data[k];
    if(!inc||typeof inc!=='object')continue;
    var have=await kvGet(k);
    if(!have||stamp(inc)>stamp(have)){await kvSet(k,inc);added++;}else{kept++;}
  }
  metaC={};
  await setDate(cur||todayKey());
  backupMsg('Importert. '+added+' oppdatert, '+kept+' var allerede nyest her.');
});

/* ask the browser to keep the data, and work offline */
try{if(navigator.storage&&navigator.storage.persist)navigator.storage.persist();}catch(e){}
if('serviceWorker' in navigator&&location.protocol!=='file:'){
  window.addEventListener('load',function(){navigator.serviceWorker.register('sw.js').catch(function(){});});
}

/* start */
openIdb().then(function(i){
  idb=i;
  return setDate(todayKey());
});
})();
