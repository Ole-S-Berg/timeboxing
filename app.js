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
var tool={k:'pen',c:0,cat:0,s:1}; /* k: pen, mark, erase, text. c: ink colour. cat: category the pen gives a half hour slot. s: size */
var PEN_W=[1.4,2.2,3.4],MARK_W=[10,16,24];
var prefs={penC:0,markC:6,s:1,tt:false,em:'obj'}; /* em: eraser takes whole strokes (obj) or only what it touches (del) */
var ERASE_R=[6,12,22]; /* tt: handwriting becomes text (iPadOS Scribble) */
try{var pv=JSON.parse(localStorage.getItem('tb:tool'));if(pv&&typeof pv==='object'){prefs.penC=clampInt(pv.penC,0,7);prefs.markC=clampInt(pv.markC,0,7);prefs.s=clampInt(pv.s,0,2);prefs.tt=pv.tt===true;prefs.em=pv.em==='del'?'del':'obj';}}catch(e){}
var undoStack=[];
var COL=['#e6ebf2','#6f9fdc','#9aa7ba','#c792ac','#7fb89c','#e49b7f','#dcc47a','#ef4b4b'];

function $(s){return document.querySelector(s);}
function el(tag,cls,text){var e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e;}
function clampInt(v,a,b){v=Math.round(Number(v)||0);return Math.max(a,Math.min(b,v));}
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
  ['--text','--c1','--c2','--c3','--c4','--warn','--yellow','--red'].forEach(function(n,i){var v=cs.getPropertyValue(n).trim();if(v)COL[i]=v;});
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
var reopening=null;
function reopenIdb(){
  if(!reopening)reopening=openIdb().then(function(i){reopening=null;if(i)idb=i;return i;});
  return reopening;
}
function kvGet(key){
  return new Promise(function(res){
    if(!idb){var v=null;try{v=JSON.parse(localStorage.getItem('tbk:'+key));}catch(e){}res(v);return;}
    function go(db,retry){
      try{
        var q=db.transaction('kv','readonly').objectStore('kv').get(key);
        q.onsuccess=function(){res(q.result===undefined?null:q.result);};
        q.onerror=function(){res(null);};
      }catch(e){
        if(retry)reopenIdb().then(function(i){if(i)go(i,false);else res(null);});else res(null);
      }
    }
    go(idb,true);
  });
}
function kvSet(key,val){
  return new Promise(function(res){
    if(!idb){try{localStorage.setItem('tbk:'+key,JSON.stringify(val));}catch(e){}res();return;}
    function again(retry){
      if(retry)reopenIdb().then(function(i){if(i)go(i,false);else res();});else res();
    }
    function go(db,retry){
      try{
        var tx=db.transaction('kv','readwrite');
        tx.objectStore('kv').put(val,key);
        tx.oncomplete=function(){res();};
        tx.onerror=function(){res();};
        tx.onabort=function(){again(retry);};
      }catch(e){again(retry);}
    }
    go(idb,true);
  });
}

function kvDel(key){
  return new Promise(function(res){
    try{localStorage.removeItem('tbk:'+key);}catch(e){}
    if(!idb){res();return;}
    try{
      var tx=idb.transaction('kv','readwrite');
      tx.objectStore('kv').delete(key);
      tx.oncomplete=function(){res();};
      tx.onerror=function(){res();};
      tx.onabort=function(){res();};
    }catch(e){res();}
  });
}

/* day data */
function emptyMeta(){
  return {u:0,pri:[{t:'',d:false,m:0,x:false},{t:'',d:false,m:0,x:false},{t:'',d:false,m:0,x:false}],dump:'',j:'',s:{},ik:{},x:{b:0,j:0},r:{}};
}
function slotKey(k){return 's'+k.replace(':','');}
var SLOTS=[],SLOTSET={};
for(var hh=5;hh<=21;hh++){[0,30].forEach(function(m){var k=pad(hh)+':'+pad(m);SLOTS.push(k);SLOTSET[k]=1;});}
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
  if(x.r&&typeof x.r==='object'){Object.keys(x.r).forEach(function(id){if(/^[a-z0-9]{1,16}$/.test(id))e.r[id]=1;});}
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
    var o={c:s.c,w:Math.round(s.w*100)/100,p:p};
    if(s.m)o.m=1;
    return o;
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
    var o={c:clampInt(s.c,0,COL.length-1),w:Math.max(.3,Math.min(60,w)),a:a};
    if(s.m)o.m=1;
    out.push(o);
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
function paintStrokes(ctx,list,alpha){
  var base=alpha==null?1:alpha;
  [true,false].forEach(function(marker){
    list.forEach(function(s){
      if(!!s.m!==marker)return;
      ctx.globalAlpha=marker?base*.35:base;
      ctx.strokeStyle=COL[s.c];ctx.fillStyle=COL[s.c];ctx.lineWidth=s.w;
      ctx.lineCap='round';ctx.lineJoin='round';
      strokePath(ctx,s.a);
    });
  });
  ctx.globalAlpha=1;
}
function redraw(f,extra){
  var ctx=f.ctx;if(!ctx||!f.scale)return;
  ctx.setTransform(1,0,0,1,0,0);
  ctx.clearRect(0,0,f.cv.width,f.cv.height);
  ctx.setTransform(f.dpr*f.scale,0,0,f.dpr*f.scale,0,0);
  if(sel&&f.strokes.some(isSel)){
    var picked=f.strokes.filter(isSel),rest=f.strokes.filter(function(s){return !isSel(s);});
    paintStrokes(ctx,extra?rest.concat([extra]):rest);
    /* while the selection is dragged it is drawn on the layer over the page instead */
    if(!sel.moving){
      ctx.globalAlpha=.35;ctx.strokeStyle=ACCENT;ctx.fillStyle=ACCENT;ctx.lineCap='round';ctx.lineJoin='round';
      picked.forEach(function(s){ctx.lineWidth=s.w+7/f.scale;strokePath(ctx,s.a);});
      ctx.globalAlpha=1;
      paintStrokes(ctx,picked);
    }
  }else{
    paintStrokes(ctx,extra?f.strokes.concat([extra]):f.strokes);
  }
}
function liveRedraw(f){
  if(f.raf2)return;
  f.raf2=requestAnimationFrame(function(){f.raf2=0;redraw(f);});
}

/* --- selection (lasso) ---
   Works across fields: the loop can go over several boxes, and the selection can be dragged into another box.
   The loop, the frame and the ink being dragged are drawn on a see-through layer over the page. Coordinates here are screen points. */
