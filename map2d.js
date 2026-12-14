/* 2D overview map (the original site's three.js city map), wrapped for the view switch. */
window.Map2D=(()=>{
const {PTS,DAYS,ROUTES}=window.TRIP;
const M2={active:false,onWalk(){},onPlay(){}};
const MODE={walk:"🚶 הליכה",metro:"🚇 מטרו",taxi:"🚕 מונית",visit:"🏛 בתוך האתר"};
const DAYCOL=[0x8e44ad,0xc0392b,0x1f6f84,0xd35400];
const gmaps=l=>"https://www.google.com/maps/dir/?api=1&travelmode="+(l.mode==="taxi"?"driving":l.mode==="metro"?"transit":"walking")+"&origin="+encodeURIComponent(l.from)+"&destination="+encodeURIComponent(l.to);
const gearth=k=>{const [a,b]=PTS[k];return `https://earth.google.com/web/@${a},${b},60a,450d,35y,0h,60t,0r`};
const toW=(lat,lng)=>[(lng-12.475)*82770,-(lat-41.899)*111320];
const rW=(x,y)=>toW(41.9+y/1e5,12.47+x/1e5);
const ALL=DAYS.length; // index for "all trip" view
const $=id=>document.getElementById(id);const esc=s=>String(s==null?"":s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"})[c]);
let cur=0;
let sel=-1;

function sumWalk(d){let m=0,t=0;(d.seq||[]).forEach(x=>{if(x.mode!=="walk")return;const g=x.g;const km=g.match(/([\d.]+) ק"מ/),mm=g.match(/(\d+) מ'/),mi=g.match(/(\d+) דק'/);m+=km?parseFloat(km[1])*1000:mm?+mm[1]:0;t+=mi?+mi[1]:0});return {km:(m/1000).toFixed(1),min:t}}
function markPanel(){}
function headText(){if(cur===ALL)return `<b>כל הטיול</b> · ארבעה ימים, כל יום בצבע אחר`;const d=DAYS[cur];if(d.dep)return `<b>${d.d}.12</b> · טסים הביתה`;
  if(sel>=0){const x=d.seq[sel];return x.mode?`<b>${MODE[x.mode]}</b> · ${esc(x.g)}`:`<b>${x.k==="H"?"⌂":x.n_||""}. ${esc(x.t)}</b> · ${esc(x.n)}`}
  const stops=d.seq.filter(x=>!x.mode&&!x.far);return `<b>${d.d}.12</b> · ${stops.length} תחנות · ${esc(d.title)}`}
function legend(){$("legend").innerHTML=cur===ALL?DAYS.filter(d=>d.seq).map((d,i)=>`<span><i style="background:#${DAYCOL[i].toString(16).padStart(6,"0")}"></i>${d.w}</span>`).join(""):
  `<span><i style="background:#c0392b"></i>הליכה</span><span><i style="background:#1f6f84"></i>מטרו או מונית</span><span><i style="background:#e8b04a"></i>מקום בתוכנית</span>`}

/* ---------- 3D ---------- */
let WALK=null,R,S,C,W,H,ready=false,groups=[],pins=[],walker,anim=null,daySpan=1500,BLD=null,bldMesh=null;
const cam={tx:0,tz:0,dist:2600,az:0.4,el:1.2,ttx:0,ttz:0,tdist:2600,taz:0,tel:0.78};
function initGL(){
  if(!window.THREE){$("m2dNoweb").style.display="grid";$("m2dLoading").style.display="none";return}
  const cv=$("map");
  try{R=new THREE.WebGLRenderer({canvas:cv,antialias:true})}catch(e){$("m2dNoweb").style.display="grid";$("m2dLoading").style.display="none";return}
  R.setPixelRatio(Math.min(2,devicePixelRatio||1));R.setClearColor(0xdfe7ee);
  S=new THREE.Scene();S.fog=new THREE.Fog(0xdfe7ee,4500,11000);
  C=new THREE.PerspectiveCamera(40,1,5,30000);
  S.add(new THREE.HemisphereLight(0xffffff,0xb9b2a0,0.85));
  const sun=new THREE.DirectionalLight(0xfff1dc,0.65);sun.position.set(-1200,2600,1800);S.add(sun);
  const ground=new THREE.Mesh(new THREE.PlaneGeometry(30000,30000),new THREE.MeshLambertMaterial({color:0xe9e4d6}));
  ground.rotation.x=-Math.PI/2;S.add(ground);
  // the two of us, drawn: two walking frames swapped while we walk
  const tl=new THREE.TextureLoader();WALK=[tl.load("img/couple0.svg"),tl.load("img/couple1.svg")];
  walker=new THREE.Sprite(new THREE.SpriteMaterial({map:WALK[0],depthTest:false,transparent:true}));walker.center.set(0.5,0.07);walker.renderOrder=999;walker.visible=false;S.add(walker);
  ready=true;bindControls();resize();new ResizeObserver(resize).observe(cv);requestAnimationFrame(loop);
  (window.CITY?Promise.resolve(window.CITY):fetch("city.json").then(r=>{if(!r.ok)throw 0;return r.json()})).then(buildCity).catch(()=>{$("m2dLoading").textContent="מפת העיר לא נטענה. המסלול עדיין מוצג."}).finally(()=>setTimeout(()=>$("m2dLoading").style.display="none",50));
}
function resize(){if(!ready)return;const cv=$("map");W=cv.clientWidth;H=cv.clientHeight;R.setSize(W,H,false);C.aspect=W/H;C.updateProjectionMatrix()}
/* city: water, roads, buildings as merged geometries */
function buildCity(D){
  // water
  const wg=[];D.water.forEach(rings=>{const sh=new THREE.Shape(pairs(rings[0]).map(([x,z])=>new THREE.Vector2(x,-z)));rings.slice(1).forEach(h=>sh.holes.push(new THREE.Path(pairs(h).map(([x,z])=>new THREE.Vector2(x,-z)))));wg.push(new THREE.ShapeGeometry(sh))});
  const wm=new THREE.MeshLambertMaterial({color:0x9cc7e3});wg.forEach(g=>{const m=new THREE.Mesh(g,wm);m.rotation.x=-Math.PI/2;m.position.y=0.6;S.add(m)});
  // roads: flat ribbons
  const RW=[3,6,9,13];const pos=[];
  D.roads.forEach(r=>{const w=RW[r[0]]/2;for(let i=1;i+3<r.length;i+=2){const x1=r[i],z1=r[i+1],x2=r[i+2],z2=r[i+3];const dx=x2-x1,dz=z2-z1,L=Math.hypot(dx,dz)||1;const nx=-dz/L*w,nz=dx/L*w;
    pos.push(x1+nx,1,z1+nz,x2+nx,1,z2+nz,x2-nx,1,z2-nz,x1+nx,1,z1+nz,x2-nx,1,z2-nz,x1-nx,1,z1-nz)}});
  const rg=new THREE.BufferGeometry();rg.setAttribute("position",new THREE.Float32BufferAttribute(pos,3));rg.computeVertexNormals();
  S.add(new THREE.Mesh(rg,new THREE.MeshBasicMaterial({color:0xffffff,side:THREE.DoubleSide})));
  // buildings
  BLD=D.b.map(b=>{const pts=pairs(b.slice(1));let x0=1e9,x1=-1e9,z0=1e9,z1=-1e9;pts.forEach(([x,z])=>{x0=Math.min(x0,x);x1=Math.max(x1,x);z0=Math.min(z0,z);z1=Math.max(z1,z)});return {h:b[0],pts,bb:[x0,x1,z0,z1]}});
  buildBuildings();
}
function pairs(a){const o=[];for(let i=0;i+1<a.length;i+=2)o.push([a[i],a[i+1]]);return o}
function inPoly(x,z,p){let c=false;for(let i=0,j=p.length-1;i<p.length;j=i++){const [xi,zi]=p[i],[xj,zj]=p[j];if(((zi>z)!==(zj>z))&&(x<(xj-xi)*(z-zi)/(zj-zi)+xi))c=!c}return c}
function buildBuildings(){
  if(!BLD)return;if(bldMesh){S.remove(bldMesh);bldMesh.geometry.dispose()}
  // which footprints hold a stop of the current view
  const hot=new Set();const keys=new Set();(cur===ALL?DAYS:[DAYS[cur]]).forEach(d=>(d.seq||[]).forEach(x=>{if(x.k&&!x.far)keys.add(x.k)}));
  keys.forEach(k=>{const [x,z]=toW(...PTS[k]);let best=-1,bd=40;BLD.forEach((b,i)=>{if(x<b.bb[0]-40||x>b.bb[1]+40||z<b.bb[2]-40||z>b.bb[3]+40)return;if(inPoly(x,z,b.pts)){best=i;bd=0;return}
    if(bd>0){const cx=(b.bb[0]+b.bb[1])/2,cz=(b.bb[2]+b.bb[3])/2;const d=Math.hypot(cx-x,cz-z);if(d<bd&&(b.bb[1]-b.bb[0])<160){bd=d;best=i}}});if(best>=0)hot.add(best)});
  const P=[],N=[],Cc=[];const base=new THREE.Color(0xeee6d6),side=new THREE.Color(0xd9cdb6),hotT=new THREE.Color(0xf0c35a),hotS=new THREE.Color(0xd9a23a);
  const push=(a,n,c)=>{P.push(a[0],a[1],a[2]);N.push(n[0],n[1],n[2]);Cc.push(c.r,c.g,c.b)};
  BLD.forEach((b,bi)=>{const h=b.h,pts=b.pts,isHot=hot.has(bi);const top=isHot?hotT:base,sd=isHot?hotS:side;
    // ensure counter-clockwise in (x,-z)
    let area=0;for(let i=0;i<pts.length;i++){const [x1,z1]=pts[i],[x2,z2]=pts[(i+1)%pts.length];area+=x1*(-z2)-x2*(-z1)}
    const ring=area<0?pts.slice().reverse():pts;
    for(let i=0;i<ring.length;i++){const [x1,z1]=ring[i],[x2,z2]=ring[(i+1)%ring.length];const dx=x2-x1,dz=z2-z1,L=Math.hypot(dx,dz)||1;const n=[dz/L,0,-dx/L];
      const shade=sd.clone().multiplyScalar(0.86+0.14*Math.abs(n[0]));
      push([x1,0,z1],n,shade);push([x2,0,z2],n,shade);push([x2,h,z2],n,shade);push([x1,0,z1],n,shade);push([x2,h,z2],n,shade);push([x1,h,z1],n,shade)}
    const tri=THREE.ShapeUtils.triangulateShape(ring.map(([x,z])=>new THREE.Vector2(x,-z)),[]);
    tri.forEach(t=>t.forEach(k=>push([ring[k][0],h,ring[k][1]],[0,1,0],top)))});
  const g=new THREE.BufferGeometry();g.setAttribute("position",new THREE.Float32BufferAttribute(P,3));g.setAttribute("normal",new THREE.Float32BufferAttribute(N,3));g.setAttribute("color",new THREE.Float32BufferAttribute(Cc,3));
  bldMesh=new THREE.Mesh(g,new THREE.MeshLambertMaterial({vertexColors:true,side:THREE.DoubleSide}));S.add(bldMesh);
}
function label(text,num,opt){opt=opt||{};
  const c=document.createElement("canvas"),x=c.getContext("2d");const f=opt.small?36:44;const font=`700 ${f}px Assistant, Arial, sans-serif`;x.font=font;
  const tw=Math.ceil(x.measureText(text).width);const pad=num?96:28;c.width=tw+pad;c.height=opt.small?62:78;
  x.font=font;x.fillStyle=opt.bg||"rgba(255,255,255,.96)";const r=c.height/2;x.beginPath();x.moveTo(r,0);x.lineTo(c.width-r,0);x.arc(c.width-r,r,r,-Math.PI/2,Math.PI/2);x.lineTo(r,c.height);x.arc(r,r,r,Math.PI/2,Math.PI*1.5);x.fill();
  x.strokeStyle=opt.stroke||"rgba(29,42,36,.25)";x.lineWidth=3;x.stroke();
  if(num){x.fillStyle=opt.home?"#1f6f84":"#c0392b";x.beginPath();x.arc(c.width-r,r,r-8,0,7);x.fill();x.fillStyle="#fff";x.textAlign="center";x.textBaseline="middle";x.fillText(num,c.width-r,r+2)}
  x.fillStyle=opt.ink||"#1d2a24";x.textAlign="right";x.textBaseline="middle";x.direction="rtl";x.fillText(text,c.width-(num?c.height+8:14),r+2);
  const t=new THREE.CanvasTexture(c);t.minFilter=THREE.LinearFilter;t.anisotropy=4;
  const s=new THREE.Sprite(new THREE.SpriteMaterial({map:t,depthTest:false,transparent:true,fog:false}));s.userData.ar=c.width/c.height;s.userData.k=opt.small?0.62:0.8;s.renderOrder=opt.small?9:10;return s}
function tube(pts,color,rad,opacity){const curve=new THREE.CatmullRomCurve3(pts,false,"catmullrom",0.05);
  return new THREE.Mesh(new THREE.TubeGeometry(curve,Math.max(8,pts.length*6),rad,8,false),new THREE.MeshLambertMaterial({color,emissive:color,emissiveIntensity:.35,transparent:opacity<1,opacity}))}
function arc(a,b,h){const m=a.clone().lerp(b,.5);m.y+=h;return new THREE.QuadraticBezierCurve3(a,m,b).getPoints(40)}
function routePts(key){const a=ROUTES[key];return a.map(p=>{const [x,z]=toW(p[0],p[1]);return new THREE.Vector3(x,6,z)})}
function dedupe(p){return p.filter((v,i)=>i===0||v.distanceTo(p[i-1])>1)}
function midOf(pts){let L=0;for(let i=1;i<pts.length;i++)L+=pts[i].distanceTo(pts[i-1]);let a=0;for(let i=1;i<pts.length;i++){const s=pts[i].distanceTo(pts[i-1]);if(a+s>=L/2)return pts[i-1].clone().lerp(pts[i],(L/2-a)/s);a+=s}return pts[0].clone()}
const posK=k=>{const [a,b]=toW(...PTS[k]);return new THREE.Vector3(a,6,b)};
function buildDay(){
  groups.forEach(g=>S.remove(g));groups=[];pins=[];
  const g=new THREE.Group();S.add(g);groups.push(g);
  if(cur===ALL){const all=[];DAYS.forEach((d,di)=>{if(!d.seq)return;d.seq.forEach(x=>{if(x.r&&ROUTES[x.r])g.add(tube(dedupe(routePts(x.r)),DAYCOL[di],7,1));if(x.k&&!x.far){all.push(posK(x.k))}});
      const seen={};d.seq.forEach(x=>{if(!x.k||x.far||x.k==="H"||seen[x.k])return;seen[x.k]=1;addPin(g,x,posK(x.k),DAYCOL[di],null)})});
    addPin(g,{k:"H",m:"המלון"},posK("H"),0x1f6f84,"⌂");buildBuildings();fitBox(all);return}
  const d=DAYS[cur];d.path=[];d.legIdx=[];
  if(!d.seq){buildBuildings();fitAll();return}
  let n=0,placed={};
  d.seq.forEach((x,i)=>{
    if(x.mode){
      const prev=d.seq[i-1],next=d.seq[i+1];if(prev.far||next.far)return;
      let pts=[];
      if(x.mode==="taxi"||x.mode==="metro"){const a=posK(prev.k);const b=x.r?routePts(x.r)[0]:posK(next.k);const ap=arc(a,b,Math.max(150,a.distanceTo(b)*.25));g.add(tube(ap,0x1f6f84,5,.95));pts=pts.concat(ap)}
      let rp=null;if(x.r&&ROUTES[x.r]){rp=dedupe(routePts(x.r));g.add(tube(rp,x.mode==="visit"?0x1f4d3a:0xc0392b,x.mode==="visit"?5:8,1));pts=pts.concat(rp)}
      // distance label on the leg
      const m=midOf(rp&&x.mode!=="metro"?rp:pts);m.y=40;const short=x.g.replace(" נסיעה","").replace(" בתחבורה ציבורית"," במטרו");
      const lb=label((x.mode==="walk"?"🚶 ":x.mode==="visit"?"":x.mode==="taxi"?"🚕 ":"🚇 ")+short,null,{small:1,bg:x.mode==="walk"?"rgba(192,57,43,.95)":"rgba(31,111,132,.95)",ink:"#fff",stroke:"rgba(255,255,255,.6)"});lb.position.copy(m);lb.userData.i=i;g.add(lb);
      d.legIdx.push([d.path.length,d.path.length+pts.length,i]);d.path=d.path.concat(pts);return}
    n++;if(x.far)return;
    const p=posK(x.k);x._p=p;if(placed[x.k])return;placed[x.k]=1;
    addPin(g,x,p,x.k==="H"?0x1f6f84:0xc0392b,x.k==="H"?"⌂":String(n),i)});
  buildBuildings();fitDay();
}
function addPin(g,x,p,col,num,i){
  const stem=new THREE.Mesh(new THREE.CylinderGeometry(2.5,2.5,70,8),new THREE.MeshBasicMaterial({color:col}));stem.position.set(p.x,40,p.z);g.add(stem);
  const head=new THREE.Mesh(new THREE.SphereGeometry(11,20,14),new THREE.MeshLambertMaterial({color:col,emissive:col,emissiveIntensity:.3}));head.position.set(p.x,78,p.z);head.userData.i=i;g.add(head);if(i!=null)pins.push(head);
  if(num!==null||cur!==ALL||x.k==="H"){const lb=label(x.m||x.n,num,{home:x.k==="H"});lb.position.set(p.x,125,p.z);lb.userData.i=i;g.add(lb)}}
function poseCam(o,tx,tz,dist,az,el){const ce=Math.cos(el);o.position.set(tx+dist*ce*Math.sin(az),dist*Math.sin(el),tz+dist*ce*Math.cos(az));o.lookAt(tx,0,tz);o.updateMatrixWorld()}
function fitBox(pts,pad){let a=1e9,b=-1e9,c=1e9,e=-1e9;pts.forEach(p=>{a=Math.min(a,p.x);b=Math.max(b,p.x);c=Math.min(c,p.z);e=Math.max(e,p.z)});
  const tx=(a+b)/2,tz=(c+e)/2,az=0,el=0.82;daySpan=Math.max(b-a,e-c,400);
  const probe=C.clone();probe.aspect=(W||800)/(H||600);probe.updateProjectionMatrix();
  const corners=[];pts.forEach(p=>{corners.push(new THREE.Vector3(p.x,0,p.z),new THREE.Vector3(p.x,140,p.z))});
  const mob=(W||800)<600;
  const ok=d=>{poseCam(probe,tx,tz,d,az,el);return corners.every(v=>{const q=v.clone().project(probe);return Math.abs(q.x)<(mob?0.7:0.62)&&q.y<(mob?0.55:0.66)&&q.y>(mob?-0.5:-0.68)})};
  let lo=200,hi=25000;for(let k=0;k<30;k++){const m=(lo+hi)/2;if(ok(m))hi=m;else lo=m}
  cam.ttx=tx;cam.ttz=tz;cam.taz=az;cam.tel=el;cam.tdist=hi*(pad||1)}
function fitDay(){const d=DAYS[cur];const pts=(d.seq||[]).filter(x=>x._p).map(x=>x._p);if(pts.length)fitBox(pts);else fitAll()}
function fitAll(){fitBox(Object.keys(PTS).filter(k=>k!=="FCO").map(posK),1.05)}
function selectStop(i,fly){sel=i;markPanel();if(M2.active)$("mapHead").innerHTML=headText();const d=DAYS[cur];const x=d.seq&&d.seq[i];
  if(!ready||!x)return;
  if(fly&&x._p){cam.ttx=x._p.x;cam.ttz=x._p.z;cam.tdist=650;cam.tel=0.62}
}
function bindControls(){const cv=$("map");let drag=null,pinch=null,moved=0;
  cv.addEventListener("pointerdown",e=>{cv.setPointerCapture(e.pointerId);drag={x:e.clientX,y:e.clientY,b:e.button,sh:e.shiftKey};moved=0});
  cv.addEventListener("pointermove",e=>{if(!drag||pinch)return;const dx=e.clientX-drag.x,dy=e.clientY-drag.y;drag.x=e.clientX;drag.y=e.clientY;moved+=Math.abs(dx)+Math.abs(dy);
    if(drag.b===2||drag.sh){const k=cam.dist/H*1.2;const s=Math.sin(cam.az),c=Math.cos(cam.az);cam.ttx-=(dx*c+dy*s)*k;cam.ttz-=(-dx*s+dy*c)*k}
    else{cam.taz-=dx*0.006;cam.tel=Math.min(1.45,Math.max(0.22,cam.tel+dy*0.004))}});
  cv.addEventListener("pointerup",e=>{if(drag&&moved<6)pick(e);drag=null});
  cv.addEventListener("contextmenu",e=>e.preventDefault());
  cv.addEventListener("wheel",e=>{e.preventDefault();cam.tdist=Math.min(14000,Math.max(200,cam.tdist*Math.exp(e.deltaY*0.0012)))},{passive:false});
  cv.addEventListener("touchstart",e=>{if(e.touches.length===2){const [a,b]=e.touches;pinch={d:Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY),x:(a.clientX+b.clientX)/2,y:(a.clientY+b.clientY)/2}}},{passive:true});
  cv.addEventListener("touchmove",e=>{if(pinch&&e.touches.length===2){const [a,b]=e.touches;const d=Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY);cam.tdist=Math.min(14000,Math.max(200,cam.tdist*pinch.d/d));
    const mx=(a.clientX+b.clientX)/2,my=(a.clientY+b.clientY)/2,dx=mx-pinch.x,dy=my-pinch.y,k=cam.dist/H*1.2,s=Math.sin(cam.az),c=Math.cos(cam.az);cam.ttx-=(dx*c+dy*s)*k;cam.ttz-=(-dx*s+dy*c)*k;pinch={d,x:mx,y:my}}},{passive:true});
  cv.addEventListener("touchend",e=>{if(e.touches.length<2)pinch=null},{passive:true});
}
function pick(e){if(cur===ALL)return;const r=$("map").getBoundingClientRect();const v=new THREE.Vector2((e.clientX-r.left)/r.width*2-1,-(e.clientY-r.top)/r.height*2+1);
  const rc=new THREE.Raycaster();rc.setFromCamera(v,C);const objs=pins.concat(groups[0]?groups[0].children.filter(o=>o.isSprite&&o.userData.i!=null):[]);const hit=rc.intersectObjects(objs)[0];if(hit)selectStop(hit.object.userData.i,true)}
let last=0;
function loop(t){requestAnimationFrame(loop);const dt=Math.min(.05,(t-last)/1000||0);last=t;
  const k=1-Math.pow(.002,dt);for(const a of ["tx","tz","dist","az","el"])cam[a]+=(cam["t"+a]-cam[a])*k;
  poseCam(C,cam.tx,cam.tz,cam.dist,cam.az,cam.el);
  const sz=(W<600?31:36)*2*Math.tan(C.fov*Math.PI/360)/H;
  if(groups[0]){const sp=groups[0].children.filter(o=>o.isSprite);const ph=sz*H/(2*Math.tan(C.fov*Math.PI/360));
    sp.forEach(o=>{const d=C.position.distanceTo(o.position);const h=d*sz*o.userData.k;o.scale.set(h*o.userData.ar,h,1)});
    sp.sort((a,b)=>(b.userData.i===sel?100:0)+b.renderOrder-((a.userData.i===sel?100:0)+a.renderOrder));const placed=[];
    sp.forEach(o=>{const q=o.position.clone().project(C);const cx=(q.x+1)*W/2,cy=(1-q.y)*H/2;const hh=ph*o.userData.k,ww=hh*o.userData.ar;
      const r=[cx-ww/2-3,cy-hh/2-2,cx+ww/2+3,cy+hh/2+2];const hit=placed.some(p=>r[0]<p[2]&&r[2]>p[0]&&r[1]<p[3]&&r[3]>p[1]);o.visible=!hit;if(!hit)placed.push(r)})}
  if(walker&&walker.visible){const h=C.position.distanceTo(walker.position)*sz*2.1;walker.scale.set(h*200/210,h,1);const fr=Math.floor(t/220)%2;if(walker.material.map!==WALK[fr]){walker.material.map=WALK[fr];walker.material.needsUpdate=true}}
  if(anim){const d=DAYS[cur];anim.t+=dt*anim.speed;const P=d.path;if(anim.t>=anim.len){anim=null;walker.visible=false;M2.onPlay(false)}
    else{let j=0;while(j<anim.cum.length-1&&anim.cum[j+1]<anim.t)j++;const a=P[j],b=P[j+1]||a;const seg=(anim.cum[j+1]||anim.cum[j])-anim.cum[j]||1;const f=(anim.t-anim.cum[j])/seg;walker.position.lerpVectors(a,b,f);walker.position.y+=4;
      cam.ttx+=(walker.position.x-cam.ttx)*0.05;cam.ttz+=(walker.position.z-cam.ttz)*0.05;
      const li=d.legIdx.find(l=>j>=l[0]&&j<l[1]);if(li&&sel!==li[2]){sel=li[2];if(M2.active)$("mapHead").innerHTML=headText();M2.onWalk(li[2])}}}
  if(M2.active)R.render(S,C)}
function play(){const d=DAYS[cur];if(!ready||!d||!d.path||d.path.length<2)return;if(anim){anim=null;walker.visible=false;M2.onPlay(false);return}
  const cum=[0];for(let i=1;i<d.path.length;i++)cum.push(cum[i-1]+d.path[i].distanceTo(d.path[i-1]));
  const reduce=matchMedia("(prefers-reduced-motion: reduce)").matches;anim={t:0,cum,len:cum[cum.length-1],speed:cum[cum.length-1]/(reduce?8:40)};walker.visible=true;cam.tdist=Math.min(cam.tdist,1300);cam.tel=0.7;M2.onPlay(true)}

M2.init=()=>{if(!R){initGL();if(ready)buildDay()}};
M2.setDay=i=>{cur=i;sel=-1;anim=null;if(walker)walker.visible=false;legend();if(ready)buildDay();if(M2.active)$("mapHead").innerHTML=headText()};
M2.select=si=>selectStop(si,true);
M2.fit=()=>{sel=-1;if(ready)fitDay();if(M2.active)$("mapHead").innerHTML=headText()};
M2.play=()=>play();
M2.stop=()=>{if(anim)play()};
M2.playing=()=>!!anim;
M2.resize=()=>resize();
return M2;})();