var sel=null,lastF=null,lasso=null,ACCENT='#8fb4e8';
try{var av=getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();if(av)ACCENT=av;}catch(e){}
var lay=document.createElement('canvas');lay.className='selLayer';lay.setAttribute('aria-hidden','true');document.body.appendChild(lay);
var layCtx=null;try{layCtx=lay.getContext('2d');}catch(e){}
function isSel(s){return !!(sel&&sel.set.has(s));}
function makeSel(items){sel=items.length?{items:items,set:new Set(items.map(function(it){return it.s;})),dx:0,dy:0,k:1,ox:0,oy:0,moving:false}:null;}
/* where a screen point of the selection ends up: scaled by k around (ox,oy), then moved by (dx,dy) */
function selX(x){return sel.ox+(x-sel.ox)*sel.k+sel.dx;}
function selY(y){return sel.oy+(y-sel.oy)*sel.k+sel.dy;}
function selReset(){sel.dx=sel.dy=0;sel.k=1;sel.ox=sel.oy=0;}
var HANDLE_R=8;
function handlePos(){var b=selBoxC();return {x:selX(b.x1),y:selY(b.y1)};}
function selFields(){var out=[];if(sel)sel.items.forEach(function(it){if(out.indexOf(it.f)<0)out.push(it.f);});return out;}
function fRect(f){return f.box.getBoundingClientRect();}
function allFields(){return Object.keys(F).map(function(id){return F[id];}).filter(function(f){return fRect(f).width>=2;});}
function selBoxC(){
  var x0=1e9,y0=1e9,x1=-1e9,y1=-1e9;
  sel.items.forEach(function(it){
    var r=fRect(it.f),k=r.width/UW,a=it.s.a,h=it.s.w*k/2;
    for(var i=0;i<a.length;i+=2){var x=r.left+a[i]*k,y=r.top+a[i+1]*k;x0=Math.min(x0,x-h);y0=Math.min(y0,y-h);x1=Math.max(x1,x+h);y1=Math.max(y1,y+h);}
  });
  return {x0:x0-6,y0:y0-6,x1:x1+6,y1:y1+6};
}
function paintLayer(){
  if(!layCtx)return;
  /* map screen points onto the layer by its own position and size, so the loop is drawn exactly under the pen
     even when Safari's toolbars or zoom make the layer a different size than the visible window */
  var lr=lay.getBoundingClientRect(),d=Math.min(window.devicePixelRatio||1,3);
  var W=Math.max(1,Math.round(lr.width*d)),H=Math.max(1,Math.round(lr.height*d));
  if(lay.width!==W||lay.height!==H){lay.width=W;lay.height=H;}
  var c=layCtx;
  c.setTransform(1,0,0,1,0,0);c.clearRect(0,0,W,H);
  if(!sel&&!lasso)return;
  c.setTransform(W/lr.width,0,0,H/lr.height,-lr.left*W/lr.width,-lr.top*H/lr.height);
  if(sel){
    if(sel.moving){
      sel.items.forEach(function(it){
        var r=fRect(it.f),k=r.width/UW;
        c.save();
        c.translate(sel.ox+sel.dx,sel.oy+sel.dy);c.scale(sel.k,sel.k);c.translate(-sel.ox,-sel.oy);
        c.translate(r.left,r.top);c.scale(k,k);
        c.globalAlpha=.35;c.strokeStyle=ACCENT;c.fillStyle=ACCENT;c.lineCap='round';c.lineJoin='round';c.lineWidth=it.s.w+7/(k*sel.k);strokePath(c,it.s.a);
        c.globalAlpha=1;paintStrokes(c,[it.s]);
        c.restore();
      });
    }
    var b=selBoxC(),x0=selX(b.x0),y0=selY(b.y0),x1=selX(b.x1),y1=selY(b.y1);
    c.save();c.setLineDash([6,5]);c.lineWidth=1;c.strokeStyle=ACCENT;
    c.strokeRect(x0,y0,x1-x0,y1-y0);c.restore();
    /* corner handle: drag it with the pen to make the selection bigger or smaller */
    c.save();c.fillStyle=ACCENT;c.strokeStyle=v0bg();c.lineWidth=2;
    c.beginPath();c.arc(x1,y1,HANDLE_R,0,Math.PI*2);c.fill();c.stroke();c.restore();
  }
  if(lasso&&lasso.length>=4){
    c.save();c.setLineDash([5,5]);c.lineWidth=1.5;c.strokeStyle=ACCENT;
    c.beginPath();c.moveTo(lasso[0],lasso[1]);for(var i=2;i<lasso.length;i+=2)c.lineTo(lasso[i],lasso[i+1]);c.closePath();c.stroke();c.restore();
  }
}
function v0bg(){return getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()||'#0f1722';}
var layRaf=0;
function liveLayer(){if(layRaf)return;layRaf=requestAnimationFrame(function(){layRaf=0;paintLayer();});}
window.addEventListener('scroll',function(){if(sel||lasso)liveLayer();},{passive:true});
window.addEventListener('resize',function(){if(sel||lasso)liveLayer();});
if(window.visualViewport)window.visualViewport.addEventListener('resize',function(){if(sel||lasso)liveLayer();});
function inPoly(L,x,y){
  var inside=false;
  for(var i=0,j=L.length-2;i<L.length;j=i,i+=2){
    var xi=L[i],yi=L[i+1],xj=L[j],yj=L[j+1];
    if(((yi>y)!==(yj>y))&&(x<(xj-xi)*(y-yi)/(yj-yi)+xi))inside=!inside;
  }
  return inside;
}
/* a stroke is picked when at least half of its points lie inside the loop, in whichever field it is */
function selectByLasso(L){
  var items=[];
  if(L&&L.length>=6){
    var lx0=1e9,ly0=1e9,lx1=-1e9,ly1=-1e9;
    for(var i=0;i<L.length;i+=2){lx0=Math.min(lx0,L[i]);lx1=Math.max(lx1,L[i]);ly0=Math.min(ly0,L[i+1]);ly1=Math.max(ly1,L[i+1]);}
    allFields().forEach(function(f){
      if(!f.strokes.length)return;
      var r=fRect(f);
      if(r.right<lx0||r.left>lx1||r.bottom<ly0||r.top>ly1)return;
      var k=r.width/UW;
      f.strokes.forEach(function(s){
        var n=0,t=0;
        for(var j=0;j<s.a.length;j+=2){t++;if(inPoly(L,r.left+s.a[j]*k,r.top+s.a[j+1]*k))n++;}
        if(t&&n/t>=.5)items.push({f:f,s:s});
      });
    });
  }
  makeSel(items);
  selFields().forEach(function(f){redraw(f);});
  paintLayer();paintSelUI();
}
function clearSel(){
  if(!sel){paintLayer();return;}
  var fs=selFields();sel=null;fs.forEach(function(f){redraw(f);});paintLayer();paintSelUI();
}
/* "Merk alt": all handwriting in the field you worked in last (Brain dump if none yet) */
function selectAll(){
  var f=lastF||F.b;
  clearSel();
  if(!f.strokes.length){selMsg('Ingen håndskrift i feltet.');return;}
  makeSel(f.strokes.map(function(s){return {f:f,s:s};}));
  redraw(f);paintLayer();paintSelUI();
}
function snapUndo(f){undoStack.push({t:'snap',f:f.id,strokes:f.strokes.slice()});}
function snapMulti(fs){undoStack.push({t:'multi',snaps:fs.map(function(f){return {f:f.id,strokes:f.strokes.slice()};})});}
function commitMany(fs){fs.forEach(function(f){redraw(f);commitInk(f);});derived();paintLayer();paintSelUI();}
/* drop the dragged selection: every stroke lands in the field under its middle. If any would land outside all fields, nothing moves */
function applySel(){
  var fields=allFields(),plan=[],miss=false;
  sel.items.forEach(function(it){
    var r=fRect(it.f),k=r.width/UW*sel.k,a=it.s.a,pts=[],cx=0,cy=0;
    for(var i=0;i<a.length;i+=2){var x=selX(r.left+a[i]*r.width/UW),y=selY(r.top+a[i+1]*r.width/UW);pts.push(x,y);cx+=x;cy+=y;}
    cx/=a.length/2;cy/=a.length/2;
    var tgt=null;
    for(var j=0;j<fields.length;j++){var R=fRect(fields[j]);if(cx>=R.left&&cx<=R.right&&cy>=R.top&&cy<=R.bottom){tgt=fields[j];break;}}
    if(!tgt){miss=true;return;}
    plan.push({it:it,tgt:tgt,pts:pts,k:k});
  });
  if(miss){
    selReset();sel.moving=false;
    selFields().forEach(function(f){redraw(f);});paintLayer();
    selMsg('Slipp innenfor et felt.');return;
  }
  var touched=selFields();
  plan.forEach(function(p){if(touched.indexOf(p.tgt)<0)touched.push(p.tgt);});
  /* the category colour of a half hour follows the ink: remember the colours so Angre can put them back */
  var md=metaC[cur],before={};
  touched.forEach(function(g){if(g.slot){var sv=md.s[g.slot];before[g.slot]=sv?(sv.c||0):0;}});
  snapMulti(touched);undoStack[undoStack.length-1].cats=before;
  var items=[],made=[];
  plan.forEach(function(p){
    var src=p.it.f,i=src.strokes.indexOf(p.it.s);if(i>=0)src.strokes.splice(i,1);
    var R=fRect(p.tgt),K=R.width/UW,a=[];
    for(var j=0;j<p.pts.length;j+=2)a.push((p.pts[j]-R.left)/K,(p.pts[j+1]-R.top)/K);
    var o={c:p.it.s.c,w:p.it.s.w*p.k/K,a:a};if(p.it.s.m)o.m=1;
    made.push({f:p.tgt,s:o});
  });
  var byF=new Map();
  made.forEach(function(m){if(!byF.has(m.f))byF.set(m.f,[]);byF.get(m.f).push(m.s);});
  byF.forEach(function(list,g){
    var y0=1e9,y1=-1e9;
    list.forEach(function(o){for(var j=1;j<o.a.length;j+=2){y0=Math.min(y0,o.a[j]-o.w/2);y1=Math.max(y1,o.a[j]+o.w/2);}});
    var sh=0;
    if(y1-y0>g.H)sh=-y0;else if(y0<0)sh=-y0;else if(y1>g.H)sh=g.H-y1;
    if(sh)list.forEach(function(o){for(var j=1;j<o.a.length;j+=2)o.a[j]+=sh;});
  });
  made.forEach(function(m){m.f.strokes.push(m.s);items.push(m);});
  /* a half hour left without ink or text loses its colour; a half hour that gets ink from a coloured one takes that colour */
  var catMoves=[];
  plan.forEach(function(p){
    var a=p.it.f.slot,b=p.tgt.slot;
    if(a&&b&&a!==b){var c=before[a]||0;if(c)catMoves.push([b,c]);}
  });
  touched.forEach(function(g){
    if(!g.slot||g.strokes.length)return;
    var sv=md.s[g.slot];if(sv&&sv.c&&!sv.t.trim())setSlot(g.slot,{c:0});
  });
  catMoves.forEach(function(x){setSlot(x[0],{c:x[1]});});
  makeSel(items);
  commitMany(touched);
}
/* two fingers while something is selected with the lasso: pinch to resize it (and move it with the fingers) instead of zooming the page */
var pz=null;
function pinchOn(){return tool.k==='lasso'&&!!sel&&!drawing;}
function tdist(a,b){return Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY);}
document.addEventListener('touchstart',function(e){
  if(!pinchOn()||e.touches.length!==2)return;
  var t0=e.touches[0],t1=e.touches[1];
  if(t0.touchType==='stylus'||t1.touchType==='stylus')return;
  var b=selBoxC(),mx=(t0.clientX+t1.clientX)/2,my=(t0.clientY+t1.clientY)/2,M=60;
  if(mx<b.x0-M||mx>b.x1+M||my<b.y0-M||my>b.y1+M)return;
  if(e.cancelable)e.preventDefault();
  selReset();sel.ox=(b.x0+b.x1)/2;sel.oy=(b.y0+b.y1)/2;sel.moving=true;
  pz={d0:Math.max(10,tdist(t0,t1)),cx:(t0.clientX+t1.clientX)/2,cy:(t0.clientY+t1.clientY)/2};
  Object.keys(F).forEach(function(id){F[id].cv.style.pointerEvents='';if(document.activeElement!==F[id].txt)lockText(F[id].txt,!prefs.tt);});
  selFields().forEach(function(g){redraw(g);});paintLayer();
},{capture:true,passive:false});
document.addEventListener('touchmove',function(e){
  if(!pz)return;
  if(e.cancelable)e.preventDefault();
  if(e.touches.length<2||!sel)return;
  var t0=e.touches[0],t1=e.touches[1];
  sel.k=Math.max(.2,Math.min(5,tdist(t0,t1)/pz.d0));
  sel.dx=(t0.clientX+t1.clientX)/2-pz.cx;sel.dy=(t0.clientY+t1.clientY)/2-pz.cy;
  liveLayer();
},{capture:true,passive:false});
function pinchEnd(e){
  if(!pz||e.touches.length>=2)return;
  pz=null;
  if(sel&&(Math.abs(sel.k-1)>.01||Math.abs(sel.dx)+Math.abs(sel.dy)>1))applySel();
  else if(sel){selReset();sel.moving=false;selFields().forEach(function(g){redraw(g);});paintLayer();}
}
document.addEventListener('touchend',pinchEnd,true);
document.addEventListener('touchcancel',pinchEnd,true);
var swallowClick=0;
document.addEventListener('pointerdown',function(e){
  if(tool.k!=='lasso'||!sel||e.pointerType==='touch')return;
  var t=e.target;
  if(t&&t.classList&&t.classList.contains('ink'))return;
  if(t&&t.closest&&t.closest('#tools,dialog,header'))return;
  var b=selBoxC();
  if(e.clientX<b.x0-24||e.clientX>b.x1+24||e.clientY<b.y0-24||e.clientY>b.y1+24)return;
  e.preventDefault();e.stopPropagation();swallowClick=Date.now();
  sel.items[0].f.cv.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true,pointerId:e.pointerId,pointerType:e.pointerType,clientX:e.clientX,clientY:e.clientY,pressure:e.pressure,isPrimary:e.isPrimary,button:e.button}));
},true);
document.addEventListener('click',function(e){if(swallowClick&&Date.now()-swallowClick<1500){swallowClick=0;e.preventDefault();e.stopPropagation();}},true);
/* Safari zooms the page on its own gesture events; hold that back while resizing a selection */
['gesturestart','gesturechange'].forEach(function(n){document.addEventListener(n,function(e){if(pz)e.preventDefault();},{passive:false});});

function recolourSel(c){
  var fs=selFields();snapMulti(fs);
  var items=[];
  sel.items.forEach(function(it){
    var o={c:c,w:it.s.w,a:it.s.a.slice()};if(it.s.m)o.m=1;
    var i=it.f.strokes.indexOf(it.s);if(i>=0)it.f.strokes[i]=o;
    items.push({f:it.f,s:o});
  });
  makeSel(items);
  commitMany(fs);
}
function deleteSel(){
  if(!sel)return;
  var fs=selFields();snapMulti(fs);
  var gone=sel.set;
  fs.forEach(function(f){f.strokes=f.strokes.filter(function(s){return !gone.has(s);});});
  sel=null;
  commitMany(fs);
}
function selMsg(t){var m=$('#selMsg');if(!m)return;m.textContent=t;clearTimeout(selMsg.t);selMsg.t=setTimeout(function(){selMsg.t=0;m.textContent='';paintSelUI();},2500);}
function paintSelUI(){
  var d=$('#selDel');if(d)d.disabled=!sel;
  var n=$('#selMsg');if(n&&sel)n.textContent=sel.items.length+(sel.items.length===1?' strek':' streker');
  else if(n&&!selMsg.t)n.textContent='';
}
/* the highlighter is see-through, so it is repainted whole once per frame instead of segment by segment */
function liveMark(f,st){
  if(f.raf)return;
  f.raf=requestAnimationFrame(function(){f.raf=0;if(f.live===st)redraw(f,st);});
}
function liveSeg(f,a){
  var ctx=f.ctx,n=a.length/2;if(!ctx||n<2)return;
  ctx.setTransform(f.dpr*f.scale,0,0,f.dpr*f.scale,0,0);
  ctx.strokeStyle=COL[tool.c];ctx.lineWidth=f.pw;ctx.globalAlpha=1;ctx.lineCap='round';ctx.lineJoin='round';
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
/* Canvas resolution. Normally the screen's own pixel density. When pinch zoomed in,
   the fields in view get more pixels so handwriting stays sharp; fields out of view drop back to save memory. */
var MAX_PX=6e6;
function zoomNow(){var vv=window.visualViewport;return vv&&vv.scale>1?vv.scale:1;}
function inView(r){
  var vv=window.visualViewport;if(!vv)return true;
  return r.right>vv.offsetLeft&&r.left<vv.offsetLeft+vv.width&&r.bottom>vv.offsetTop&&r.top<vv.offsetTop+vv.height;
}
function sizeCanvas(f){
  var r=f.box.getBoundingClientRect();
  if(r.width<2||r.height<2)return;
  var base=Math.min(window.devicePixelRatio||1,3),want=base,z=zoomNow();
  if(z>1.05&&inView(r)){
    want=Math.min(base*z,8);
    var area=r.width*r.height*want*want;
    if(area>MAX_PX)want=Math.max(base,Math.sqrt(MAX_PX/(r.width*r.height)));
  }
  var w=Math.round(r.width*want),h=Math.round(r.height*want);
  f.scale=r.width/UW;
  if(f.cv.width===w&&f.cv.height===h&&f.dpr===want)return;
  f.dpr=want;f.cv.width=w;f.cv.height=h;
  redraw(f);
}
var ro=null;
try{
  ro=new ResizeObserver(function(entries){
    entries.forEach(function(en){var f=en.target._f;if(f)sizeCanvas(f);});
  });
}catch(e){ro=null;}
(function(){
  var vv=window.visualViewport,t=0;
  if(!vv)return;
  function again(){
    clearTimeout(t);
    t=setTimeout(function(){
      if(drawing){again();return;}
      Object.keys(F).forEach(function(id){sizeCanvas(F[id]);});
    },220);
  }
  vv.addEventListener('resize',again);
  vv.addEventListener('scroll',again);
})();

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
function lockText(t,lock){
  t.disabled=lock;t.readOnly=lock;
  try{t.inert=lock;}catch(e){}
  if(lock)t.setAttribute('tabindex','-1');else t.removeAttribute('tabindex');
}
function makeField(id,H,textEl){
  var box=el('div','fld');
  var cv=el('canvas','ink');
  box.appendChild(textEl);box.appendChild(cv);
  var f={id:id,box:box,txt:textEl,cv:cv,ctx:null,H:H,strokes:[],u:0,scale:0,dpr:1,pw:2};
  try{f.ctx=cv.getContext('2d');}catch(e){}
  box._f=f;F[id]=f;
  lockText(textEl,true);
  textEl.addEventListener('blur',function(){if(prefs.tt)return;lockText(textEl,true);if(f.stepBack)f.stepBack();});
  setH(f,H);
  attachInk(f);
  if(ro)ro.observe(box);
  return f;
}
function setH(f,H){f.H=H;f.box.style.aspectRatio=UW+' / '+H;}
function attachInk(f){
  var cv=f.cv,st=null,erased=null,lz=null,mv=null,lastType='',moved=false;
  function pos(e){
    var r=cv.getBoundingClientRect();
    var s=r.width/UW||1;
    return {x:(e.clientX-r.left)/s,y:(e.clientY-r.top)/s};
  }
  function focusText(){
    try{
      lockText(f.txt,false);
      f.txt.focus({preventScroll:true});
      var n=f.txt.value.length;f.txt.setSelectionRange(n,n);
    }catch(e){}
  }
  /* Finger: iPadOS only opens the keyboard when the tap lands on the text field itself.
     So when a finger touches down, the ink layer of this field steps aside (pointer-events none)
     and the field is unlocked. The tap then reaches the field the normal way: keyboard, caret where you tapped.
     If the finger moves, it is a scroll, and the field is locked again. */
  var tap=null,tapTimer=0;
  function first(e){return (e.touches&&e.touches[0])||(e.changedTouches&&e.changedTouches[0]);}
  function stepAside(){lockText(f.txt,false);cv.style.pointerEvents='none';}
  function stepBack(){
    if(prefs.tt)return;
    if(document.activeElement===f.txt)return;
    cv.style.pointerEvents='';lockText(f.txt,true);
  }
  f.stepBack=function(){cv.style.pointerEvents='';};
  cv.addEventListener('touchstart',function(e){
    var t=first(e);if(!t)return;
    if(t.touchType==='stylus'){if(e.cancelable)e.preventDefault();tap=null;return;}
    if(prefs.tt||e.touches.length!==1){tap=null;return;}
    tap={x:t.clientX,y:t.clientY};
    clearTimeout(tapTimer);
    stepAside();
  },{passive:false});
  cv.addEventListener('touchmove',function(e){
    var t=first(e);if(!t)return;
    if(t.touchType==='stylus'){if(e.cancelable)e.preventDefault();return;}
    if(tap&&(Math.abs(t.clientX-tap.x)>10||Math.abs(t.clientY-tap.y)>10)){tap=null;stepBack();}
  },{passive:false});
  function endTouch(e){
    var t=first(e);if(!t||t.touchType==='stylus')return;
    tap=null;
    /* if the tap did not end up in the field (a scroll, a long press), put the ink layer back */
    clearTimeout(tapTimer);
    tapTimer=setTimeout(stepBack,700);
  }
  cv.addEventListener('touchend',endTouch);
  cv.addEventListener('touchcancel',endTouch);
  /* the pen on an open field: close it and let the pen draw from the next stroke */
  f.txt.addEventListener('pointerdown',function(e){
    if(e.pointerType!=='pen'||prefs.tt)return;
    if(e.cancelable)e.preventDefault();
    try{f.txt.blur();}catch(x){}
    cv.style.pointerEvents='';lockText(f.txt,true);
  });
  cv.addEventListener('pointerdown',function(e){
    lastType=e.pointerType;moved=false;
    if(e.pointerType==='touch')return;
    if(mv&&mv.as)cancelAnimationFrame(mv.as);
    st=null;erased=null;mv=null;lz=null;
    if(e.pointerType==='mouse'&&e.button!==0)return;
    e.preventDefault();
    /* the pen takes over: close any field a finger opened, so nothing is typed or converted while drawing */
    var ae=document.activeElement;
    if(ae&&ae.classList&&ae.classList.contains('ftxt')){try{ae.blur();}catch(x){}if(!prefs.tt)lockText(ae,true);}
    try{cv.setPointerCapture(e.pointerId);}catch(x){}
    var p=pos(e);
    drawing=true;lastF=f;
    if(tool.k==='lasso'){
      /* inside the frame of the current selection: drag it. Anywhere else: draw a new loop. */
      var cx=e.clientX,cy=e.clientY;
      if(sel){
        var b=selBoxC(),hp=handlePos();
        if(Math.hypot(cx-hp.x,cy-hp.y)<=HANDLE_R+12){
          /* resize from the corner, the opposite corner stays put */
          selReset();sel.ox=b.x0;sel.oy=b.y0;
          mv={rz:true,d0:Math.max(20,Math.hypot(cx-b.x0,cy-b.y0))};sel.moving=true;
          selFields().forEach(function(g){redraw(g);});paintLayer();
          return;
        }
        if(cx>=b.x0-10&&cx<=b.x1+10&&cy>=b.y0-10&&cy<=b.y1+10){
          selReset();mv={x:cx,y:cy,sx:window.scrollX,sy:window.scrollY,lx:cx,ly:cy,as:0};sel.moving=true;
          selFields().forEach(function(g){redraw(g);});paintLayer();
          return;
        }
      }
      clearSel();
      lz=true;lasso=[cx,cy];paintLayer();
      return;
    }
    if(tool.k==='erase'){
      erased={before:f.strokes.slice(),changed:false,last:null};eraseAt(f,p,erased);
    }else{
      var mk=tool.k==='mark';
      f.pw=(mk?MARK_W:PEN_W)[tool.s]/(f.scale||1);
      st={c:tool.c,w:f.pw,a:[p.x,p.y]};
      if(mk){st.m=1;f.live=st;liveMark(f,st);}
      else liveSeg(f,[p.x,p.y,p.x+.01,p.y]);
    }
  });
  cv.addEventListener('pointermove',function(e){
    if(drawing&&mv){
      if(sel)dragTo(e);
      return;
    }
    if(drawing&&lz){
      var evl=(e.getCoalescedEvents&&e.getCoalescedEvents())||[];if(!evl.length)evl=[e];
      evl.forEach(function(ev){var n=lasso.length,ddx=ev.clientX-lasso[n-2],ddy=ev.clientY-lasso[n-1];if(ddx*ddx+ddy*ddy>4)lasso.push(ev.clientX,ev.clientY);});
      liveLayer();return;
    }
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
      if(st.m)liveMark(f,st);else liveSeg(f,a);
    }
  });
  /* the selection follows the pen, also when the page scrolls under it */
  function dragTo(e){
    if(mv.rz){sel.k=Math.max(.2,Math.min(5,Math.hypot(e.clientX-sel.ox,e.clientY-sel.oy)/mv.d0));paintLayer();return;}
    mv.lx=e.clientX;mv.ly=e.clientY;
    follow();
    if(!mv.as)autoScroll();
  }
  function follow(){
    sel.dx=mv.lx-mv.x+(window.scrollX-mv.sx);
    sel.dy=mv.ly-mv.y+(window.scrollY-mv.sy);
    paintLayer();
  }
  /* hold the pen near the top or bottom edge while dragging, and the page scrolls, so ink can be moved to a field further away */
  function autoScroll(){
    mv&&(mv.as=0);
    if(!mv||mv.rz||!drawing||!sel)return;
    var vv=window.visualViewport,top=Math.max($('#tools').getBoundingClientRect().bottom,vv?vv.offsetTop:0),bot=vv?vv.offsetTop+vv.height:window.innerHeight;
    var y=mv.ly,v=0,E=70;
    if(y<top+E)v=-Math.ceil((top+E-y)/3);else if(y>bot-E)v=Math.ceil((y-(bot-E))/3);
    if(!v)return;
    var before=window.scrollY;window.scrollBy(0,v);
    if(window.scrollY===before)return;
    follow();
    mv.as=requestAnimationFrame(autoScroll);
  }
  function finish(e){
    if(e.pointerType==='touch')return;
    if(!drawing)return;
    drawing=false;
    if(mv){
      /* use where the pen actually lifted, not the last frame drawn, so it lands exactly where you see it */
      if(mv.as){cancelAnimationFrame(mv.as);mv.as=0;}
      if(sel&&e.type==='pointerup'){if(mv.rz)dragTo(e);else{mv.lx=e.clientX;mv.ly=e.clientY;follow();}}
      mv=null;
      if(sel&&(Math.abs(sel.dx)+Math.abs(sel.dy)>1||Math.abs(sel.k-1)>.01))applySel();
      else if(sel){selReset();sel.moving=false;selFields().forEach(function(g){redraw(g);});paintLayer();}
      return;
    }
    if(lz){
      var L=lasso;lz=null;lasso=null;
      selectByLasso(L);
      return;
    }
    if(erased){
      if(erased.changed){
        undoStack.push({t:'snap',f:f.id,strokes:erased.before});
        commitInk(f);redraw(f);derived();
      }
      erased=null;return;
    }
    if(st){
      var s=st;st=null;f.live=null;
      if(f.raf){cancelAnimationFrame(f.raf);f.raf=0;}
      var prevCat=null;
      if(f.slot&&tool.k==='pen'&&tool.cat>0){prevCat=getCat(f.slot);setCat(f.slot,tool.cat);}
      f.strokes.push(s);
      undoStack.push({t:'add',f:f.id,s:s,slot:f.slot||null,pc:prevCat});
      redraw(f);commitInk(f);derived();
    }
  }
  cv.addEventListener('pointerup',finish);
  cv.addEventListener('pointercancel',finish);
  /* a mouse can still type: double click opens the field */
  cv.addEventListener('dblclick',function(){if(lastType==='mouse')focusText();});
}
/* Eraser. Whole strokes: anything touched goes. Parts: only the bit under the eraser goes,
   the rest of the stroke is split into pieces that stay. Fast movements are filled in between samples. */
function eraseAt(f,p,er){
  var r=(prefs.em==='del'?ERASE_R[prefs.s]:12)/(f.scale||1);
  var pts=[p];
  if(er.last){
    var dx=p.x-er.last.x,dy=p.y-er.last.y,d=Math.sqrt(dx*dx+dy*dy),n=Math.floor(d/(r/2));
    pts=[];for(var k=1;k<=n;k++)pts.push({x:er.last.x+dx*k/(n+1),y:er.last.y+dy*k/(n+1)});
    pts.push(p);
  }
  er.last=p;
  var hit=false;
  pts.forEach(function(q){
    for(var i=f.strokes.length-1;i>=0;i--){
      var s=f.strokes[i];
      if(!hitStroke(s,q.x,q.y,r))continue;
      hit=true;
      if(prefs.em==='del'){
        var parts=splitStroke(s,q.x,q.y,r);
        f.strokes.splice.apply(f.strokes,[i,1].concat(parts));
      }else{
        f.strokes.splice(i,1);
      }
    }
  });
  if(hit){er.changed=true;redraw(f);}
}
function splitStroke(s,x,y,r){
  var rr=r+s.w/2,a=s.a,step=Math.max(r/3,.5),dense=[];
  /* add points on long segments so a cut can land between two samples */
  for(var i=0;i<a.length;i+=2){
    if(i>0){
      var px=a[i-2],py=a[i-1],dx=a[i]-px,dy=a[i+1]-py,d=Math.sqrt(dx*dx+dy*dy),n=Math.floor(d/step);
      for(var k=1;k<n;k++)dense.push(px+dx*k/n,py+dy*k/n);
    }
    dense.push(a[i],a[i+1]);
  }
  var out=[],run=[];
  for(var j=0;j<dense.length;j+=2){
    var ex=dense[j]-x,ey=dense[j+1]-y;
    if(ex*ex+ey*ey<=rr*rr){if(run.length)out.push(run);run=[];}
    else run.push(dense[j],dense[j+1]);
  }
  if(run.length)out.push(run);
  return out.map(function(pa){var o={c:s.c,w:s.w,a:pa};if(s.m)o.m=1;return o;});
}
function undo(){
  var a=undoStack.pop();if(!a)return;
  clearSel();
  if(a.t==='multi'){
    var fs=[];
    a.snaps.forEach(function(sn){var g=F[sn.f];if(!g)return;g.strokes=sn.strokes.slice();fs.push(g);});
    if(a.cats){
      var mc=metaC[cur];
      Object.keys(a.cats).forEach(function(k){
        var c=a.cats[k]||0,t=mc.s[k]?mc.s[k].t:'';
        if(t||c)mc.s[k]={t:t,c:c};else delete mc.s[k];
        paintSlot(k);
      });
      touchMeta(cur);
    }
    commitMany(fs);return;
  }
  var f=F[a.f];if(!f)return;
  if(a.t==='add'){
    var i=f.strokes.indexOf(a.s);if(i>=0)f.strokes.splice(i,1);
    if(a.slot&&a.pc!==null)setCat(a.slot,a.pc);
  }else if(a.t==='snap'){
    f.strokes=a.strokes.slice();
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
  if(f.sky!==undefined){
    f.u=Date.now();
    kvSet('g:sky:'+f.id,{u:f.u,st:encodeStrokes(f.strokes)});
    skyStamp(f.sky);paintSky(f.sky);skySave();
    return;
  }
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
    var row=el('div','hour');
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
  inp.setAttribute('aria-label',PH[i]);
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

var dumpTxt=el('textarea','ftxt');dumpTxt.setAttribute('aria-label','Brain dump');
var dumpF=makeField('b',H_DUMP,dumpTxt);dumpF.box.classList.add('box');$('#dumpMount').appendChild(dumpF.box);
var jTxt=el('textarea','ftxt');jTxt.setAttribute('aria-label','Dagbok for dagen');
var jF=makeField('j',H_JOURNAL,jTxt);jF.box.classList.add('box');$('#journalMount').appendChild(jF.box);
dumpTxt.addEventListener('input',function(){metaC[cur].dump=dumpTxt.value;touchMeta(cur);});
jTxt.addEventListener('input',function(){metaC[cur].j=jTxt.value;touchMeta(cur);});
/* I tankeskyen: three lines that are the same on every day, until they are marked as solved. Stored apart from the days (g:sky) */
var sky={u:0,it:[{t:'',s:0},{t:'',s:0},{t:'',s:0}]},skyRows=[];
function normSky(x){
  var e={u:0,it:[{t:'',s:0},{t:'',s:0},{t:'',s:0}]};
  if(!x||typeof x!=='object')return e;
  e.u=Number(x.u)||0;
  if(Array.isArray(x.it))for(var i=0;i<3;i++){var p=x.it[i];if(p&&typeof p==='object')e.it[i]={t:String(p.t||''),s:Number(p.s)||0};}
  return e;
}
function skyHas(i){return !!(sky.it[i].t.trim()||skyRows[i].f.strokes.length);}
function skyStamp(i){var h=skyHas(i);if(h&&!sky.it[i].s)sky.it[i].s=Date.now();if(!h)sky.it[i].s=0;}
function skySave(){sky.u=Date.now();kvSet('g:sky',sky);setSync('Lagret på denne enheten');}
function skyAge(s){
  var d0=new Date(s);d0.setHours(0,0,0,0);
  var d=Math.round((parseKey(todayKey())-d0)/86400000);
  return d<=0?'i dag':d===1?'1 dag':d+' dager';
}
function paintSky(i){
  var r=skyRows[i],it=sky.it[i],h=skyHas(i);
  if(r.inp.value!==it.t)r.inp.value=it.t;
  r.row.classList.toggle('has',h);
  r.done.hidden=!h;
  r.age.textContent=h&&it.s?skyAge(it.s):'';
}
function paintSkyAll(){for(var i=0;i<3;i++)paintSky(i);}
(function(){
  for(var i=0;i<3;i++)(function(i){
    var row=el('div','srow'),bar=el('span','sbar');
    var inp=el('input','ftxt');inp.type='text';inp.maxLength=140;inp.autocomplete='off';
    inp.setAttribute('aria-label','I tankeskyen, linje '+(i+1));
    var f=makeField('t'+i,H_PRI,inp);f.sky=i;
    var side=el('div','sside'),age=el('span','sage');
    var done=el('button','btn sdone','Løst');done.type='button';done.hidden=true;
    side.appendChild(age);side.appendChild(done);
    row.appendChild(bar);row.appendChild(f.box);row.appendChild(side);
    $('#skyList').appendChild(row);
    skyRows.push({row:row,bar:bar,inp:inp,f:f,age:age,done:done});
    inp.addEventListener('input',function(){sky.it[i].t=inp.value;skyStamp(i);paintSky(i);skySave();});
    done.addEventListener('click',function(){
      ask('Er dette løst?','Linjen i tankeskyen tømmes, både tekst og håndskrift, og forsvinner fra alle dager. Dette kan ikke angres.','Ja, fjern den',function(){
        clearSel();
        for(var k=undoStack.length-1;k>=0;k--){var u=undoStack[k];if(u.f===f.id||(u.snaps&&u.snaps.some(function(sn){return sn.f===f.id;})))undoStack.splice(k,1);}
        sky.it[i]={t:'',s:0};f.strokes=[];redraw(f);commitInk(f);
      });
    });
  })(i);
})();
async function loadSky(){
  sky=normSky(await kvGet('g:sky'));
  for(var i=0;i<3;i++){
    var f=skyRows[i].f,v=await kvGet('g:sky:'+f.id);
    f.strokes=v?decodeStrokes(v.st):[];f.u=v?(Number(v.u)||0):0;redraw(f);
  }
  paintSkyAll();
}

/* Routines: fixed blocks on chosen weekdays, e.g. "Trene, tirsdag og fredag kl 14:00".
   When a day from today onwards is opened, each routine for that weekday fills the empty half hours once.
   The day remembers it (meta r), so a block you remove does not come back. Stored apart from the days (g:rut). */
var rut={u:0,list:[]};
var WD=['mandag','tirsdag','onsdag','torsdag','fredag','lørdag','søndag'],WDS=['Man','Tir','Ons','Tor','Fre','Lør','Søn'];
function normRut(x){
  var e={u:0,list:[]};
  if(!x||typeof x!=='object')return e;
  e.u=Number(x.u)||0;
  if(Array.isArray(x.list))x.list.forEach(function(r){
    if(!r||typeof r!=='object'||!/^[a-z0-9]{1,16}$/.test(String(r.id)))return;
    var d=Array.isArray(r.d)?r.d.map(Number).filter(function(n){return n>=0&&n<=6;}):[];
    e.list.push({id:String(r.id),n:String(r.n||'').slice(0,60),d:d,t:SLOTSET[r.t]?r.t:'14:00',l:clampInt(r.l,1,8)||1,c:clampInt(r.c,0,4),top:!!r.top});
  });
  return e;
}
async function loadRut(){rut=normRut(await kvGet('g:rut'));paintRut();}
function saveRut(){rut.u=Date.now();kvSet('g:rut',rut);}
function lenText(l){return l===1?'30 min':fmtH(l*30);}
function daysText(d){
  var s=d.slice().sort();
  if(s.length===7)return 'hver dag';
  if(s.join()==='0,1,2,3,4')return 'hverdager';
  if(s.join()==='5,6')return 'helg';
  var w=s.map(function(i){return WD[i];});
  return w.length>1?w.slice(0,-1).join(', ')+' og '+w[w.length-1]:w[0]||'';
}
function applyRoutines(k){
  if(k<todayKey()||!rut.list.length)return false;
  var m=metaC[k],wd=(parseKey(k).getDay()+6)%7,changed=false;
  rut.list.forEach(function(r){
    if(m.r[r.id]||r.d.indexOf(wd)<0)return;
    m.r[r.id]=1;changed=true;
    var i0=SLOTS.indexOf(r.t);
    for(var j=0;j<r.l&&i0+j<SLOTS.length;j++){
      var key=SLOTS[i0+j],s=m.s[key];
      if((s&&(s.t.trim()||s.c))||F[slotKey(key)].strokes.length)continue;
      m.s[key]={t:r.n,c:r.c};
    }
    if(r.top&&r.n.trim()&&!m.pri.some(function(p){return p.t.trim()===r.n.trim();})){
      for(var p=0;p<3;p++){if(!m.pri[p].t.trim()&&!F['p'+p].strokes.length){m.pri[p]={t:r.n,d:false,m:0,x:false};break;}}
    }
  });
  return changed;
}
function paintRut(){
  var box=$('#rutList');box.textContent='';
  rut.list.forEach(function(r){
    var row=el('div','rutRow'),body=el('div','');
    var sw=el('span','sw');sw.style.background=r.c?'var(--c'+r.c+')':'var(--faint)';
    body.appendChild(sw);body.appendChild(el('span','rn',r.n||'Uten navn'));
    var det=daysText(r.d)+' kl '+r.t+', '+lenText(r.l)+(r.c?', '+CATS[r.c].n:'')+(r.top?', også i Topp 3':'');
    body.appendChild(el('div','rd',cap(det)));
    var b=el('button','btn small','Endre');b.type='button';
    b.addEventListener('click',function(){openRut(r);});
    row.appendChild(body);row.appendChild(b);box.appendChild(row);
  });
  if(!rut.list.length)box.appendChild(el('p','meta','Ingen rutiner ennå.'));
}
var rutDlg=$('#rutDlg'),rutEdit=null,rutDays=[];
(function(){
  var dd=$('#rutDays');
  WDS.forEach(function(n,i){
    var b=el('button','btn small',n);b.type='button';b.setAttribute('aria-pressed','false');b.setAttribute('aria-label',cap(WD[i]));
    b.addEventListener('click',function(){b.setAttribute('aria-pressed',b.getAttribute('aria-pressed')==='true'?'false':'true');});
    dd.appendChild(b);rutDays.push(b);
  });
  SLOTS.forEach(function(k){var o=el('option','',k);o.value=k;$('#rutTime').appendChild(o);});
  for(var l=1;l<=8;l++){var o=el('option','',lenText(l));o.value=String(l);$('#rutLen').appendChild(o);}
  ['Ingen','Jobb','Admin','Privat','Hvile'].forEach(function(n,i){var o=el('option','',n);o.value=String(i);$('#rutCat').appendChild(o);});
})();
function openRut(r){
  rutEdit=r||null;
  $('#rutTitle').textContent=r?'Endre rutine':'Ny rutine';
  $('#rutName').value=r?r.n:'';
  rutDays.forEach(function(b,i){b.setAttribute('aria-pressed',r&&r.d.indexOf(i)>=0?'true':'false');});
  $('#rutTime').value=r?r.t:'14:00';
  $('#rutLen').value=String(r?r.l:2);
  $('#rutCat').value=String(r?r.c:0);
  $('#rutTop').checked=!!(r&&r.top);
  $('#rutDel').hidden=!r;
  $('#rutErr').textContent=r?'Endringen gjelder dager du ikke har åpnet ennå.':'';
  if(rutDlg.showModal)rutDlg.showModal();else rutDlg.setAttribute('open','');
}
function closeRut(){if(rutDlg.close)rutDlg.close();else rutDlg.removeAttribute('open');}
$('#rutAdd').addEventListener('click',function(){openRut(null);});
$('#rutCancel').addEventListener('click',closeRut);
rutDlg.addEventListener('click',function(e){if(e.target===rutDlg)closeRut();});
$('#rutSave').addEventListener('click',function(){
  var n=$('#rutName').value.trim();
  var d=[];rutDays.forEach(function(b,i){if(b.getAttribute('aria-pressed')==='true')d.push(i);});
  if(!n){$('#rutErr').textContent='Gi rutinen et navn.';return;}
  if(!d.length){$('#rutErr').textContent='Velg minst én dag.';return;}
  var r={id:rutEdit?rutEdit.id:Date.now().toString(36),n:n,d:d,t:$('#rutTime').value,l:Number($('#rutLen').value),c:Number($('#rutCat').value),top:$('#rutTop').checked};
  if(rutEdit){var i=rut.list.indexOf(rutEdit);if(i>=0)rut.list[i]=r;}else rut.list.push(r);
  saveRut();paintRut();closeRut();
  if(!rutEdit&&applyRoutines(cur)){touchMeta(cur);paintAll();}
});
$('#rutDel').addEventListener('click',function(){
  var r=rutEdit;if(!r)return;
  closeRut();
  ask('Slette rutinen «'+r.n+'»?','Den legges ikke inn på nye dager lenger. Blokker den allerede har lagt inn, blir stående.','Slett rutinen',function(){
    rut.list=rut.list.filter(function(x){return x!==r;});saveRut();paintRut();
  });
});

/* more or less room. Never shrink a field so far that handwriting ends up outside it */
function inkBottom(list){
  var b=0;
  list.forEach(function(s){for(var i=1;i<s.a.length;i+=2){var y=s.a[i]+s.w;if(y>b)b=y;}});
  return b;
}
function paintRoom(){
  var m=metaC[cur];
  $('#bLess').disabled=m.x.b<=0;$('#bMore').disabled=m.x.b>=12;
  $('#jLess').disabled=m.x.j<=0;$('#jMore').disabled=m.x.j>=12;
}
function bMsg(t){
  var m=$('#bMsg');m.textContent=t;
  clearTimeout(bMsg.t);bMsg.t=setTimeout(function(){if(m.textContent===t)m.textContent='';},6000);
}
function room(f,key,base,step,d,say){
  var m=metaC[cur],n=m.x[key]+d;
  if(n<0||n>12)return;
  if(d<0&&inkBottom(f.strokes)>base+step*n-10){say('Det er skrift nederst i feltet. Visk den ut eller flytt den opp med lassoen først.');return;}
  m.x[key]=n;setH(f,base+step*n);touchMeta(cur);paintRoom();
}
$('#bMore').addEventListener('click',function(){room(dumpF,'b',H_DUMP,STEP_DUMP,1,bMsg);});
$('#bLess').addEventListener('click',function(){room(dumpF,'b',H_DUMP,STEP_DUMP,-1,bMsg);});
$('#jMore').addEventListener('click',function(){room(jF,'j',H_JOURNAL,STEP_JOURNAL,1,dayMsg);});
$('#jLess').addEventListener('click',function(){room(jF,'j',H_JOURNAL,STEP_JOURNAL,-1,dayMsg);});

/* copy the brain dump to the next day: text and handwriting. If the next day already has something there, the copy goes underneath */
$('#bNext').addEventListener('click',async function(){
  var btn=this;if(btn.disabled)return;btn.disabled=true;
  try{await copyDumpNext();}finally{btn.disabled=false;}
});
async function copyDumpNext(){
  var src=metaC[cur],nk=addDays(cur,1);
  if(!src.dump.trim()&&!dumpF.strokes.length){bMsg('Brain dump er tom, det er ingenting å kopiere.');return;}
  var dst=await loadMeta(nk);
  var v=await kvGet('i:'+nk+':b');
  var have=v?decodeStrokes(v.st):[];
  var off=have.length?Math.ceil(inkBottom(have)+40):0;
  var copy=decodeStrokes(encodeStrokes(dumpF.strokes));
  copy.forEach(function(s){for(var i=1;i<s.a.length;i+=2)s.a[i]+=off;});
  var all=have.concat(copy);
  var need=inkBottom(all)+20;
  while(dst.x.b<12&&H_DUMP+STEP_DUMP*dst.x.b<need)dst.x.b++;
  if(src.dump.trim())dst.dump=dst.dump.trim()?dst.dump.replace(/\s+$/,'')+'\n'+src.dump:src.dump;
  var now=Date.now();
  if(copy.length){
    await kvSet('i:'+nk+':b',{u:now,st:encodeStrokes(all)});
    dst.ik.b=now;
  }
  dst.u=now;
  await kvSet('m:'+nk,dst);
  await setDate(nk);
  try{$('#h-dump').scrollIntoView({block:'start'});}catch(e){}
  bMsg('Kopiert fra '+dayName(addDays(nk,-1))+'. Slett det du ikke trenger.');
}

/* toolbar: one line. Icons for the tools, round colour dots, round size dots, the four categories, and the switch for handwriting to text. */
var ICON={
  pen:'<path d="M4 20l1-4L16 5l3 3L8 19z"/><path d="M14 7l3 3"/>',
  mark:'<path d="M9 13l7-7 3 3-7 7z"/><path d="M9 13l-2 3 2 2 3-2"/><path d="M4 21h8"/>',
  erase:'<path d="M8 19h11"/><path d="M5 14l8-8 5 5-7 7H9z"/><path d="M9 10l5 5"/>',
  undo:'<path d="M9 6L4 11l5 5"/><path d="M4 11h10a5 5 0 010 10h-3"/>',
  lasso:'<path d="M12 5c4.4 0 8 2.2 8 5s-3.6 5-8 5-8-2.2-8-5 3.6-5 8-5z" stroke-dasharray="2.6 2.4"/><path d="M7 14.5c-1 1.5-.6 3.5 1.2 4.2 1.4.5 2.6-.3 2.8-1.7"/>'
};
function svg(name){return '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+ICON[name]+'</svg>';}
var toolBtns=[],swBtns=[],szBtns=[],eBtns=[],ttBtn=null;
var SWATCH=[{c:0,n:'Hvit'},{c:7,n:'Rød'},{c:5,n:'Oransje'},{c:6,n:'Gul'},{c:4,n:'Grønn'},{c:1,n:'Blå'},{c:3,n:'Rosa'}];
var SIZE_N=['Tynn','Middels','Tykk'];
(function(){
  var bar=$('#tools');
  function div(cls){bar.appendChild(el('span','tdiv'+(cls?' '+cls:'')));}
  function iconBtn(name,label,match,pick){
    var b=el('button','ti draw');b.type='button';b.innerHTML=svg(name);
    b.setAttribute('aria-label',label);b.title=label;
    b.addEventListener('click',function(){setTool(pick());});
    bar.appendChild(b);toolBtns.push({b:b,match:match});
  }
  iconBtn('pen','Penn',function(){return tool.k==='pen'&&tool.cat===0;},function(){return {k:'pen',cat:0,c:prefs.penC};});
  iconBtn('mark','Markør',function(){return tool.k==='mark';},function(){return {k:'mark',cat:0,c:prefs.markC};});
  iconBtn('erase','Visk',function(){return tool.k==='erase';},function(){return {k:'erase',cat:0,c:tool.c};});
  iconBtn('lasso','Lasso: marker, flytt eller slett håndskrift',function(){return tool.k==='lasso';},function(){return {k:'lasso',cat:0,c:tool.c};});
  var u=el('button','ti');u.type='button';u.innerHTML=svg('undo');u.setAttribute('aria-label','Angre');u.title='Angre';
  u.addEventListener('click',undo);bar.appendChild(u);
  div();
  var colours=el('span','tgroup colours');bar.appendChild(colours);
  var eopts=el('span','tgroup eopts');eopts.setAttribute('role','group');eopts.setAttribute('aria-label','Viskelær');bar.appendChild(eopts);
  [['obj','Hele streker'],['del','Deler']].forEach(function(o){
    var b=el('button','cat eopt',o[1]);b.type='button';
    b.setAttribute('aria-label',o[0]==='obj'?'Visk hele streker':'Visk bare det viskelæret treffer');
    b.addEventListener('click',function(){prefs.em=o[0];setTool({k:'erase'});});
    eopts.appendChild(b);eBtns.push({b:b,m:o[0]});
  });
  SWATCH.forEach(function(sw){
    var b=el('button','dotb draw');b.type='button';b.title=sw.n;b.setAttribute('aria-label','Farge '+sw.n.toLowerCase());
    var d=el('span');d.style.background=COL[sw.c];b.appendChild(d);
    b.addEventListener('click',function(){
      if(tool.k==='lasso'&&sel){recolourSel(sw.c);return;}
      if(tool.k==='mark'){prefs.markC=sw.c;setTool({k:'mark',cat:0,c:sw.c});}
      else{prefs.penC=sw.c;setTool({k:'pen',cat:0,c:sw.c});}
    });
    colours.appendChild(b);swBtns.push({b:b,c:sw.c});
  });
  /* lasso: Merk alt, Slett, and how many strokes are picked. Shown instead of sizes and categories. */
  var lopts=el('span','tgroup lopts');lopts.setAttribute('role','group');lopts.setAttribute('aria-label','Lasso');bar.appendChild(lopts);
  lopts.appendChild(el('span','tdiv'));
  var ba=el('button','cat','Merk alt');ba.type='button';ba.addEventListener('click',selectAll);lopts.appendChild(ba);
  var bd=el('button','cat','Slett');bd.type='button';bd.id='selDel';bd.disabled=true;bd.addEventListener('click',deleteSel);lopts.appendChild(bd);
  var sm=el('span','selmsg');sm.id='selMsg';sm.setAttribute('role','status');lopts.appendChild(sm);
  div('nolasso');
  var sizes=el('span','tgroup sizes');bar.appendChild(sizes);
  SIZE_N.forEach(function(n,i){
    var b=el('button','dotb size draw');b.type='button';b.title=n;b.setAttribute('aria-label','Strek '+n.toLowerCase());
    var d=el('span');d.style.width=d.style.height=[5,9,14][i]+'px';b.appendChild(d);
    b.addEventListener('click',function(){prefs.s=i;setTool({});});
    sizes.appendChild(b);szBtns.push(b);
  });
  div('nolasso');
  var cats=el('span','tgroup cats');bar.appendChild(cats);
  [1,2,3,4].forEach(function(i){
    var b=el('button','cat draw');b.type='button';b.style.setProperty('--cc','var(--c'+i+')');
    b.appendChild(el('span','sw'));b.appendChild(el('span','',CATS[i].n));
    b.setAttribute('aria-label','Penn for '+CATS[i].n.toLowerCase()+', farger halvtimen');
    b.addEventListener('click',function(){setTool({k:'pen',cat:i,c:i});});
    cats.appendChild(b);toolBtns.push({b:b,match:function(){return tool.k==='pen'&&tool.cat===i;}});
  });
  bar.appendChild(el('span','grow'));
  ttBtn=el('button','switch');ttBtn.type='button';
  ttBtn.innerHTML='<span class="track"><span class="knob"></span></span><span>Til tekst</span>';
  ttBtn.title='Håndskrift blir gjort om til tekst';
  ttBtn.setAttribute('aria-label','Gjør håndskrift om til tekst');
  ttBtn.addEventListener('click',function(){setTextMode(!prefs.tt);});
  bar.appendChild(ttBtn);
})();
function savePrefs(){try{localStorage.setItem('tb:tool',JSON.stringify(prefs));}catch(e){}}
function setTool(t){
  tool=Object.assign({},tool,t,{s:prefs.s});
  if(prefs.tt&&t&&t.k){prefs.tt=false;applyTextMode();}
  savePrefs();
  toolBtns.forEach(function(x){x.b.setAttribute('aria-pressed',!prefs.tt&&x.match()?'true':'false');});
  var colourOn=!prefs.tt&&((tool.k==='pen'&&tool.cat===0)||tool.k==='mark');
  swBtns.forEach(function(x){x.b.setAttribute('aria-pressed',colourOn&&tool.c===x.c?'true':'false');});
  var erasing=!prefs.tt&&tool.k==='erase';
  szBtns.forEach(function(b,i){b.setAttribute('aria-pressed',!prefs.tt&&(tool.k!=='erase'||prefs.em==='del')&&i===prefs.s?'true':'false');});
  eBtns.forEach(function(x){x.b.setAttribute('aria-pressed',x.m===prefs.em?'true':'false');});
  document.body.classList.toggle('erasing',erasing);
  var lassoing=!prefs.tt&&tool.k==='lasso';
  document.body.classList.toggle('lassoing',lassoing);
  if(!lassoing)clearSel();
}
/* "Til tekst" on: the pencil writes into the fields and iPadOS turns it into typed text, nothing is drawn.
   Off: the pencil draws and only a finger tap opens a field for typing. */
function applyTextMode(){
  var on=prefs.tt;
  document.body.classList.toggle('tool-text',on);
  ttBtn.setAttribute('aria-pressed',on?'true':'false');
  Object.keys(F).forEach(function(id){
    var t2=F[id].txt;
    lockText(t2,!on&&document.activeElement!==t2);
    if(!on&&document.activeElement!==t2)F[id].cv.style.pointerEvents='';
  });
}
function setTextMode(on){prefs.tt=on;applyTextMode();setTool({});}
applyTextMode();
setTool({k:'pen',cat:0,c:prefs.penC});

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
  var first=-1,last=-1,filled=0,mins=[0,0,0,0,0];
  SLOTS.forEach(function(k,i){
    var s=m.s[k];var has=slotHas(k);
    var prev=i>0?m.s[SLOTS[i-1]]:null;
    var prevUseful=!!(prev&&(prev.c>0||prev.t.trim()));
    slotUI[k].f.box.classList.toggle('canDit',!has&&!(s&&s.c)&&prevUseful);
    if(has){filled++;if(first<0)first=i;last=i;}
    if(s&&s.c)mins[s.c]+=30;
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
  paintRoom();paintSkyAll();
  SLOTS.forEach(paintSlot);
  derived();paintCarry();paintSwitch();markNow();
}

async function setDate(k){
  var my=++seq;
  var pk=addDays(k,-1);
  await loadMeta(k);await loadMeta(pk);
  var ids=Object.keys(F).filter(function(id){return F[id].sky===undefined;}),inks={};
  await Promise.all(ids.map(async function(id){inks[id]=await kvGet('i:'+k+':'+id);}));
  var pin=await Promise.all([0,1,2].map(function(i){return kvGet('i:'+pk+':p'+i);}));
  if(my!==seq)return;
  clearSel();lasso=null;paintLayer();
  cur=k;dayOpened=todayKey();undoStack.length=0;drawing=false;
  ids.forEach(function(id){
    var v=inks[id];F[id].strokes=v?decodeStrokes(v.st):[];F[id].u=v?(Number(v.u)||0):0;
    redraw(F[id]);
  });
  prevInk=pin.map(function(v){return v?decodeStrokes(v.st):null;});
  if(applyRoutines(k))touchMeta(k);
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
$('#copy').addEventListener('click',async function(){
  var d=metaC[cur];
  var lines=[$('#dlabel').textContent,'','Topp 3'];
  d.pri.forEach(function(p,i){if(p.t.trim())lines.push((i+1)+'. '+(p.d?'[x] ':'')+p.t);});
  lines.push('','Plan');
  SLOTS.forEach(function(k){var s=d.s[k];if(s&&s.t.trim())lines.push(k+' '+s.t+(s.c?' ('+CATS[s.c].n+')':''));});
  var sk=sky.it.filter(function(it){return it.t.trim();});
  if(sk.length){lines.push('','I tankeskyen');sk.forEach(function(it,n){lines.push((n+1)+'. '+it.t);});}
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
var dayOpened='';
function rollDay(){
  if(dayOpened&&dayOpened!==todayKey()&&cur===dayOpened&&!drawing)setDate(todayKey());
}
document.addEventListener('visibilitychange',function(){
  if(!document.hidden){rollDay();markNow();paintSkyAll();}
});
setInterval(function(){rollDay();markNow();},60000);

/* hand a file to the person: the share sheet on iPad (Arkiver i Filer, AirDrop, e-post), a download elsewhere */
async function giveFile(blob,name){
  try{
    var fileObj=new File([blob],name,{type:blob.type});
    if(navigator.canShare&&navigator.canShare({files:[fileObj]})){
      await navigator.share({files:[fileObj],title:name});
      return 'ok';
    }
  }catch(e){
    if(e&&e.name==='AbortError')return 'avbrutt';
  }
  var a=document.createElement('a');
  a.href=URL.createObjectURL(blob);a.download=name;
  document.body.appendChild(a);a.click();a.remove();
  setTimeout(function(){URL.revokeObjectURL(a.href);},10000);
  return 'ok';
}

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
function validKey(k){return /^g:sky(:t[0-2])?$/.test(k)||k==='g:rut'||/^m:\d{4}-\d{2}-\d{2}$/.test(k)||/^i:\d{4}-\d{2}-\d{2}:[a-z0-9]+$/.test(k);}
function stamp(v){return v&&typeof v==='object'?(Number(v.u)||0):0;}
function backupMsg(t){
  var m=$('#backupMsg');m.textContent=t;
  clearTimeout(backupMsg.t);backupMsg.t=setTimeout(function(){if(m.textContent===t)m.textContent='';},6000);
}
$('#exportBtn').addEventListener('click',async function(){
  var all=await kvAll(),data={},days={};
  Object.keys(all).forEach(function(k){if(validKey(k)){data[k]=all[k];if(k[0]!=='g')days[k.slice(2,12)]=1;}});
  var file={app:'timeboxing',versjon:1,eksportert:new Date().toISOString(),data:data};
  var name='timeboxing-sikkerhetskopi-'+todayKey()+'.json';
  var blob=new Blob([JSON.stringify(file)],{type:'application/json'});
  var n=Object.keys(days).length;
  var r=await giveFile(blob,name);
  backupMsg(r==='avbrutt'?'Avbrutt.':'Sikkerhetskopi med '+n+(n===1?' dag':' dager')+' er laget.');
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
  await loadSky();await loadRut();
  await setDate(cur||todayKey());
  backupMsg('Gjenopprettet. '+added+' oppdatert, '+kept+' var allerede nyest her.');
});

/* delete one day, after a clear confirmation. Other days are left alone. */
function dayMsg(t){
  var m=$('#dayMsg');m.textContent=t;
  clearTimeout(dayMsg.t);dayMsg.t=setTimeout(function(){if(m.textContent===t)m.textContent='';},6000);
}
function dayName(k){return parseKey(k).toLocaleDateString('nb-NO',{weekday:'long',day:'numeric',month:'long'});}
var delDlg=$('#delDlg'),dlgDo=null;
function ask(title,text,ok,fn){
  $('#delTitle').textContent=title;$('#delText').textContent=text;$('#delOk').textContent=ok;
  dlgDo=fn;
  if(delDlg.showModal)delDlg.showModal();
  else if(window.confirm(title+' '+text)){dlgDo=null;fn();}
}
$('#delBtn').addEventListener('click',function(){
  var k=cur,n=dayName(k);
  ask('Slette '+n+'?','Alt på denne dagen slettes: Topp 3, brain dump, dagsplan, dagbok og all håndskrift. Andre dager og I tankeskyen blir ikke rørt. Dette kan ikke angres.','Slett '+n,function(){deleteDay(k);});
});
$('#delCancel').addEventListener('click',function(){delDlg.close();});
delDlg.addEventListener('click',function(e){if(e.target===delDlg)delDlg.close();});
$('#delOk').addEventListener('click',function(){delDlg.close();var fn=dlgDo;dlgDo=null;if(fn)fn();});
async function deleteDay(k){
  if(!k)return;
  var dayIds=Object.keys(F).filter(function(id){return F[id].sky===undefined;});
  var keys=['m:'+k].concat(dayIds.map(function(id){return 'i:'+k+':'+id;}));
  await Promise.all(keys.map(kvDel));
  try{localStorage.removeItem('tb:'+k);}catch(e){}
  metaC[k]=emptyMeta();
  if(k===cur){
    clearSel();
    undoStack.length=0;
    dayIds.forEach(function(id){F[id].strokes=[];F[id].u=0;redraw(F[id]);});
    paintAll();
  }
  dayMsg(cap(dayName(k))+' er slettet.');
}

/* save the day as a PDF: the page drawn as one picture, without buttons and toolbar */
function fontOf(e){var c=getComputedStyle(e);return c.fontStyle+' '+c.fontWeight+' '+c.fontSize+' '+c.fontFamily;}
function shown(e){if(!e)return false;var r=e.getBoundingClientRect();return r.width>0&&r.height>0;}
function wrapLines(ctx,text,maxW){
  var out=[];
  String(text).split('\n').forEach(function(par){
    var words=par.split(' '),line='';
    words.forEach(function(w){
      var t=line?line+' '+w:w;
      if(line&&ctx.measureText(t).width>maxW){out.push(line);line=w;}else{line=t;}
    });
    out.push(line);
  });
  return out;
}
function makePdf(jpg,iw,ih,pw,ph){
  var enc=new TextEncoder(),parts=[],len=0,offs=[];
  function push(x){var b=typeof x==='string'?enc.encode(x):x;parts.push(b);len+=b.length;}
  function obj(n,body){offs[n]=len;push(n+' 0 obj\n');body();push('\nendobj\n');}
  push('%PDF-1.4\n');push(new Uint8Array([37,226,227,207,211,10]));
  obj(1,function(){push('<< /Type /Catalog /Pages 2 0 R >>');});
  obj(2,function(){push('<< /Type /Pages /Kids [3 0 R] /Count 1 >>');});
  obj(3,function(){push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 '+pw+' '+ph+'] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>');});
  obj(4,function(){
    push('<< /Type /XObject /Subtype /Image /Width '+iw+' /Height '+ih+' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+jpg.length+' >>\nstream\n');
    push(jpg);push('\nendstream');
  });
  var draw='q '+pw+' 0 0 '+ph+' 0 0 cm /Im0 Do Q';
  obj(5,function(){push('<< /Length '+draw.length+' >>\nstream\n'+draw+'\nendstream');});
  var xref=len;
  push('xref\n0 6\n0000000000 65535 f \n');
  for(var i=1;i<=5;i++)push(String(offs[i]).padStart(10,'0')+' 00000 n \n');
  push('trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n');
  return new Blob(parts,{type:'application/pdf'});
}
async function renderDay(){
  try{await document.fonts.load('600 26px Caveat');}catch(e){}
  /* the toolbar is left out of the picture: hide it while measuring and drawing, all in one go without a repaint */
  var tools=$('#tools');tools.style.display='none';
  try{return drawDay();}finally{tools.style.display='';}
}
function drawDay(){
  var root=getComputedStyle(document.documentElement);
  function v(n){return root.getPropertyValue(n).trim();}
  var C={bg:v('--bg'),line:v('--line'),text:v('--text'),muted:v('--muted'),faint:v('--faint'),accent:v('--accent')};
  var wrap=$('.wrap'),W=wrap.getBoundingClientRect(),end=$('.journal').getBoundingClientRect();
  var w=W.width,h=end.bottom-W.top+28;
  var sc=Math.min(2,Math.sqrt(15e6/(w*h)));
  var cv=document.createElement('canvas');
  cv.width=Math.round(w*sc);cv.height=Math.round(h*sc);
  var ctx=cv.getContext('2d');
  ctx.scale(sc,sc);ctx.translate(-W.left,-W.top);
  ctx.fillStyle=C.bg;ctx.fillRect(W.left,W.top,w,h);

  function txt(e,color){
    if(!shown(e))return;
    var c=getComputedStyle(e);
    ctx.font=fontOf(e);ctx.fillStyle=color||c.color;ctx.textBaseline='middle';ctx.textAlign='left';
    e.childNodes.forEach(function(n){
      if(n.nodeType!==3||!n.textContent.trim())return;
      var rg=document.createRange();rg.selectNodeContents(n);
      var r=rg.getBoundingClientRect();if(!r.width)return;
      ctx.fillText(n.textContent,r.left,r.top+r.height/2);
    });
  }
  function block(e){
    if(!shown(e)||!e.textContent.trim())return;
    var c=getComputedStyle(e),r=e.getBoundingClientRect();
    ctx.font=fontOf(e);ctx.fillStyle=c.color;ctx.textBaseline='middle';ctx.textAlign='left';
    var pl=parseFloat(c.paddingLeft)||0,pt=parseFloat(c.paddingTop)||0;
    var lh=parseFloat(c.lineHeight)||parseFloat(c.fontSize)*1.4;
    wrapLines(ctx,e.textContent,r.width-pl-(parseFloat(c.paddingRight)||0)).forEach(function(ln,i){ctx.fillText(ln,r.left+pl,r.top+pt+lh*(i+.5));});
  }
  function borders(e){
    if(!shown(e))return;
    var c=getComputedStyle(e),r=e.getBoundingClientRect();
    [['Top',function(t){ctx.fillRect(r.left,r.top,r.width,t);}],
     ['Bottom',function(t){ctx.fillRect(r.left,r.bottom-t,r.width,t);}],
     ['Left',function(t){ctx.fillRect(r.left,r.top,t,r.height);}],
     ['Right',function(t){ctx.fillRect(r.right-t,r.top,t,r.height);}]].forEach(function(side){
      var t=parseFloat(c['border'+side[0]+'Width'])||0;
      if(!t||c['border'+side[0]+'Style']==='none')return;
      ctx.fillStyle=c['border'+side[0]+'Color'];side[1](t);
    });
  }
  function field(f,done){
    if(!shown(f.box))return;
    var r=f.box.getBoundingClientRect(),t=f.txt,c=getComputedStyle(t);
    ctx.save();ctx.beginPath();ctx.rect(r.left,r.top,r.width,r.height);ctx.clip();
    if(t.value){
      ctx.font=fontOf(t);ctx.fillStyle=done?C.muted:C.text;ctx.textBaseline='middle';ctx.textAlign='left';
      var pl=parseFloat(c.paddingLeft)||0;
      if(t.tagName==='INPUT'){
        var y=r.top+r.height/2;
        ctx.fillText(t.value,r.left+pl,y);
        if(done){var tw=ctx.measureText(t.value).width;ctx.fillRect(r.left+pl,y,tw,1);}
      }else{
        var pt=parseFloat(c.paddingTop)||0,lh=parseFloat(c.lineHeight)||24;
        wrapLines(ctx,t.value,r.width-2*pl).forEach(function(ln,i){ctx.fillText(ln,r.left+pl,r.top+pt+lh*(i+.5));});
      }
    }
    ctx.translate(r.left,r.top);
    var s=r.width/UW;ctx.scale(s,s);
    paintStrokes(ctx,f.strokes,done?.45:1);
    ctx.restore();
  }

  txt($('h1'));txt($('#dlabel'));txt($('#drel'));
  document.querySelectorAll('.board h2, .journal h2').forEach(function(h2){
    if(h2.closest('#carry'))return;
    txt(h2);borders(h2);
    h2.querySelectorAll('.meta').forEach(function(m){if(m.id!=='sync'&&m.id!=='jmeta')txt(m);});
  });
  document.querySelectorAll('.board>.card, .journal').forEach(borders);

  var m=metaC[cur];
  pris.forEach(function(p,i){
    borders(p.row);
    var r=p.chk.getBoundingClientRect(),done=m.pri[i].d;
    if(done){
      ctx.fillStyle=C.accent;ctx.fillRect(r.left,r.top,r.width,r.height);
      ctx.fillStyle=C.bg;ctx.font='700 13px '+getComputedStyle(document.body).fontFamily;ctx.textAlign='center';ctx.textBaseline='middle';
      ctx.fillText('✓',r.left+r.width/2,r.top+r.height/2);
    }else{ctx.strokeStyle=C.faint;ctx.lineWidth=1;ctx.strokeRect(r.left+.5,r.top+.5,r.width-1,r.height-1);}
    field(p.f,done);
    if(!p.tag.hidden)block(p.tag);
  });
  skyRows.forEach(function(r,i){
    borders(r.row);
    var b=r.bar.getBoundingClientRect();
    ctx.fillStyle=getComputedStyle(r.bar).backgroundColor;ctx.fillRect(b.left,b.top,b.width,b.height);
    field(r.f,false);
    if(r.age.textContent)txt(r.age);
  });
  borders(dumpF.box);field(dumpF,false);

  chipEls.forEach(function(ce){
    var sw=ce.c.querySelector('.sw'),r=sw.getBoundingClientRect();
    ctx.fillStyle=getComputedStyle(sw).backgroundColor;ctx.fillRect(r.left,r.top,r.width,r.height);
    txt(ce.tx);
  });
  block($('#note'));
  document.querySelectorAll('.sched-head span').forEach(function(sp){txt(sp);});
  document.querySelectorAll('#grid .hour').forEach(function(row){if(!shown(row))return;borders(row);txt(row.querySelector('.hl'));});
  SLOTS.forEach(function(k){
    var u=slotUI[k],b=u.f.box;if(!shown(b))return;
    var r=b.getBoundingClientRect(),c=getCat(k);
    if(c){
      ctx.globalAlpha=.12;ctx.fillStyle=COL[c];ctx.fillRect(r.left,r.top,r.width,r.height);ctx.globalAlpha=1;
      ctx.fillRect(r.left,r.top,3,r.height);
    }
    borders(b);
    field(u.f,false);
    if(c){
      var d=u.dot.getBoundingClientRect();
      ctx.fillStyle=COL[c];ctx.fillRect(d.left,d.top,d.width,d.height);
      ctx.fillStyle=C.bg;ctx.font='700 11px '+getComputedStyle(document.body).fontFamily;ctx.textAlign='center';ctx.textBaseline='middle';
      ctx.fillText(CATS[c].l,d.left+d.width/2,d.top+d.height/2);
    }
    if(b.classList.contains('now')){ctx.strokeStyle=C.accent;ctx.lineWidth=1;ctx.strokeRect(r.left+.5,r.top+.5,r.width-1,r.height-1);}
  });
  borders(jF.box);field(jF,false);
  return cv;
}
$('#pdfBtn').addEventListener('click',async function(){
  var btn=this;btn.disabled=true;dayMsg('Lager PDF …');
  try{
    var cv=await renderDay();
    var jb=await new Promise(function(r){cv.toBlob(r,'image/jpeg',.9);});
    var jpg=new Uint8Array(await jb.arrayBuffer());
    var pw=595.28,ph=Math.round(pw*cv.height/cv.width*100)/100;
    var pdf=makePdf(jpg,cv.width,cv.height,pw,ph);
    var r=await giveFile(pdf,'timeboxing-'+cur+'.pdf');
    dayMsg(r==='avbrutt'?'Avbrutt.':'PDF av '+dayName(cur)+' er laget.');
  }catch(e){
    dayMsg('Klarte ikke å lage PDF.');
  }finally{btn.disabled=false;}
});

/* Layout follows how the iPad is held: lying down = two columns, standing = everything stacked.
   iPadOS reports the turn before the new screen size is known, so the check runs again a few times as it settles. */
function applyLayout(){
  var lying=window.innerWidth>window.innerHeight;
  var big=Math.max(screen.width||0,screen.height||0)>=900;
  document.documentElement.classList.toggle('wide',lying&&big&&window.innerWidth>=700);
}
/* After a turn, iPadOS can keep the old zoom, so the page looks too wide or too narrow.
   Pinning the scale for a moment, once the turn is done, resets it. Pinch zoom works again right after. */
function resetZoom(){
  var m=document.querySelector('meta[name=viewport]');if(!m)return;
  var base='width=device-width, initial-scale=1';
  m.setAttribute('content',base+', minimum-scale=1, maximum-scale=1');
  setTimeout(function(){m.setAttribute('content',base);applyLayout();},300);
}
var turnT=[];
function afterTurn(){
  turnT.forEach(clearTimeout);
  turnT=[
    setTimeout(applyLayout,50),
    setTimeout(applyLayout,250),
    setTimeout(function(){applyLayout();resetZoom();},600),
    setTimeout(applyLayout,1200)
  ];
}
window.addEventListener('orientationchange',afterTurn);
try{if(screen.orientation&&screen.orientation.addEventListener)screen.orientation.addEventListener('change',afterTurn);}catch(e){}
window.addEventListener('resize',applyLayout);
applyLayout();

/* ask the browser to keep the data, and work offline */
try{if(navigator.storage&&navigator.storage.persist)navigator.storage.persist();}catch(e){}
if('serviceWorker' in navigator&&location.protocol!=='file:'){
  var hadSw=!!navigator.serviceWorker.controller,reloaded=false;
  var wantReload=false;
  function busy(){var ae=document.activeElement;return drawing||!!sel||!!(ae&&ae.classList&&ae.classList.contains('ftxt'))||!!document.querySelector('dialog[open]');}
  navigator.serviceWorker.addEventListener('controllerchange',function(){
    if(!hadSw||reloaded)return;
    if(busy()){wantReload=true;return;}
    reloaded=true;location.reload();
  });
  document.addEventListener('visibilitychange',function(){if(document.hidden&&wantReload&&!reloaded){reloaded=true;location.reload();}});
  var swReg=null;
  window.addEventListener('load',function(){navigator.serviceWorker.register('sw.js').then(function(r){swReg=r;}).catch(function(){});});
  /* a home screen app is often resumed, not restarted: look for a new version each time it comes back to the front */
  document.addEventListener('visibilitychange',function(){if(!document.hidden&&swReg&&!drawing){try{swReg.update();}catch(e){}}});
}

/* version shown at the bottom of the page, so it is easy to see which one the iPad runs */
var APP_VERSION=16;
$('#appVer').textContent='Versjon '+APP_VERSION;

/* start */
async function migrateOld(){
  if(!idb)return;
  var ks=[];
  try{for(var i=0;i<localStorage.length;i++){var lk=localStorage.key(i);if(/^tb:\d{4}-\d{2}-\d{2}$/.test(lk))ks.push(lk);}}catch(e){}
  for(var j=0;j<ks.length;j++){
    var k=ks[j].slice(3);
    if(await kvGet('m:'+k))continue;
    var v=null;try{v=JSON.parse(localStorage.getItem(ks[j]));}catch(e){}
    if(v)await kvSet('m:'+k,norm(v));
  }
}
openIdb().then(function(i){
  idb=i;
  return migrateOld().then(loadSky).then(loadRut).then(function(){return setDate(todayKey());});
});
})();
