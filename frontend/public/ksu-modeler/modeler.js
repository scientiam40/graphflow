/* ================= «Процессы»: модель BPMN, отрисовка, проверка, раскладка, BPMN XML ================= */
/* элемент: {id,t,x,y,w,h,name,sub,doc}; пул: {id,t:"pool",x,y,w,h,name,lanes:[{id,name,h}]}; связь: {id,t:"seq"|"msg"|"assoc",from,to,name} */
const PR_SZ={start:[36,36],end:[36,36],inter:[36,36],task:[110,80],sub:[110,80],xor:[50,50],and:[50,50],or:[50,50],evt:[50,50],data:[36,48],store:[50,46],note:[120,44]};
const PR_T={start:"Начальное событие",end:"Конечное событие",inter:"Промежуточное событие",task:"Задача",sub:"Подпроцесс",xor:"Исключающий шлюз (или — или)",and:"Параллельный шлюз (и — и)",or:"Включающий шлюз",evt:"Шлюз по событию",data:"Объект данных",store:"Хранилище данных",note:"Комментарий",pool:"Пул (участник)"};
const PR_TASKSUB={"":"Задача",user:"Пользовательская",service:"Сервисная (автоматически)",manual:"Ручная",script:"Скрипт",send:"Отправка сообщения",receive:"Получение сообщения",rule:"Бизнес-правило"};
const PR_EVSUB={"":"Простое",message:"Сообщение",timer:"Таймер",signal:"Сигнал",conditional:"Условие",error:"Ошибка",terminate:"Завершение всего процесса"};
const PR_EVOK={start:["","message","timer","signal","conditional"],inter:["","message","timer","signal","conditional"],end:["","message","signal","error","terminate"]};
const prIsEv=t=>t==="start"||t==="end"||t==="inter", prIsGw=t=>t==="xor"||t==="and"||t==="or"||t==="evt"||t==="epc_xor"||t==="epc_and"||t==="epc_or"||t==="fc_dec";
const PR_ACTX=new Set(["epc_fn","epc_path","fc_proc","fc_pre","fc_io","i0_fn","vad_fn"]);
const prIsAct=t=>t==="task"||t==="sub"||PR_ACTX.has(t);
const prIsNode=t=>prIsEv(t)||prIsGw(t)||prIsAct(t)||t==="epc_ev"||t==="fc_term"||t==="fc_con";
let prCurNt="bpmn",prCurM=null;
let prSeq=0;const prId=p=>(p||"e")+"_"+Date.now().toString(36).slice(-5)+(prSeq++).toString(36)+Math.random().toString(36).slice(2,5);
function prNew(t,x,y,o){const s=PR_SZ[t]||[100,60];return Object.assign({id:prId(t==="pool"?"pool":"el"),t,x:Math.round(x-s[0]/2),y:Math.round(y-s[1]/2),w:s[0],h:s[1],name:"",sub:""},o||{})}
function prPool(x,y,name,lanes){const ls=(lanes&&lanes.length?lanes:[""]).map(n=>({id:prId("lane"),name:n,h:150}));return{id:prId("pool"),t:"pool",x,y,w:900,h:ls.reduce((a,l)=>a+l.h,0),name:name||"",lanes:ls}}
const prEmpty=()=>({els:[],flows:[]});
const prCx=e=>e.x+e.w/2, prCy=e=>e.y+e.h/2;
const PR_HEAD=30;   // ширина вертикальной полосы с названием пула и дорожки

/* дорожки и пулы */
function prLaneRects(p){let y=p.y;return p.lanes.map(l=>{const r={id:l.id,name:l.name,x:p.x+PR_HEAD,y,w:p.w-PR_HEAD,h:l.h};y+=l.h;return r})}
function prPoolOf(m,e){const cx=prCx(e),cy=prCy(e);return m.els.find(p=>p.t==="pool"&&cx>=p.x&&cx<=p.x+p.w&&cy>=p.y&&cy<=p.y+p.h)||null}
function prLaneOf(m,e){const p=prPoolOf(m,e);if(!p)return null;const cy=prCy(e);return prLaneRects(p).find(r=>cy>=r.y&&cy<r.y+r.h)||null}

/* маршрут связи: ортогональные отрезки между границами элементов */
function prPort(e,side){const cx=prCx(e),cy=prCy(e);
  if(prIsGw(e.t)||prIsEv(e.t)){return side==="r"?[e.x+e.w,cy]:side==="l"?[e.x,cy]:side==="t"?[cx,e.y]:[cx,e.y+e.h]}
  return side==="r"?[e.x+e.w,cy]:side==="l"?[e.x,cy]:side==="t"?[cx,e.y]:[cx,e.y+e.h]}
function prRoute(a,b,f){
  if(prCurNt==="idef0"&&f&&f.t==="seq")return prRouteI0(a,b,f);
  if(prCurNt==="epc"||prCurNt==="flow")return prRouteV(a,b,f);
  if(prCurNt==="vad"&&a.t==="vad_fn"&&b.t==="vad_fn"&&b.x>a.x+a.w-4&&Math.abs(prCy(a)-prCy(b))<a.h/2)return[[a.x+a.w,prCy(a)],[b.x+18,prCy(b)]];
  if(f&&f.t==="msg"){   // сообщения между пулами — по вертикали
    const down=prCy(b)>prCy(a),p1=prPort(a,down?"b":"t"),p2=prPort(b,down?"t":"b");
    if(Math.abs(p1[0]-p2[0])<2)return[p1,p2];const my=(p1[1]+p2[1])/2;return[p1,[p1[0],my],[p2[0],my],p2]}
  const ax=prCx(a),ay=prCy(a),bx=prCx(b),by=prCy(b),dx=bx-ax,dy=by-ay;
  if(f&&f.t==="assoc"){return[prEdgePt(a,bx,by),prEdgePt(b,ax,ay)]}
  if(b.x>=a.x+a.w+14){   // цель правее
    const p1=prPort(a,"r"),p2=prPort(b,"l");
    if(Math.abs(p1[1]-p2[1])<2){
      /* на одной линии, но между ними другие шаги — обходим снизу, чтобы стрелка не шла сквозь них */
      const M=prCurM,ob=M&&M.els.includes(a)?M.els.filter(e=>e!==a&&e!==b&&e.t!=="pool"&&e.x<p2[0]-2&&e.x+e.w>p1[0]+2&&e.y<p1[1]+4&&e.y+e.h>p1[1]-4):[];
      if(ob.length){const hi=Math.min(a.y,b.y,...ob.map(e=>e.y))-18,q1=prPort(a,"t"),q2=prPort(b,"t");return[q1,[q1[0],hi],[q2[0],hi],q2]}
      return[p1,[p2[0],p1[1]]]}
    if(prIsGw(a.t)&&Math.abs(dy)>a.h/2){
      /* две ветки в одну сторону: ближняя выходит вправо, дальняя — сверху/снизу, чтобы линии не слились */
      const M=prCurM,sib=M&&M.els.includes(a)?M.flows.filter(x=>x.t==="seq"&&x.from===a.id&&x!==f).map(x=>M.els.find(e=>e.id===x.to)).filter(o=>o&&o.x>=a.x+a.w&&Math.sign(prCy(o)-prCy(a))===Math.sign(dy)&&Math.abs(prCy(o)-prCy(a))>Math.abs(dy)):[];
      const sameRow=M&&M.els.includes(a)&&M.flows.some(x=>x.t==="seq"&&x.from===a.id&&x!==f&&(o=>o&&Math.abs(prCy(o)-prCy(a))<4)(M.els.find(e=>e.id===x.to)));
      if(sib.length&&!sameRow){const mx=Math.round((p1[0]+p2[0])/2);return[p1,[mx,p1[1]],[mx,p2[1]],p2]}
      const q=prPort(a,dy>0?"b":"t");return[q,[q[0],p2[1]],p2]}
    /* к точке слияния веток — поворот у самой цели, чтобы линия не шла через соседний столбец */
    const M=prCurM,join=M&&M.els.includes(b)&&M.flows.filter(x=>x.t==="seq"&&x.to===b.id).length>1;
    const mx=join?Math.round(Math.max((p1[0]+p2[0])/2,p2[0]-24)):Math.round((p1[0]+p2[0])/2);return[p1,[mx,p1[1]],[mx,p2[1]],p2]}
  if(Math.abs(dx)<Math.max(a.w,b.w)/2&&Math.abs(dy)>(a.h+b.h)/2){   // почти на одной вертикали
    const p1=prPort(a,dy>0?"b":"t"),p2=prPort(b,dy>0?"t":"b");
    if(Math.abs(p1[0]-p2[0])<2)return[p1,[p1[0],p2[1]]];const my=Math.round((p1[1]+p2[1])/2);return[p1,[p1[0],my],[p2[0],my],p2]}
  if(Math.abs(dy)>(a.h+b.h)/2&&b.x+b.w>a.x){   // ниже/выше и левее — сверху/снизу в бок
    const p1=prPort(a,dy>0?"b":"t"),p2=prPort(b,"r");if(p2[0]<p1[0]-10)return[p1,[p1[0],p2[1]],p2];}
  /* возврат назад в другую строку: заходим в шаг сверху или снизу, не через соседей */
  if(b.y>a.y+a.h+10){const p1=prPort(a,"b"),p2=prPort(b,"t"),yy=b.y-18;return[p1,[p1[0],yy],[p2[0],yy],p2]}
  if(b.y+b.h<a.y-10){const p1=prPort(a,"t"),p2=prPort(b,"b"),yy=b.y+b.h+18;return[p1,[p1[0],yy],[p2[0],yy],p2]}
  /* возврат назад: обходим снизу */
  const p1=prPort(a,"b"),p2=prPort(b,"b"),low=Math.max(a.y+a.h,b.y+b.h)+28;return[p1,[p1[0],low],[p2[0],low],p2];
}
function prEdgePt(e,tx,ty){const cx=prCx(e),cy=prCy(e),dx=tx-cx,dy=ty-cy;if(!dx&&!dy)return[cx,cy];const sx=dx?(e.w/2)/Math.abs(dx):1e9,sy=dy?(e.h/2)/Math.abs(dy):1e9,s=Math.min(sx,sy);return[cx+dx*s,cy+dy*s]}
const prPath=pts=>"M"+pts.map(p=>p[0].toFixed(1)+" "+p[1].toFixed(1)).join(" L");
function prMid(pts){let L=0;const seg=[];for(let i=1;i<pts.length;i++){const l=Math.hypot(pts[i][0]-pts[i-1][0],pts[i][1]-pts[i-1][1]);seg.push(l);L+=l}
  let h=L/2;for(let i=0;i<seg.length;i++){if(h<=seg[i]){const t=seg[i]?h/seg[i]:0;return[pts[i][0]+(pts[i+1][0]-pts[i][0])*t,pts[i][1]+(pts[i+1][1]-pts[i][1])*t,pts[i+1][1]===pts[i][1]]}h-=seg[i]}return[pts[0][0],pts[0][1],true]}

/* перенос текста */
let prMeasCtx=null;
function prTW(s,fs,bold){if(!prMeasCtx){try{prMeasCtx=document.createElement("canvas").getContext("2d")}catch(e){}}if(!prMeasCtx)return s.length*fs*0.55;prMeasCtx.font=(bold?"600 ":"")+fs+'px "Golos Text",Arial,sans-serif';return prMeasCtx.measureText(s).width}
function prWrap(s,w,fs){const out=[];String(s||"").split("\n").forEach(par=>{let line="";par.split(/\s+/).filter(Boolean).forEach(word=>{const t=line?line+" "+word:word;if(prTW(t,fs)<=w||!line)line=t;else{out.push(line);line=word}
  while(prTW(line,fs)>w&&line.length>4){let k=line.length-1;while(k>1&&prTW(line.slice(0,k)+"-",fs)>w)k--;out.push(line.slice(0,k)+"-");line=line.slice(k)}});out.push(line)});return out.filter((l,i,a)=>l||a.length===1)}
const prX=s=>String(s??"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));

/* ---------- отрисовка в SVG (строкой: годится и для экрана, и для выгрузки) ---------- */
const PR_C={ink:"#2B2926",line:"#3A3733",fill:"#FFFFFF",start:"#2E9E5B",startF:"#EAF6EF",end:"#C8141B",endF:"#FDECEC",inter:"#C77700",interF:"#FFF6E6",gw:"#B97A00",gwF:"#FFF8E8",pool:"#8D8784",poolF:"#FBFAF8",head:"#F1EEE9",note:"#8D8784",data:"#5B6472",num:"#2F6FDE",sel:"#2F6FDE",err:"#D71921"};
function prIcon(sub,x,y,c){   // значок типа задачи в левом верхнем углу
  const s=`fill="none" stroke="${c}" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"`;
  switch(sub){
    case"user":return`<g transform="translate(${x},${y})" ${s}><circle cx="7" cy="5" r="3.2"/><path d="M1.5 15c0-3.3 2.5-5.5 5.5-5.5s5.5 2.2 5.5 5.5z"/></g>`;
    case"service":return`<g transform="translate(${x},${y})" ${s}><circle cx="8" cy="8" r="2.4"/><path d="M8 1.5v2.2M8 12.3v2.2M1.5 8h2.2M12.3 8h2.2M3.4 3.4l1.6 1.6M11 11l1.6 1.6M3.4 12.6L5 11M11 5l1.6-1.6"/></g>`;
    case"manual":return`<g transform="translate(${x},${y})" ${s}><path d="M2 9V6.5a1.2 1.2 0 012.4 0V9M4.4 7V3.5a1.2 1.2 0 012.4 0V8M6.8 7.5V3a1.2 1.2 0 012.4 0v5M9.2 7.5V4.5a1.2 1.2 0 012.4 0v5.5c0 2.8-2 4.5-4.6 4.5C4.6 14.5 2 12.5 2 9z"/></g>`;
    case"script":return`<g transform="translate(${x},${y})" ${s}><path d="M4 1.5h8.5c-1.5 1.5-1.5 3 0 4.5s1.5 3 0 4.5S11 13.5 12.5 15H4c1.5-1.5 1.5-3 0-4.5s-1.5-3 0-4.5S5.5 3 4 1.5zM5.5 5h4.5M6 8h4.5M6.5 11h4.5"/></g>`;
    case"send":return`<g transform="translate(${x},${y})"><rect x="1" y="3.5" width="14" height="9.5" rx="1" fill="${c}"/><path d="M1.5 4l6.5 5 6.5-5" fill="none" stroke="#fff" stroke-width="1.2"/></g>`;
    case"receive":return`<g transform="translate(${x},${y})" ${s}><rect x="1" y="3.5" width="14" height="9.5" rx="1"/><path d="M1.5 4l6.5 5 6.5-5"/></g>`;
    case"rule":return`<g transform="translate(${x},${y})" ${s}><rect x="1.5" y="2.5" width="13" height="11" rx="1"/><path d="M1.5 6h13M5.5 6v7.5"/></g>`;
  }return"";
}
function prEvMarker(sub,cx,cy,c,filled){
  const s=`fill="none" stroke="${filled?"#fff":c}" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"`,f=filled?c:"none";
  switch(sub){
    case"message":return`<g transform="translate(${cx-8},${cy-6})"><rect x="0" y="0" width="16" height="12" rx="1" fill="${f}" stroke="${c}" stroke-width="1.4"/><path d="M0.5 0.8L8 6.5l7.5-5.7" fill="none" stroke="${filled?"#fff":c}" stroke-width="1.3"/></g>`;
    case"timer":return`<g ${s}><circle cx="${cx}" cy="${cy}" r="9"/><path d="M${cx} ${cy-5.5}V${cy}l3.5 2.5"/></g>`;
    case"signal":return`<path d="M${cx} ${cy-8}l8 13.5h-16z" fill="${f}" stroke="${c}" stroke-width="1.4" stroke-linejoin="round"/>`;
    case"conditional":return`<g ${s}><rect x="${cx-6}" y="${cy-8}" width="12" height="16" rx="1"/><path d="M${cx-3.5} ${cy-4}h7M${cx-3.5} ${cy}h7M${cx-3.5} ${cy+4}h7"/></g>`;
    case"error":return`<path d="M${cx-7} ${cy+7}l3.5-12 4 7 3.5-9-2.5 13-4-7z" fill="${f}" stroke="${c}" stroke-width="1.3" stroke-linejoin="round"/>`;
    case"terminate":return`<circle cx="${cx}" cy="${cy}" r="9" fill="${c}"/>`;
  }return"";
}
function prLabel(lines,cx,y,fs,anchor,color,weight){return`<text x="${cx}" y="${y}" font-size="${fs}" text-anchor="${anchor||"middle"}" fill="${color||PR_C.ink}"${weight?` font-weight="${weight}"`:""}>`+lines.map((l,i)=>`<tspan x="${cx}" dy="${i?fs*1.22:0}">${prX(l)}</tspan>`).join("")+"</text>"}
function prShape(e,o){
  o=o||{};if(e.t.indexOf("_")>0)return prShapeX(e,o);const x=e.x,y=e.y,w=e.w,h=e.h,cx=x+w/2,cy=y+h/2,err=o.err?` data-err="1"`:"";let g="";
  if(prIsEv(e.t)){
    const c=PR_C[e.t],F=PR_C[e.t+"F"],r=w/2;
    g+=`<circle cx="${cx}" cy="${cy}" r="${r}" fill="${F}" stroke="${c}" stroke-width="${e.t==="end"?3.5:e.t==="start"?2:1.6}"/>`;
    if(e.t==="inter")g+=`<circle cx="${cx}" cy="${cy}" r="${r-4}" fill="none" stroke="${c}" stroke-width="1.4"/>`;
    g+=prEvMarker(e.sub,cx,cy,c,e.t==="end"||(e.t==="inter"&&o.throwing));
    if(e.name)g+=prLabel(prWrap(e.name,130,12),cx,y+h+15,12);
  }else if(prIsGw(e.t)){
    const c=PR_C.gw;g+=`<path d="M${cx} ${y}L${x+w} ${cy}L${cx} ${y+h}L${x} ${cy}Z" fill="${PR_C.gwF}" stroke="${c}" stroke-width="1.8" stroke-linejoin="round"/>`;
    if(e.t==="xor")g+=`<path d="M${cx-8} ${cy-8}l16 16M${cx+8} ${cy-8}l-16 16" stroke="${c}" stroke-width="3.2" stroke-linecap="round"/>`;
    if(e.t==="and")g+=`<path d="M${cx} ${cy-10}v20M${cx-10} ${cy}h20" stroke="${c}" stroke-width="3.2" stroke-linecap="round"/>`;
    if(e.t==="or")g+=`<circle cx="${cx}" cy="${cy}" r="10" fill="none" stroke="${c}" stroke-width="2.6"/>`;
    if(e.t==="evt")g+=`<circle cx="${cx}" cy="${cy}" r="12" fill="none" stroke="${c}" stroke-width="1.2"/><circle cx="${cx}" cy="${cy}" r="9.5" fill="none" stroke="${c}" stroke-width="1.2"/><path d="M${cx} ${cy-6}l5.7 4.1-2.2 6.7h-7l-2.2-6.7z" fill="none" stroke="${c}" stroke-width="1.3" stroke-linejoin="round"/>`;
    if(e.name)g+=prLabel(prWrap(e.name,140,12),cx,y+h+15,12);
  }else if(prIsAct(e.t)){
    g+=`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="12" fill="${PR_C.fill}" stroke="${PR_C.line}" stroke-width="${e.t==="sub"?1.8:1.5}"/>`;
    g+=prIcon(e.sub,x+7,y+6,PR_C.line);
    if(e.t==="sub")g+=`<rect x="${cx-7}" y="${y+h-16}" width="14" height="14" rx="2" fill="#fff" stroke="${PR_C.line}" stroke-width="1.2"/><path d="M${cx} ${y+h-13}v8M${cx-4} ${y+h-9}h8" stroke="${PR_C.line}" stroke-width="1.3"/>`;
    const lines=prWrap(e.name,w-16,12.5).slice(0,5),lh=12.5*1.22,ty=cy-(lines.length-1)*lh/2+4.3;
    g+=prLabel(lines,cx,ty,12.5);
    if(o.num)g+=`<g><rect x="${x+w-26}" y="${y-9}" width="${String(o.num).length*7+14}" height="18" rx="9" fill="${PR_C.num}"/><text x="${x+w-19+String(o.num).length*3.5}" y="${y+4}" font-size="11" font-weight="700" fill="#fff" text-anchor="middle">${o.num}</text></g>`;
  }else if(e.t==="data"){
    g+=`<path d="M${x} ${y}h${w-12}l12 12v${h-12}h-${w}z" fill="#fff" stroke="${PR_C.data}" stroke-width="1.5" stroke-linejoin="round"/><path d="M${x+w-12} ${y}v12h12" fill="none" stroke="${PR_C.data}" stroke-width="1.3"/>`;
    if(e.name)g+=prLabel(prWrap(e.name,120,11.5),cx,y+h+14,11.5,null,"#5B6472");
  }else if(e.t==="store"){
    g+=`<path d="M${x} ${y+8}v${h-16}c0 10 ${w} 10 ${w} 0v-${h-16}" fill="#fff" stroke="${PR_C.data}" stroke-width="1.5"/><ellipse cx="${cx}" cy="${y+8}" rx="${w/2}" ry="8" fill="#fff" stroke="${PR_C.data}" stroke-width="1.5"/><path d="M${x} ${y+14}c0 10 ${w} 10 ${w} 0" fill="none" stroke="${PR_C.data}" stroke-width="1.2"/>`;
    if(e.name)g+=prLabel(prWrap(e.name,120,11.5),cx,y+h+14,11.5,null,"#5B6472");
  }else if(e.t==="note"){
    const lines=prWrap(e.name||"",w-14,12);const hh=Math.max(h,lines.length*14.6+12);
    g+=`<path d="M${x+12} ${y}H${x}V${y+hh}H${x+12}" fill="none" stroke="${PR_C.note}" stroke-width="1.5"/><rect x="${x}" y="${y}" width="${w}" height="${hh}" fill="transparent"/>`;
    g+=prLabel(lines,x+8,y+18,12,"start","#5D5A55");
  }
  return`<g class="pr-el" data-id="${e.id}"${err}>${g}${prBadges(e)}</g>`;
}
function prPoolSvg(p,o){
  const L=prLaneRects(p),one=p.lanes.length===1&&!p.lanes[0].name;let g=`<rect x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" fill="${PR_C.poolF}" stroke="${PR_C.pool}" stroke-width="1.5"/>`;
  g+=`<rect x="${p.x}" y="${p.y}" width="${PR_HEAD}" height="${p.h}" fill="${PR_C.head}" stroke="${PR_C.pool}" stroke-width="1.5"/>`;
  const vt=(s,x,y,h,b)=>{const lines=prWrap(s,h-16,12.5).slice(0,2);return`<text transform="translate(${x},${y+h/2}) rotate(-90)" font-size="12.5" font-weight="${b?650:500}" text-anchor="middle" fill="${PR_C.ink}">${lines.map((l,i)=>`<tspan x="0" dy="${i?15:lines.length>1?-3:4}">${prX(l)}</tspan>`).join("")}</text>`};
  g+=vt(p.name||"",p.x+PR_HEAD/2,p.y,p.h,1);
  if(!one)L.forEach((l,i)=>{g+=`<rect x="${l.x}" y="${l.y}" width="${PR_HEAD}" height="${l.h}" fill="#F7F5F1" stroke="${PR_C.pool}" stroke-width="1"/>`;if(i)g+=`<path d="M${l.x} ${l.y}H${p.x+p.w}" stroke="${PR_C.pool}" stroke-width="1"/>`;g+=`<g class="pr-lane" data-pool="${p.id}" data-lane="${l.id}">${vt(l.name||"Дорожка",l.x+PR_HEAD/2,l.y,l.h)}<rect x="${l.x}" y="${l.y}" width="${PR_HEAD}" height="${l.h}" fill="transparent"/></g>`});
  return`<g class="pr-el pr-pool" data-id="${p.id}">${g}</g>`;
}
function prFlowSvg(m,f,o){
  const a=m.els.find(e=>e.id===f.from),b=m.els.find(e=>e.id===f.to);if(!a||!b)return"";
  const pts=prRoute(a,b,f);o=o||{};const c=o.sel?PR_C.sel:"#4A4744";let g="";
  if(f.t==="seq"){g+=`<path d="${prPath(pts)}" fill="none" stroke="${c}" stroke-width="1.6" stroke-linejoin="round" marker-end="url(#prArr${o.sel?"S":""})"/>`;
    if(prIsGw(a.t)&&a.t!=="and"&&f.def)g+=`<path d="M${pts[0][0]+4} ${pts[0][1]-5}l6 10" stroke="${c}" stroke-width="1.6"/>`}
  else if(f.t==="msg")g+=`<path d="${prPath(pts)}" fill="none" stroke="${c}" stroke-width="1.4" stroke-dasharray="7 5" marker-start="url(#prMsgS)" marker-end="url(#prMsgE)"/>`;
  else g+=`<path d="${prPath(pts)}" fill="none" stroke="${o.sel?c:"#8D8784"}" stroke-width="1.3" stroke-dasharray="2 4" stroke-linecap="round"${(b.t==="data"||b.t==="store")&&prIsAct(a.t)?' marker-end="url(#prAsc)"':""}/>`;
  if(f.name){let mp=prMid(pts);const lines=prWrap(f.name,130,11.5),w=Math.max(...lines.map(l=>prTW(l,11.5)))+10,hh=lines.length*14+4;
    /* «Да» / «Нет» у развилки — у начала прямой стрелки или у конца последнего отрезка, подальше от подписи шлюза */
    if(prIsGw(a.t)&&lines.length===1){const n=pts.length;if(n===2&&Math.abs(pts[0][1]-pts[1][1])<2)mp=[pts[0][0]+w/2+8,pts[0][1]];
      else if(n>2&&Math.abs(pts[n-1][1]-pts[n-2][1])<2&&Math.abs(pts[n-1][0]-pts[n-2][0])>w+20)mp=[pts[n-1][0]-w/2-12,pts[n-1][1]]}
    g+=`<rect x="${mp[0]-w/2}" y="${mp[1]-hh-3}" width="${w}" height="${hh}" rx="4" fill="#fff" opacity=".9"/>`+prLabel(lines,mp[0],mp[1]-hh+8,11.5,null,"#4A4744")}
  if(o.hit)g+=`<path class="pr-hit" d="${prPath(pts)}" fill="none" stroke="transparent" stroke-width="14"/>`;
  return`<g class="pr-fl" data-fid="${f.id}">${g}</g>`;
}
const PR_DEFS=`<defs><marker id="prArr" viewBox="0 0 10 10" refX="9.2" refY="5" markerWidth="9" markerHeight="9" orient="auto-start-reverse"><path d="M0 0.8L10 5 0 9.2z" fill="#4A4744"/></marker><marker id="prArrS" viewBox="0 0 10 10" refX="9.2" refY="5" markerWidth="9" markerHeight="9" orient="auto-start-reverse"><path d="M0 0.8L10 5 0 9.2z" fill="${PR_C.sel}"/></marker><marker id="prMsgE" viewBox="0 0 10 10" refX="9.5" refY="5" markerWidth="10" markerHeight="10" orient="auto"><path d="M0.8 0.8L9.5 5 0.8 9.2z" fill="#fff" stroke="#4A4744" stroke-width="1"/></marker><marker id="prMsgS" viewBox="0 0 10 10" refX="1" refY="5" markerWidth="8" markerHeight="8" orient="auto"><circle cx="5" cy="5" r="3.6" fill="#fff" stroke="#4A4744" stroke-width="1"/></marker><marker id="prAsc" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" orient="auto"><path d="M0.5 0.5L9 5 0.5 9.5" fill="none" stroke="#8D8784" stroke-width="1.2"/></marker></defs>`;
/* весь рисунок; o = {sel:Set, selFlow, nums:{id:n}, errs:Set, hit} */
function prRenderSvg(m,o){
  o=o||{};let s="";prCurNt=prNt(m);prCurM=m;
  m.els.filter(e=>e.t==="pool").forEach(p=>s+=prPoolSvg(p,o));
  m.flows.forEach(f=>s+=prFlowSvg(m,f,{sel:o.selFlow===f.id,hit:o.hit}));
  m.els.filter(e=>e.t!=="pool").forEach(e=>s+=prShape(e,{num:o.nums&&o.nums[e.id],err:o.errs&&o.errs.has(e.id),throwing:e.t==="inter"&&m.flows.some(f=>f.from===e.id&&f.t==="msg")}));
  return s;
}
function prBBox(m){
  if(!m.els.length)return{x:0,y:0,w:400,h:300};let x1=1e9,y1=1e9,x2=-1e9,y2=-1e9;prCurNt=prNt(m);prCurM=m;
  m.els.forEach(e=>{if(e.t==="i0_fn"){const I=e.icom||{};if(I.i)x1=Math.min(x1,e.x-90);if(I.o)x2=Math.max(x2,e.x+e.w+90);if(I.c)y1=Math.min(y1,e.y-66);if(I.m)y2=Math.max(y2,e.y+e.h+66)}});
  m.els.forEach(e=>{const lab=(prIsEv(e.t)||prIsGw(e.t)||e.t==="data"||e.t==="store")&&e.name?34:0;x1=Math.min(x1,e.x-(lab?40:0));y1=Math.min(y1,e.y);x2=Math.max(x2,e.x+e.w+(lab?40:0));y2=Math.max(y2,e.y+e.h+lab)});
  m.flows.forEach(f=>{const a=m.els.find(e=>e.id===f.from),b=m.els.find(e=>e.id===f.to);if(a&&b)prRoute(a,b,f).forEach(p=>{x1=Math.min(x1,p[0]);y1=Math.min(y1,p[1]);x2=Math.max(x2,p[0]);y2=Math.max(y2,p[1])})});
  return{x:x1,y:y1,w:x2-x1,h:y2-y1};
}
function prStandalone(m,title,nums){
  const b=prBBox(m),pad=30,W=Math.ceil(b.w+pad*2),H=Math.ceil(b.h+pad*2+(title?34:0));
  return`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="${b.x-pad} ${b.y-pad-(title?34:0)} ${W} ${H}" font-family="Golos Text, Arial, sans-serif"><rect x="${b.x-pad}" y="${b.y-pad-(title?34:0)}" width="${W}" height="${H}" fill="#fff"/>${PR_DEFS}${title?`<text x="${b.x}" y="${b.y-pad+2}" font-size="17" font-weight="650" fill="#2B2926">${prX(title)}</text>`:""}${prRenderSvg(m,{nums})}</svg>`;
}

/* ---------- нумерация шагов (обход от начальных событий) ---------- */
function prNumbers(m){
  const out={},seen=new Set();let n=0;const nodes=m.els.filter(e=>prIsNode(e.t)),byId=Object.fromEntries(nodes.map(e=>[e.id,e]));
  const nexts=id=>m.flows.filter(f=>f.t==="seq"&&f.from===id).map(f=>byId[f.to]).filter(Boolean).sort((a,b)=>a.y-b.y||a.x-b.x);
  const starts=nodes.filter(e=>prIsStart(m,e)).sort((a,b)=>a.y-b.y||a.x-b.x);
  const q=[...starts];nodes.filter(e=>!m.flows.some(f=>f.t==="seq"&&f.to===e.id)&&!prIsStart(m,e)).sort((a,b)=>a.x-b.x).forEach(e=>q.push(e));
  while(q.length){const e=q.shift();if(seen.has(e.id))continue;seen.add(e.id);if(prIsAct(e.t))out[e.id]=++n;nexts(e.id).forEach(x=>{if(!seen.has(x.id))q.push(x)})}
  nodes.filter(e=>prIsAct(e.t)&&!out[e.id]).sort((a,b)=>a.x-b.x).forEach(e=>out[e.id]=++n);
  return out;
}

/* ---------- проверка схемы ---------- */
function prValidate(m){
  if(prNt(m)!=="bpmn")return prValidateX(m);
  const R=[],add=(lvl,msg,ids,tip,fix)=>R.push({lvl,msg,ids:ids||[],tip:tip||"",fix:fix||null});
  const nodes=m.els.filter(e=>prIsNode(e.t)),pools=m.els.filter(e=>e.t==="pool");
  const inc=id=>m.flows.filter(f=>f.t==="seq"&&f.to===id),out=id=>m.flows.filter(f=>f.t==="seq"&&f.from===id);
  const nm=e=>e.name?`«${e.name}»`:PR_T[e.t].toLowerCase();
  if(!nodes.length){add("info","Схема пуста — добавьте начальное событие и первый шаг (Tab после выделения добавляет следующий шаг).");return R}
  /* шаг, вытащенный за край пула, но связанный с его шагами, — всё равно часть этого пула: одно понятное замечание вместо ложных ошибок */
  const own=new Map();nodes.forEach(e=>own.set(e.id,pools.length?prPoolOf(m,e):null));
  if(pools.length){let ch=true;while(ch){ch=false;m.flows.forEach(f=>{if(f.t!=="seq"||!own.has(f.from)||!own.has(f.to))return;const a=own.get(f.from),b=own.get(f.to);if(!a&&b){own.set(f.from,b);ch=true}else if(a&&!b){own.set(f.to,a);ch=true}})}}
  const stray=new Set(nodes.filter(e=>pools.length&&!prPoolOf(m,e)&&own.get(e.id)).map(e=>e.id));
  stray.forEach(id=>{const e=nodes.find(x=>x.id===id),p=own.get(id);add("warn",`${prIsAct(e.t)?"Шаг":"Элемент"} ${nm(e)} стоит за пределами пула${(n=>n?` «${n}»`:"")(p.name||(p.lanes.length===1?p.lanes[0].name:""))}.`,[id],"Перетащите его внутрь пула, в дорожку исполнителя — или нажмите «Поставить в пул».",{k:"pool",id,pool:p.id})});
  const groups=pools.length?pools.map(p=>({p,els:nodes.filter(e=>own.get(e.id)===p)})).concat([{p:null,els:nodes.filter(e=>!own.get(e.id))}]).filter(g=>g.els.length):[{p:null,els:nodes}];
  groups.forEach(g=>{const w=g.p?` в пуле «${g.p.name||"без названия"}»`:"";
    if(!g.els.some(e=>e.t==="start"))add("err","Нет начального события"+w+".",g.els.slice(0,1).map(e=>e.id),"С чего начинается процесс? Добавьте кружок «Начало».");
    if(!g.els.some(e=>e.t==="end"))add("err","Нет конечного события"+w+".",g.els.slice(-1).map(e=>e.id),"Чем заканчивается процесс? Добавьте жирный кружок «Конец».")});
  nodes.forEach(e=>{const i=inc(e.id),o=out(e.id),mi=m.flows.some(f=>f.t==="msg"&&f.to===e.id);
    if(e.t==="start"&&i.length)add("err",`В начальное событие ${nm(e)} входит поток — так нельзя.`,[e.id],"Начальное событие только запускает процесс. Используйте промежуточное событие.");
    if(e.t==="end"&&o.length)add("err",`Из конечного события ${nm(e)} выходит поток.`,[e.id],"После конца процесса шагов быть не может.");
    if(e.t!=="start"&&!i.length&&!mi&&!(e.t==="inter"&&e.sub))add("warn",`В ${prIsAct(e.t)?"шаг":"элемент"} ${nm(e)} ничего не входит — до него не дойти.`,[e.id],"Соедините его с предыдущим шагом.");
    if(e.t!=="end"&&!o.length)add("warn",`Из ${prIsAct(e.t)?"шага":"элемента"} ${nm(e)} ничего не выходит — процесс обрывается.`,[e.id],"Соедините со следующим шагом или с конечным событием.");
    if(prIsAct(e.t)&&o.length>1)add("info",`Из шага ${nm(e)} выходят ${o.length} стрелки — по BPMN это запуск всех веток сразу (параллельно).`,[e.id],"Если дальше выбор «или — или», поставьте после шага развилку (×). Если всё выполняется одновременно — всё верно.");
    if(prIsAct(e.t)&&!String(e.name||"").trim())add("warn","Задача без названия.",[e.id],"Назовите шаг глаголом: «Проверить заявку», «Провести документ».");
    if(prIsGw(e.t)){
      if(o.length>1&&(e.t==="xor"||e.t==="or")&&o.some(f=>!String(f.name||"").trim()&&!f.def))add("warn",`У развилки ${nm(e)} не подписаны условия на выходах.`,[e.id,...o.filter(f=>!f.name).map(f=>f.id)],"Подпишите стрелки: «Да» / «Нет», «Сумма > 100 000».");
      if(o.length<=1&&i.length<=1&&(o.length+i.length)>0)add("info",`Шлюз ${nm(e)} ничего не разветвляет и не собирает — возможно, он лишний.`,[e.id]);
      if(e.t==="xor"&&o.length>1&&!e.name)add("info","Развилке полезно дать вопрос в названии: «Товар есть на складе?».",[e.id])}
    if(pools.some(p=>p.lanes.length>1||p.lanes[0].name)&&prIsAct(e.t)&&!prLaneOf(m,e)&&!stray.has(e.id))add("warn",`Шаг ${nm(e)} вне дорожек — непонятно, кто его выполняет.`,[e.id],"Перетащите шаг в дорожку нужного исполнителя.")});
  m.flows.forEach(f=>{const a=m.els.find(e=>e.id===f.from),b=m.els.find(e=>e.id===f.to);if(!a||!b)return;
    if(f.t==="seq"&&pools.length&&own.has(a.id)&&own.has(b.id)&&own.get(a.id)!==own.get(b.id))add("err","Обычный поток соединяет разные пулы.",[f.id],"Между участниками используют поток сообщений (пунктир) — выделите связь и смените тип.");
    if(f.t==="msg"&&prPoolOf(m,a)&&prPoolOf(m,a)===prPoolOf(m,b))add("err","Поток сообщений внутри одного пула.",[f.id],"Внутри пула шаги соединяют обычным потоком.")});
  /* достижимость от начала */
  const reach=new Set(),st=nodes.filter(e=>e.t==="start").map(e=>e.id);while(st.length){const id=st.pop();if(reach.has(id))continue;reach.add(id);out(id).forEach(f=>st.push(f.to));m.flows.filter(f=>f.t==="msg"&&f.from===id).forEach(f=>st.push(f.to))}
  if(nodes.some(e=>e.t==="start"))nodes.filter(e=>!reach.has(e.id)&&e.t!=="start"&&inc(e.id).length).forEach(e=>add("warn",`До ${nm(e)} нельзя дойти от начала процесса.`,[e.id]));
  const seen=new Set();return R.filter(r=>{const k=r.msg+r.ids.join();if(seen.has(k))return false;seen.add(k);return true});
}

/* ---------- автораскладка: слева направо, по дорожкам ---------- */
function prLayout(m){
  if(prNt(m)!=="bpmn"){prLayoutX(m);return}
  const nodes=m.els.filter(e=>prIsNode(e.t));if(!nodes.length)return;
  const byId=Object.fromEntries(nodes.map(e=>[e.id,e])),outs={};nodes.forEach(e=>outs[e.id]=[]);
  m.flows.filter(f=>f.t==="seq"&&byId[f.from]&&byId[f.to]).forEach(f=>outs[f.from].push(f.to));
  /* убираем обратные рёбра обходом в глубину */
  const state={},fwd={};nodes.forEach(e=>fwd[e.id]=[]);
  const order=nodes.slice().sort((a,b)=>(a.t==="start"?0:1)-(b.t==="start"?0:1)||a.x-b.x);
  const dfs=id=>{state[id]=1;outs[id].forEach(t=>{if(state[t]===1)return;fwd[id].push(t);if(!state[t])dfs(t)});state[id]=2};
  order.forEach(e=>{if(!state[e.id])dfs(e.id)});
  /* ранги — самый длинный путь */
  const rank={},indeg={};nodes.forEach(e=>{indeg[e.id]=0;rank[e.id]=0});Object.values(fwd).forEach(a=>a.forEach(t=>indeg[t]++));
  const q=nodes.filter(e=>!indeg[e.id]).map(e=>e.id);while(q.length){const id=q.shift();fwd[id].forEach(t=>{rank[t]=Math.max(rank[t],rank[id]+1);if(!--indeg[t])q.push(t)})}
  const pools=m.els.filter(e=>e.t==="pool"),laneOf={},poolOf={};nodes.forEach(e=>{const p=prPoolOf(m,e);poolOf[e.id]=p;const l=p&&prLaneOf(m,e);laneOf[e.id]=l?l.id:(p?p.lanes[0].id:"")});
  const COL=150,GAP=110;
  const doGroup=(list,x0,laneRects,y0)=>{
    const maxR=Math.max(0,...list.map(e=>rank[e.id]));const cells={};
    list.slice().sort((a,b)=>a.y-b.y).forEach(e=>{const k=rank[e.id]+"|"+laneOf[e.id];(cells[k]=cells[k]||[]).push(e)});
    const need={};Object.entries(cells).forEach(([k,a])=>{const ln=k.split("|")[1];need[ln]=Math.max(need[ln]||0,a.length)});
    if(laneRects){const p=poolOf[list[0].id];p.lanes.forEach(l=>{l.h=Math.max(l.h,(need[l.id]||1)*GAP+60)});p.h=p.lanes.reduce((s,l)=>s+l.h,0);p.w=Math.max(p.w,PR_HEAD*2+60+(maxR+1)*COL);laneRects=prLaneRects(p)}
    Object.entries(cells).forEach(([k,a])=>{const [r,ln]=k.split("|");const lr=laneRects&&laneRects.find(l=>l.id===ln);
      const cy=lr?lr.y+lr.h/2:y0;a.forEach((e,i)=>{const yy=cy+(i-(a.length-1)/2)*GAP;e.x=Math.round(x0+(+r)*COL+(COL-e.w)/2-COL/2+60);e.y=Math.round(yy-e.h/2)})})};
  pools.forEach(p=>{const list=nodes.filter(e=>poolOf[e.id]===p);if(list.length)doGroup(list,p.x+PR_HEAD*2+10,prLaneRects(p))});
  /* ветка держит свою строку: шаг с одним входом из обычного шага встаёт на его высоту, если место свободно */
  const inF={};nodes.forEach(e=>inF[e.id]=[]);Object.entries(fwd).forEach(([a,l])=>l.forEach(t=>inF[t].push(a)));
  nodes.slice().sort((a,b)=>rank[a.id]-rank[b.id]).forEach(e=>{if(inF[e.id].length!==1)return;const pr=byId[inF[e.id][0]];if(!pr||fwd[pr.id].length!==1||laneOf[pr.id]!==laneOf[e.id])return;
    const y=Math.round(prCy(pr)-e.h/2);if(Math.abs(y-e.y)<2)return;
    if(nodes.some(o=>o!==e&&rank[o.id]===rank[e.id]&&laneOf[o.id]===laneOf[e.id]&&!(y+e.h+20<o.y||o.y+o.h+20<y)))return;e.y=y});
  const free=nodes.filter(e=>!poolOf[e.id]);
  if(free.length){const y0=pools.length?Math.max(...pools.map(p=>p.y+p.h))+140:200;doGroup(free,60,null,y0)}
  /* пулы друг под другом */
  let y=pools.length?pools[0].y:0;pools.sort((a,b)=>a.y-b.y).forEach(p=>{const dy=y-p.y;if(dy){nodes.filter(e=>poolOf[e.id]===p).forEach(e=>e.y+=dy);p.y=y}y+=p.h+60});
  /* данные и комментарии — рядом со связанными шагами */
  m.els.filter(e=>e.t==="data"||e.t==="store"||e.t==="note").forEach(e=>{const f=m.flows.find(f=>f.from===e.id||f.to===e.id);if(!f)return;const o=m.els.find(x=>x.id===(f.from===e.id?f.to:f.from));if(!o)return;e.x=Math.round(prCx(o)-e.w/2+(e.t==="note"?40:0));e.y=Math.round(o.y-e.h-34)});
}

/* ---------- построение схемы из описания (шаблоны; дальше — текстовое поле) ---------- */
/* spec: {pool, lanes:[...], steps:[{id,t,name,lane,sub}], links:[[from,to,label]], data:[{id,t,name,link:[stepId,"in"|"out"]}]} */
function prBuild(spec){
  const m=prEmpty();let pool=null;if(spec.nt&&spec.nt!=="bpmn")m.nt=spec.nt;
  if(spec.lanes&&spec.lanes.length){pool=prPool(40,40,spec.pool||"",spec.lanes);pool.lanes.forEach(l=>l.h=140);pool.h=pool.lanes.length*140;pool.w=200+spec.steps.length*150;if(spec.rates)pool.lanes.forEach((l,i)=>{if(spec.rates[i])l.rate=spec.rates[i]});m.els.push(pool)}
  const laneY=n=>{if(!pool)return 200;const i=Math.max(0,spec.lanes.indexOf(n));return pool.y+i*140+70};
  const ids={};spec.steps.forEach((s,i)=>{const e=prNew(s.t||"task",100+i*150,laneY(s.lane),{name:s.name||"",sub:s.sub||""});if(s.dur)e.dur=s.dur;if(s.wait)e.wait=s.wait;if(s.doc)e.doc=s.doc;if(s.icom)e.icom=s.icom;if(s.obj)e.obj=s.obj;ids[s.id]=e.id;m.els.push(e)});
  (spec.links||[]).forEach(([a,b,l,def,p])=>{if(ids[a]&&ids[b]){const f={id:prId("fl"),t:"seq",from:ids[a],to:ids[b],name:l||"",def:!!def};if(p!=null)f.p=p;m.flows.push(f)}});
  (spec.data||[]).forEach(d=>{const e=prNew(d.t||"data",0,0,{name:d.name});m.els.push(e);if(d.link&&ids[d.link[0]])m.flows.push({id:prId("fl"),t:"assoc",from:d.link[1]==="in"?e.id:ids[d.link[0]],to:d.link[1]==="in"?ids[d.link[0]]:e.id,name:""})});
  prLayout(m);return m;
}
const PR_TPL=[
  {k:"o2c",n:"Продажа: заказ → отгрузка → оплата",d:"Типовой цикл продаж в 1С:УТ / ERP",spec:{pool:"Продажи",lanes:["Менеджер по продажам","Склад","Бухгалтерия"],rates:[900,600,1000],steps:[
    {id:"s",t:"start",name:"Запрос клиента",lane:"Менеджер по продажам",sub:"message"},{id:"a",name:"Оформить заказ клиента",lane:"Менеджер по продажам",sub:"user",dur:15,doc:"Документ «Заказ клиента»: контрагент, номенклатура, цены, условия оплаты."},{id:"g",t:"xor",name:"Товар в наличии?",lane:"Склад"},
    {id:"b",name:"Зарезервировать товар",lane:"Склад",sub:"service",dur:1},{id:"c",name:"Создать заказ поставщику",lane:"Менеджер по продажам",sub:"user",dur:20,wait:2880},{id:"d",name:"Выставить счёт на оплату",lane:"Бухгалтерия",sub:"user",dur:10,doc:"Печатная форма «Счёт на оплату» отправляется клиенту по почте."},
    {id:"w",t:"inter",name:"Оплата получена",lane:"Бухгалтерия",sub:"message",wait:1440},{id:"e",name:"Собрать и отгрузить",lane:"Склад",sub:"manual",dur:40,wait:120},{id:"f",name:"Провести реализацию",lane:"Бухгалтерия",sub:"user",dur:10},{id:"z",t:"end",name:"Заказ выполнен",lane:"Бухгалтерия"}],
    links:[["s","a"],["a","g"],["g","b","Да",false,80],["g","c","Нет",false,20],["c","b"],["b","d"],["d","w"],["w","e"],["e","f"],["f","z"]],data:[{id:"o",name:"Заказ клиента",link:["a","out"]}]}},
  {k:"p2p",n:"Закупка у поставщика",d:"Заявка, согласование, поступление",spec:{pool:"Закупки",lanes:["Инициатор","Руководитель","Закупщик","Склад"],steps:[
    {id:"s",t:"start",name:"Нужны товары",lane:"Инициатор"},{id:"a",name:"Создать заявку на закупку",lane:"Инициатор",sub:"user"},{id:"b",name:"Согласовать заявку",lane:"Руководитель",sub:"user"},{id:"g",t:"xor",name:"Согласовано?",lane:"Руководитель"},
    {id:"r",t:"end",name:"Заявка отклонена",lane:"Инициатор"},{id:"c",name:"Выбрать поставщика и оформить заказ",lane:"Закупщик",sub:"user"},{id:"d",name:"Принять товар и оформить поступление",lane:"Склад",sub:"user"},{id:"z",t:"end",name:"Товар на складе",lane:"Склад"}],
    links:[["s","a"],["a","b"],["b","g"],["g","c","Да"],["g","r","Нет"],["c","d"],["d","z"]]}},
  {k:"contract",n:"Согласование договора",d:"Юрист, финансы, руководитель — параллельно",spec:{pool:"Договорная работа",lanes:["Менеджер","Юрист","Финансист","Руководитель"],steps:[
    {id:"s",t:"start",name:"Договор подготовлен",lane:"Менеджер"},{id:"a",name:"Отправить на согласование",lane:"Менеджер",sub:"send"},{id:"p",t:"and",lane:"Менеджер"},{id:"b",name:"Юридическая проверка",lane:"Юрист",sub:"user"},{id:"c",name:"Финансовая проверка",lane:"Финансист",sub:"user"},
    {id:"j",t:"and",lane:"Руководитель"},{id:"d",name:"Подписать договор",lane:"Руководитель",sub:"user"},{id:"z",t:"end",name:"Договор подписан",lane:"Руководитель"}],
    links:[["s","a"],["a","p"],["p","b"],["p","c"],["b","j"],["c","j"],["j","d"],["d","z"]]}},
  {k:"hire",n:"Приём сотрудника",d:"Кадры и расчёт зарплаты (ЗУП)",spec:{pool:"Персонал",lanes:["Руководитель","Кадровая служба","Бухгалтерия","ИТ"],steps:[
    {id:"s",t:"start",name:"Кандидат принят",lane:"Руководитель"},{id:"a",name:"Подать заявку на приём",lane:"Руководитель",sub:"user"},{id:"b",name:"Оформить приказ о приёме",lane:"Кадровая служба",sub:"user"},
    {id:"p",t:"and",lane:"Кадровая служба"},{id:"c",name:"Завести в расчёт зарплаты",lane:"Бухгалтерия",sub:"user"},{id:"d",name:"Создать учётную запись и доступы",lane:"ИТ",sub:"service"},{id:"j",t:"and",lane:"Кадровая служба"},{id:"z",t:"end",name:"Сотрудник оформлен",lane:"Кадровая служба"}],
    links:[["s","a"],["a","b"],["b","p"],["p","c"],["p","d"],["c","j"],["d","j"],["j","z"]]}},
  {k:"close",n:"Закрытие месяца",d:"Регламентные операции в бухгалтерии",spec:{pool:"Бухгалтерия",lanes:["Бухгалтер","Главный бухгалтер"],steps:[
    {id:"s",t:"start",name:"Конец месяца",lane:"Бухгалтер",sub:"timer"},{id:"a",name:"Проверить первичные документы",lane:"Бухгалтер",sub:"user"},{id:"b",name:"Выполнить закрытие месяца",lane:"Бухгалтер",sub:"service"},{id:"c",name:"Проверить отчёты и экспресс-проверку",lane:"Главный бухгалтер",sub:"user"},
    {id:"g",t:"xor",name:"Есть ошибки?",lane:"Главный бухгалтер"},{id:"z",t:"end",name:"Период закрыт",lane:"Главный бухгалтер"}],
    links:[["s","a"],["a","b"],["b","c"],["c","g"],["g","a","Да"],["g","z","Нет"]]}},
  {k:"support",n:"Обработка обращения по 1С",d:"Заказчик → поддержка → разработчик",spec:{pool:"Сопровождение 1С",lanes:["Заказчик","Первая линия","Разработчик"],steps:[
    {id:"s",t:"start",name:"Возникла проблема",lane:"Заказчик"},{id:"a",name:"Создать обращение",lane:"Заказчик",sub:"user"},{id:"b",name:"Разобрать обращение",lane:"Первая линия",sub:"user"},{id:"g",t:"xor",name:"Нужна доработка?",lane:"Первая линия"},
    {id:"c",name:"Проконсультировать",lane:"Первая линия",sub:"user"},{id:"d",name:"Доработать конфигурацию",lane:"Разработчик",sub:"script"},{id:"e",name:"Проверить и принять",lane:"Заказчик",sub:"user"},{id:"z",t:"end",name:"Обращение закрыто",lane:"Заказчик"}],
    links:[["s","a"],["a","b"],["b","g"],["g","c","Нет"],["g","d","Да"],["c","e"],["d","e"],["e","z"]]}}
];

/* ---------- BPMN 2.0 XML: выгрузка ---------- */
const PR_XT={start:"startEvent",end:"endEvent",inter:"intermediateCatchEvent",sub:"subProcess",xor:"exclusiveGateway",and:"parallelGateway",or:"inclusiveGateway",evt:"eventBasedGateway"};
const PR_XTASK={"":"task",user:"userTask",service:"serviceTask",manual:"manualTask",script:"scriptTask",send:"sendTask",receive:"receiveTask",rule:"businessRuleTask"};
const PR_XEV={message:"messageEventDefinition",timer:"timerEventDefinition",signal:"signalEventDefinition",conditional:"conditionalEventDefinition",error:"errorEventDefinition",terminate:"terminateEventDefinition"};
function prToXml(m,title){
  const X=s=>prX(s).replace(/'/g,"&apos;"),pools=m.els.filter(e=>e.t==="pool"),ind="  ";
  const groups=pools.length?pools.map(p=>({p,pid:"Process_"+p.id})):[{p:null,pid:"Process_1"}];
  const ownerOf=e=>{const p=prPoolOf(m,e);return p?"Process_"+p.id:(pools.length?groups[0].pid:"Process_1")};
  let s=`<?xml version="1.0" encoding="UTF-8"?>\n<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" id="Definitions_1" targetNamespace="http://1c-ksu.ru/bpmn" exporter="1С-КСУ Процессы" exporterVersion="1.0">\n`;
  const collab=pools.length?"Collaboration_1":null;
  if(collab){s+=`${ind}<bpmn:collaboration id="${collab}">\n`;pools.forEach(p=>s+=`${ind}${ind}<bpmn:participant id="${p.id}" name="${X(p.name)}" processRef="Process_${p.id}" />\n`);
    m.flows.filter(f=>f.t==="msg").forEach(f=>s+=`${ind}${ind}<bpmn:messageFlow id="${f.id}"${f.name?` name="${X(f.name)}"`:""} sourceRef="${f.from}" targetRef="${f.to}" />\n`);s+=`${ind}</bpmn:collaboration>\n`}
  groups.forEach(g=>{
    const mine=m.els.filter(e=>e.t!=="pool"&&ownerOf(e)===g.pid);
    s+=`${ind}<bpmn:process id="${g.pid}"${g.p?"":` name="${X(title||"")}"`} isExecutable="false">\n`;
    if(g.p&&(g.p.lanes.length>1||g.p.lanes[0].name)){s+=`${ind}${ind}<bpmn:laneSet id="LaneSet_${g.p.id}">\n`;
      prLaneRects(g.p).forEach(l=>{s+=`${ind}${ind}${ind}<bpmn:lane id="${l.id}" name="${X(l.name)}">\n`;mine.filter(e=>prIsNode(e.t)&&(prLaneOf(m,e)||{}).id===l.id).forEach(e=>s+=`${ind}${ind}${ind}${ind}<bpmn:flowNodeRef>${e.id}</bpmn:flowNodeRef>\n`);s+=`${ind}${ind}${ind}</bpmn:lane>\n`});s+=`${ind}${ind}</bpmn:laneSet>\n`}
    mine.forEach(e=>{
      const inF=m.flows.filter(f=>f.t==="seq"&&f.to===e.id),outF=m.flows.filter(f=>f.t==="seq"&&f.from===e.id),nm=e.name?` name="${X(e.name)}"`:"";
      const doc=e.doc?`<bpmn:documentation>${X(e.doc)}</bpmn:documentation>`:"";
      if(prIsNode(e.t)){
        let tag=e.t==="task"?PR_XTASK[e.sub||""]:PR_XT[e.t];if(e.t==="inter"&&m.flows.some(f=>f.t==="msg"&&f.from===e.id))tag="intermediateThrowEvent";
        const defF=outF.find(f=>f.def);
        s+=`${ind}${ind}<bpmn:${tag} id="${e.id}"${nm}${defF?` default="${defF.id}"`:""}${e.t==="sub"?' triggeredByEvent="false"':""}>`;
        s+=doc;inF.forEach(f=>s+=`<bpmn:incoming>${f.id}</bpmn:incoming>`);outF.forEach(f=>s+=`<bpmn:outgoing>${f.id}</bpmn:outgoing>`);
        if(prIsAct(e.t)){m.flows.filter(f=>f.t==="assoc"&&f.to===e.id&&["data","store"].includes((m.els.find(x=>x.id===f.from)||{}).t)).forEach((f,i)=>{s+=`<bpmn:property id="Property_${f.id}" name="__targetRef_placeholder" /><bpmn:dataInputAssociation id="${f.id}"><bpmn:sourceRef>${f.from}</bpmn:sourceRef><bpmn:targetRef>Property_${f.id}</bpmn:targetRef></bpmn:dataInputAssociation>`});
          m.flows.filter(f=>f.t==="assoc"&&f.from===e.id&&["data","store"].includes((m.els.find(x=>x.id===f.to)||{}).t)).forEach(f=>s+=`<bpmn:dataOutputAssociation id="${f.id}"><bpmn:targetRef>${f.to}</bpmn:targetRef></bpmn:dataOutputAssociation>`)}
        if(prIsEv(e.t)&&PR_XEV[e.sub])s+=`<bpmn:${PR_XEV[e.sub]} id="Def_${e.id}" />`;
        s+=`</bpmn:${tag}>\n`;
      }else if(e.t==="data")s+=`${ind}${ind}<bpmn:dataObjectReference id="${e.id}"${nm} dataObjectRef="DataObject_${e.id}" />\n${ind}${ind}<bpmn:dataObject id="DataObject_${e.id}" />\n`;
      else if(e.t==="store")s+=`${ind}${ind}<bpmn:dataStoreReference id="${e.id}"${nm} />\n`;
      else if(e.t==="note")s+=`${ind}${ind}<bpmn:textAnnotation id="${e.id}"><bpmn:text>${X(e.name)}</bpmn:text></bpmn:textAnnotation>\n`;
    });
    m.flows.filter(f=>f.t==="seq").forEach(f=>{const a=m.els.find(e=>e.id===f.from);if(!a||ownerOf(a)!==g.pid)return;
      s+=`${ind}${ind}<bpmn:sequenceFlow id="${f.id}"${f.name?` name="${X(f.name)}"`:""} sourceRef="${f.from}" targetRef="${f.to}" />\n`});
    m.flows.filter(f=>f.t==="assoc").forEach(f=>{const a=m.els.find(e=>e.id===f.from),b=m.els.find(e=>e.id===f.to);if(!a||!b)return;
      if(["data","store"].includes(a.t)&&prIsAct(b.t)||["data","store"].includes(b.t)&&prIsAct(a.t))return;   // это ассоциации данных — уже внутри задач
      const own=a.t==="note"?b:a;if(ownerOf(own)!==g.pid)return;s+=`${ind}${ind}<bpmn:association id="${f.id}" sourceRef="${f.from}" targetRef="${f.to}" />\n`});
    s+=`${ind}</bpmn:process>\n`});
  /* диаграмма */
  s+=`${ind}<bpmndi:BPMNDiagram id="BPMNDiagram_1">\n${ind}${ind}<bpmndi:BPMNPlane id="BPMNPlane_1" bpmnElement="${collab||"Process_1"}">\n`;
  const B=(x,y,w,h)=>`<dc:Bounds x="${Math.round(x)}" y="${Math.round(y)}" width="${Math.round(w)}" height="${Math.round(h)}" />`;
  pools.forEach(p=>{s+=`${ind}${ind}${ind}<bpmndi:BPMNShape id="${p.id}_di" bpmnElement="${p.id}" isHorizontal="true">${B(p.x,p.y,p.w,p.h)}</bpmndi:BPMNShape>\n`;
    if(p.lanes.length>1||p.lanes[0].name)prLaneRects(p).forEach(l=>s+=`${ind}${ind}${ind}<bpmndi:BPMNShape id="${l.id}_di" bpmnElement="${l.id}" isHorizontal="true">${B(l.x,l.y,l.w,l.h)}</bpmndi:BPMNShape>\n`)});
  m.els.filter(e=>e.t!=="pool").forEach(e=>{s+=`${ind}${ind}${ind}<bpmndi:BPMNShape id="${e.id}_di" bpmnElement="${e.id}"${e.t==="xor"?' isMarkerVisible="true"':""}${e.t==="sub"?' isExpanded="false"':""}>${B(e.x,e.y,e.w,e.h)}`;
    if(e.name&&(prIsEv(e.t)||prIsGw(e.t)||e.t==="data"||e.t==="store"))s+=`<bpmndi:BPMNLabel>${B(e.x+e.w/2-50,e.y+e.h+4,100,28)}</bpmndi:BPMNLabel>`;s+=`</bpmndi:BPMNShape>\n`});
  m.flows.forEach(f=>{const a=m.els.find(e=>e.id===f.from),b=m.els.find(e=>e.id===f.to);if(!a||!b)return;
    s+=`${ind}${ind}${ind}<bpmndi:BPMNEdge id="${f.id}_di" bpmnElement="${f.id}">`+prRoute(a,b,f).map(p=>`<di:waypoint x="${Math.round(p[0])}" y="${Math.round(p[1])}" />`).join("")+`</bpmndi:BPMNEdge>\n`});
  s+=`${ind}${ind}</bpmndi:BPMNPlane>\n${ind}</bpmndi:BPMNDiagram>\n</bpmn:definitions>\n`;
  return s;
}
/* ---------- BPMN 2.0 XML: загрузка (Camunda, bpmn.io, Bizagi, Stormbpmn, Signavio) ---------- */
function prFromXml(text){
  const d=new DOMParser().parseFromString(text,"application/xml");if(d.getElementsByTagName("parsererror").length)throw new Error("файл повреждён — это не XML");
  const NS="http://www.omg.org/spec/BPMN/20100524/MODEL",all=ln=>[...d.getElementsByTagNameNS(NS,ln)];
  if(!all("definitions").length)throw new Error("это не BPMN 2.0 (нет bpmn:definitions)");
  const m=prEmpty(),map={},bounds={};
  [...d.getElementsByTagNameNS("http://www.omg.org/spec/BPMN/20100524/DI","BPMNShape")].forEach(s=>{const b=s.getElementsByTagNameNS("http://www.omg.org/spec/DD/20100524/DC","Bounds")[0];if(b)bounds[s.getAttribute("bpmnElement")]={x:+b.getAttribute("x"),y:+b.getAttribute("y"),w:+b.getAttribute("width"),h:+b.getAttribute("height")}});
  const kind={startEvent:"start",endEvent:"end",intermediateCatchEvent:"inter",intermediateThrowEvent:"inter",boundaryEvent:"inter",task:"task",userTask:"task",serviceTask:"task",manualTask:"task",scriptTask:"task",sendTask:"task",receiveTask:"task",businessRuleTask:"task",callActivity:"sub",subProcess:"sub",transaction:"sub",adHocSubProcess:"sub",exclusiveGateway:"xor",parallelGateway:"and",inclusiveGateway:"or",complexGateway:"or",eventBasedGateway:"evt",dataObjectReference:"data",dataStoreReference:"store",textAnnotation:"note"};
  const tsub=Object.fromEntries(Object.entries(PR_XTASK).map(([k,v])=>[v,k])),esub=Object.fromEntries(Object.entries(PR_XEV).map(([k,v])=>[v,k]));
  const nid=id=>map[id]||(map[id]=String(id).replace(/[^\w-]/g,"_"));
  /* пулы */
  all("participant").forEach(p=>{const b=bounds[p.getAttribute("id")];if(!b)return;const proc=d.querySelector?[...all("process")].find(x=>x.getAttribute("id")===p.getAttribute("processRef")):null;
    const lanes=proc?[...proc.getElementsByTagNameNS(NS,"lane")].filter(l=>!l.getElementsByTagNameNS(NS,"lane").length):[];
    const lb=lanes.map(l=>({l,b:bounds[l.getAttribute("id")]})).filter(x=>x.b).sort((a,b)=>a.b.y-b.b.y);
    const pool={id:nid(p.getAttribute("id")),t:"pool",x:b.x,y:b.y,w:b.w,h:b.h,name:p.getAttribute("name")||"",lanes:lb.length?lb.map(x=>({id:nid(x.l.getAttribute("id")),name:x.l.getAttribute("name")||"",h:x.b.h})):[{id:prId("lane"),name:"",h:b.h}]};
    pool.h=pool.lanes.reduce((s,l)=>s+l.h,0);m.els.push(pool)});
  /* узлы */
  const docText=el=>{const x=[...el.children].find(c=>c.localName==="documentation");return x?x.textContent.trim():""};
  all("*").forEach(el=>{const t=kind[el.localName];if(!t||el.namespaceURI!==NS)return;if(el.localName==="dataObjectReference"||el.localName==="dataStoreReference"||el.localName==="textAnnotation"||el.parentNode.localName==="process"||el.parentNode.localName==="subProcess"&&false||true){
      if(el.parentNode.localName==="subProcess"&&!bounds[el.getAttribute("id")])return;
      const id=el.getAttribute("id"),b=bounds[id],s=PR_SZ[t];
      let sub="";if(t==="task")sub=tsub[el.localName]||"";if(prIsEv(t)){const def=[...el.children].find(c=>/EventDefinition$/.test(c.localName));sub=def?(esub[def.localName]||""):""}
      const name=t==="note"?(([...el.children].find(c=>c.localName==="text")||{}).textContent||""):(el.getAttribute("name")||"");
      m.els.push({id:nid(id),t,x:b?b.x:0,y:b?b.y:0,w:b&&t!=="note"&&!prIsEv(t)&&!prIsGw(t)?Math.max(b.w,prIsAct(t)?90:20):s[0],h:b&&t!=="note"&&!prIsEv(t)&&!prIsGw(t)?Math.max(b.h,prIsAct(t)?60:20):s[1],name:name.trim(),sub,doc:docText(el),_nodi:!b});
      if(prIsEv(t)&&b){const e=m.els[m.els.length-1];e.x=Math.round(b.x+b.w/2-18);e.y=Math.round(b.y+b.h/2-18)}
      if(prIsGw(t)&&b){const e=m.els[m.els.length-1];e.x=Math.round(b.x+b.w/2-25);e.y=Math.round(b.y+b.h/2-25)}}});
  const has=id=>m.els.some(e=>e.id===nid(id));
  all("sequenceFlow").forEach(f=>{if(has(f.getAttribute("sourceRef"))&&has(f.getAttribute("targetRef"))){const src=all("*").find(x=>x.getAttribute&&x.getAttribute("id")===f.getAttribute("sourceRef"));
    m.flows.push({id:nid(f.getAttribute("id")),t:"seq",from:nid(f.getAttribute("sourceRef")),to:nid(f.getAttribute("targetRef")),name:f.getAttribute("name")||"",def:!!(src&&src.getAttribute("default")===f.getAttribute("id"))})}});
  all("messageFlow").forEach(f=>{if(has(f.getAttribute("sourceRef"))&&has(f.getAttribute("targetRef")))m.flows.push({id:nid(f.getAttribute("id")),t:"msg",from:nid(f.getAttribute("sourceRef")),to:nid(f.getAttribute("targetRef")),name:f.getAttribute("name")||""})});
  all("association").forEach(f=>{if(has(f.getAttribute("sourceRef"))&&has(f.getAttribute("targetRef")))m.flows.push({id:nid(f.getAttribute("id")),t:"assoc",from:nid(f.getAttribute("sourceRef")),to:nid(f.getAttribute("targetRef")),name:""})});
  all("dataInputAssociation").forEach(a=>{const s=[...a.children].find(c=>c.localName==="sourceRef"),task=a.parentNode;if(s&&has(s.textContent.trim())&&has(task.getAttribute("id")))m.flows.push({id:prId("fl"),t:"assoc",from:nid(s.textContent.trim()),to:nid(task.getAttribute("id")),name:""})});
  all("dataOutputAssociation").forEach(a=>{const t=[...a.children].find(c=>c.localName==="targetRef"),task=a.parentNode;if(t&&has(t.textContent.trim())&&has(task.getAttribute("id")))m.flows.push({id:prId("fl"),t:"assoc",from:nid(task.getAttribute("id")),to:nid(t.textContent.trim()),name:""})});
  const title=(all("process").map(p=>p.getAttribute("name")).find(Boolean))||(all("participant").map(p=>p.getAttribute("name")).find(Boolean))||"";
  if(m.els.some(e=>e._nodi))prLayout(m);
  m.els.forEach(e=>delete e._nodi);
  /* сдвинуть к началу координат */
  const bb=prBBox(m),dx=60-Math.round(bb.x),dy=60-Math.round(bb.y);m.els.forEach(e=>{e.x+=dx;e.y+=dy});
  return{model:m,title};
}

/* --- «Процессы»: редактор --- */
const PR={list:[],sub:false,cur:null,m:null,title:"",sel:[],selFlow:null,V:{x:60,y:60,k:1},hist:[],hi:-1,tool:null,num:true,saveT:null,q:"",tab:"props",
  drag:null,space:false,edit:null,clip:null,ro:false,lastRemote:0};
try{const s=JSON.parse(localStorage.getItem("ksu-procs-ui")||"{}");if(s.num===false)PR.num=false}catch(e){}
const prSaveUi=()=>{try{localStorage.setItem("ksu-procs-ui",JSON.stringify({num:PR.num}))}catch(e){}};
const prEl=id=>PR.m&&PR.m.els.find(e=>e.id===id);
const prDoc=()=>PR.list.find(p=>p.id===PR.cur)||null;
const prCanEdit=()=>!!canAdmin&&!(AUTH&&AUTH.role==="customer");

/* хранение: коллекция procs (сервер / облако) или память браузера */
function prSubscribe(){
  if(PR.sub)return;PR.sub=true;
  PR.onList=list=>{if(PR.fb)list=prLocalAll();PR.list=list;const d=prDoc();
    if(d&&PR.m&&d.client!==CLIENT&&(d.updatedAt||0)>PR.lastRemote&&!PR.drag&&!PR.edit){PR.lastRemote=d.updatedAt||0;
      if(JSON.stringify(d.model)!==JSON.stringify(PR.m)){PR.m=JSON.parse(JSON.stringify(d.model||prEmpty()));PR.title=d.title||"";PR.sel=PR.sel.filter(id=>prEl(id));prDraw();toast("Схему обновил "+(d.upBy||"коллега"))}}
    prRenderList();if(!PR.cur)prRenderEmpty()};
  if(DB)DB.collection("procs").onSnapshot(s=>{const list=s.docs.map(d=>Object.assign({id:d.id},d.data()));prMigrate(list);PR.onList(list)},()=>toast("Процессы недоступны: нет доступа к хранилищу"));
  else appCol("procs",PR.onList);
}
/* запасное хранение: если хранилище программы или сервера старой версии и не знает «Процессы» —
   схемы сохраняются на этом компьютере, а после обновления сами переносятся на сервер */
const PR_LK="ksu-procs-local";
const prLocalAll=()=>lsGet(PR_LK,[]);
function prLocalPut(id,v){const a=prLocalAll(),i=a.findIndex(x=>x.id===id),r=Object.assign({},v,{id});if(i<0)a.push(r);else a[i]=r;lsSet(PR_LK,a);if(PR.fb){PR.list=a;prRenderList()}}
function prLocalDel(id){lsSet(PR_LK,prLocalAll().filter(x=>x.id!==id))}
function prFallback(){if(PR.fb)return;PR.fb=true;prRenderList();
  modal("Процессы сохраняются на этом компьютере",`<p>Хранилище ${window.KSU_DESKTOP&&window.KSU_DESKTOP.info().mode==="local"?"программы":"сервера"} старой версии и пока не умеет хранить «Процессы».</p><p>Работайте спокойно: схемы сохраняются на этом компьютере. После обновления ${window.KSU_DESKTOP?"программы (распакуйте новый архив поверх старой папки)":"сервера"} они сами перенесутся в общее хранилище.</p>`,[["Понятно",null,true]])}
let prMigrating=false;
async function prMigrate(serverList){
  const loc=prLocalAll();if(!loc.length||prMigrating||PR.fb)return;prMigrating=true;
  try{for(const r of loc){if(!serverList.some(x=>x.id===r.id)){const v=Object.assign({},r);delete v.id;await DB.doc("procs/"+r.id).set(v)}prLocalDel(r.id)}toast("Процессы с этого компьютера перенесены в общее хранилище: "+loc.length)}
  catch(e){}finally{prMigrating=false}
}
async function prPut(id,v){
  if(DB&&!PR.fb){try{await DB.doc("procs/"+id).set(v);return}
    catch(e){if(window.KSU_SERVER&&/Недопустимый путь|Ошибка 40[04]/.test(e.message||"")){prFallback();prLocalPut(id,v);return}throw e}}
  if(PR.fb){prLocalPut(id,v);return}
  appPut("procs",id,v);
}
async function prDelDoc(id){if(PR.fb){prLocalDel(id);return}if(DB){await DB.doc("procs/"+id).delete();return}appDel("procs",id)}
function prSaveSoon(){if(PR.ro||!PR.cur)return;editGeneration++;parent.postMessage({channel:'graphflow-ksu',type:'dirty',generation:editGeneration},'*');clearTimeout(PR.saveT);$("#prSaved").textContent="сохраняю…";PR.saveT=setTimeout(prSaveNow,600)}
async function prSaveNow(){
  clearTimeout(PR.saveT);if(!PR.cur||!PR.m)return;const d=prDoc()||{};
  const v=Object.assign({},d,{title:PR.title||"Без названия",folder:d.folder||"",desc:d.desc||"",model:PR.m,by:d.by||(AUTH?AUTH.name||AUTH.login:""),createdAt:d.createdAt||Date.now(),updatedAt:Date.now(),upBy:AUTH?AUTH.name||AUTH.login:"",client:CLIENT,n:PR.m.els.filter(e=>prIsAct(e.t)).length});delete v.id;
  try{await prPut(PR.cur,v);$("#prSaved").textContent="сохранено"}catch(e){$("#prSaved").textContent="не сохранено";toast("Не удалось сохранить схему")}
}
/* история правок */
function prCommit(){const s=JSON.stringify(PR.m);if(PR.hist[PR.hi]===s)return;PR.hist=PR.hist.slice(0,PR.hi+1);PR.hist.push(s);if(PR.hist.length>120)PR.hist.shift();PR.hi=PR.hist.length-1;prSaveSoon();prDraw()}
function prUndo(){if(PR.hi<=0)return;PR.hi--;PR.m=JSON.parse(PR.hist[PR.hi]);PR.sel=PR.sel.filter(id=>prEl(id));PR.selFlow=null;prSaveSoon();prDraw()}
function prRedo(){if(PR.hi>=PR.hist.length-1)return;PR.hi++;PR.m=JSON.parse(PR.hist[PR.hi]);PR.sel=PR.sel.filter(id=>prEl(id));prSaveSoon();prDraw()}

/* ---------- открыть ---------- */
function openProcs(){
  const A=$("#prc"),logo=document.querySelector(".brand img");if(logo)$("#prLogo").src=logo.src;
  A.hidden=false;PR.ro=!prCanEdit();A.classList.toggle("ro",PR.ro);if(!$("#prDefs").firstChild)$("#prDefs").innerHTML=PR_DEFS.replace(/^<defs>|<\/defs>$/g,"");prSubscribe();prRenderList();
  if(PR.cur&&PR.m)prDraw();else prRenderEmpty();
}
function prOpen(id){
  const d=PR.list.find(p=>p.id===id);if(!d)return;if(PR.cur&&PR.cur!==id)prSaveNow();
  if(PR.play)prPlayStop();if(PR.cmp&&PR.cmp.pair.tobe.id!==id)PR.cmp=null;
  PR.cur=id;PR.m=JSON.parse(JSON.stringify(d.model||prEmpty()));PR.title=d.title||"";PR.sel=[];PR.selFlow=null;PR.hist=[JSON.stringify(PR.m)];PR.hi=0;PR.lastRemote=d.updatedAt||0;
  $("#prEmpty").hidden=true;$("#prTitle").value=PR.title;$("#prTitle").disabled=PR.ro;$("#prSaved").textContent="";prFit();prDraw();prRenderList();prRenderSide();
}
async function prCreate(title,model,folder){
  const id=uid(),v={title:title||"Новый процесс",folder:folder||"",desc:"",model,by:AUTH?AUTH.name||AUTH.login:"",createdAt:Date.now(),updatedAt:Date.now(),upBy:AUTH?AUTH.name||AUTH.login:"",client:CLIENT,n:model.els.filter(e=>prIsAct(e.t)).length};
  PR.list=PR.list.filter(p=>p.id!==id).concat([Object.assign({id},v)]);
  try{await prPut(id,v)}catch(e){PR.list=PR.list.filter(p=>p.id!==id);toast("Не удалось создать процесс: "+(e.message||e));return null}
  if(PR.fb)PR.list=prLocalAll();prOpen(id);return id;
}
function prBlank(){const m=prEmpty(),s=prNew("start",120,220,{name:"Начало"});m.els.push(s);return{m,s}}
function prNewDialog(){
  if(PR.ro)return;
  const card=(k,n,d,svg)=>`<button type="button" class="prt-card" data-prtpl="${k}"><span class="prt-th">${svg}</span><b>${esc(n)}</b><small>${esc(d)}</small></button>`;
  const thumb=m=>{const b=prBBox(m);return`<svg viewBox="${b.x-20} ${b.y-20} ${b.w+40} ${b.h+40}" preserveAspectRatio="xMidYMid meet">${PR_DEFS}${prRenderSvg(m,{})}</svg>`};
  const blankOf=nt=>{if(nt==="bpmn"){const b=prBlank().m;b.els.push(prNew("task",250,220,{name:"Первый шаг"}),prNew("end",380,220,{name:"Конец"}));b.flows.push({id:"a",t:"seq",from:b.els[0].id,to:b.els[1].id},{id:"b",t:"seq",from:b.els[1].id,to:b.els[2].id});return b}
    const B=prBlankNt(nt),m=B.m,a=B.s,P=PR_NT[nt],v=P.dir==="v",n2=prNew(nt==="epc"?"epc_fn":P.next,v?prCx(a):a.x+a.w+120,v?a.y+a.h+90:prCy(a),{name:"Шаг"});m.els.push(n2);m.flows.push({id:"a",t:"seq",from:a.id,to:n2.id});return m};
  PR._tpl=PR._tpl||PR_TPL.map(t=>({k:t.k,n:t.n,d:t.d,nt:t.nt||"bpmn",m:prBuild(t.spec)}));PR._ntSel=PR._ntSel||"bpmn";
  const grid=nt=>card("blank","Пустой процесс",nt==="bpmn"?"Начало — и дальше Tab за Tab":"Первый элемент — дальше Tab",thumb(blankOf(nt)))+PR._tpl.filter(t=>t.nt===nt).map(t=>card(t.k,t.n,t.d,thumb(t.m))).join("");
  const chips=Object.entries(PR_NT).map(([k,v])=>`<button type="button" class="prt-nt${k===PR._ntSel?" on":""}" data-prnt="${k}" title="${esc(v.d)}">${esc(v.n)}</button>`).join("");
  modal("Новый процесс",`<div class="kbf"><label>Название</label><input id="prNN" placeholder="Например: Продажа со склада"><label>Раздел</label><input id="prNF" placeholder="Проект или клиент — необязательно" list="prFolders"><datalist id="prFolders">${[...new Set(PR.list.map(p=>p.folder).filter(Boolean))].map(f=>`<option value="${esc(f)}">`).join("")}</datalist></div>
    <p class="p-note" style="margin:14px 0 8px">Нотация</p><div class="prt-nts">${chips}</div><p class="prt-ntd" id="prNtD">${esc(PR_NT[PR._ntSel].d)}</p><div class="prt-grid" id="prTplG">${grid(PR._ntSel)}</div>`,[["Отмена",null]]);
  const box=$(".modal");box.classList.add("prt-modal");setTimeout(()=>{const n=$("#prNN");n&&n.focus()},40);
  box.addEventListener("click",async e=>{const ch=e.target.closest("[data-prnt]");if(ch){PR._ntSel=ch.dataset.prnt;$$(".prt-nt",box).forEach(x=>x.classList.toggle("on",x===ch));$("#prNtD").textContent=PR_NT[PR._ntSel].d;$("#prTplG").innerHTML=grid(PR._ntSel);return}
    const c=e.target.closest("[data-prtpl]");if(!c)return;const k=c.dataset.prtpl,t=PR._tpl.find(x=>x.k===k);
    const name=$("#prNN").value.trim()||(t?t.n:"Новый процесс"),folder=$("#prNF").value.trim();closeModal();
    if(t){await prCreate(name,JSON.parse(JSON.stringify(t.m)),folder);toast("Шаблон открыт — меняйте под свой процесс")}
    else{const nt=PR._ntSel||"bpmn",b=nt==="bpmn"?prBlank():prBlankNt(nt);await prCreate(name,b.m,folder);PR.sel=[b.s.id];prDraw();setTimeout(()=>prHint(nt==="bpmn"?"Выделено «Начало». Нажмите Tab — появится следующий шаг, сразу печатайте его название.":"Выделен первый элемент. Нажмите Tab — появится следующий, сразу печатайте название. Shift+Tab — развилка."),300)}});
}
function prHint(t){const h=$("#prHint");h.textContent=t;h.classList.add("show");clearTimeout(prHint.t);prHint.t=setTimeout(()=>h.classList.remove("show"),6000)}

/* ---------- список процессов ---------- */
function prRenderList(){
  if($("#prc").hidden)return;const q=PR.q.toLowerCase(),g={};
  PR.list.filter(p=>!q||(p.title+" "+(p.folder||"")).toLowerCase().includes(q)).sort((a,b)=>String(a.title).localeCompare(String(b.title),"ru")).forEach(p=>{(g[p.folder||"Без раздела"]=g[p.folder||"Без раздела"]||[]).push(p)});
  $("#prcList").innerHTML=`${PR.fb?'<div class="prl-fb" title="Хранилище старой версии — обновите программу или сервер">Сохраняется на этом компьютере</div>':""}<div class="prl-top"><input class="kb-in" id="prcQ" type="search" placeholder="Поиск процессов" value="${esc(PR.q)}">${PR.ro?"":'<button class="kb-add" type="button" data-pract="new">+ Процесс</button>'}</div>`+
    (Object.keys(g).sort((a,b)=>a.localeCompare(b,"ru")).map(f=>`<div class="dc-sp">${esc(f)}</div>`+g[f].map(p=>`<div class="prl-it${p.id===PR.cur?" on":""}" data-prid="${p.id}"><span class="t">${esc(p.title||"Без названия")}</span>${p.variant?`<em class="prl-v ${p.variant}">${PR_VAR[p.variant]}</em>`:""}<small>${p.n||0} ${anPl(p.n||0,"шаг","шага","шагов")} · ${dcTime?dcTime(p.updatedAt):""}</small>${PR.ro?"":`<span class="a"><button type="button" data-prdup="${p.id}" title="Копия">⧉</button><button type="button" data-prdel="${p.id}" title="Удалить">×</button></span>`}</div>`).join("")).join("")||`<p class="p-note" style="padding:12px">${PR.list.length?"Ничего не найдено":"Процессов пока нет"}</p>`);
  const qi=$("#prcQ");if(PR.qf){qi.focus();qi.setSelectionRange(qi.value.length,qi.value.length);PR.qf=false}
}
function prRenderEmpty(){
  if(PR.cur&&PR.m)return;$("#prEmpty").hidden=false;$("#prDraw").innerHTML="";$("#prOver").innerHTML="";$("#prPad").hidden=true;$("#prTitle").value="";$("#prTitle").disabled=true;
  $("#prEmpty").innerHTML=`<div class="pre-in"><h2>Процессы</h2><p>Рисуйте бизнес-процессы в BPMN 2.0, eEPC, IDEF0, цепочках ценности и блок-схемах. Выделите шаг и нажмите <kbd>Tab</kbd> — появится следующий, или просто опишите процесс словами в поле внизу холста — схема нарисуется сама. Схемы проверяются на ошибки, считают время и стоимость, связываются с объектами 1С и выгружаются в .bpmn и картинкой.</p>
    ${PR.ro?'<p class="p-note">Выберите процесс слева.</p>':'<button class="kb-add" type="button" data-pract="new">+ Новый процесс</button>'}<button class="kb-chip" type="button" data-pract="import" ${PR.ro?"hidden":""}>Загрузить .bpmn</button><button class="kb-chip" type="button" data-prhelp="">Инструкция</button></div>`;
  prRenderSide();
}

/* ---------- отрисовка ---------- */
function prDraw0(){
  if(!PR.m||$("#prc").hidden)return;
  if(PR.palNt!==prNt(PR.m)||PR.palNt===undefined)prRenderPal();{const xb=$('[data-prexp="bpmn"]');if(xb)xb.hidden=prNt(PR.m)!=="bpmn"}
  const V=PR.V,nums=PR.num?prNumbers(PR.m):null,issues=prValidate(PR.m),bad={};
  issues.forEach(r=>r.ids.forEach(id=>{if(!bad[id]||r.lvl==="err")bad[id]=r.lvl}));PR.issues=issues;
  $("#prVp").setAttribute("transform",`translate(${V.x} ${V.y}) scale(${V.k})`);
  $("#prDraw").innerHTML=prRenderSvg(PR.m,{nums,selFlow:PR.selFlow,hit:true});
  /* выделение, маркеры проверки, ручки */
  let o="";const k=V.k;
  PR.sel.forEach(id=>{const e=prEl(id);if(!e)return;const p=6/k;
    o+=`<rect x="${e.x-p}" y="${e.y-p}" width="${e.w+2*p}" height="${e.h+2*p}" rx="${6/k}" fill="none" stroke="${PR_C.sel}" stroke-width="${1.6/k}" stroke-dasharray="${5/k} ${3/k}"/>`;
    if(PR.sel.length===1&&!PR.ro){
      if(e.t==="pool"){o+=`<rect data-h="pr" x="${e.x+e.w-5/k}" y="${e.y+e.h/2-14/k}" width="${10/k}" height="${28/k}" rx="${4/k}" class="pr-hd ew"/><rect data-h="pb" x="${e.x+e.w/2-14/k}" y="${e.y+e.h-5/k}" width="${28/k}" height="${10/k}" rx="${4/k}" class="pr-hd ns"/>`;
        prLaneRects(e).slice(0,-1).forEach((l,i)=>o+=`<rect data-h="lane:${i}" x="${l.x}" y="${l.y+l.h-4/k}" width="${l.w}" height="${8/k}" class="pr-hd ns lane"/>`)}
      else if(prIsAct(e.t)||e.t==="note")o+=`<rect data-h="er" x="${e.x+e.w-5/k}" y="${e.y+e.h-5/k}" width="${10/k}" height="${10/k}" rx="${2/k}" class="pr-hd nwse"/>`}});
  Object.entries(bad).forEach(([id,l])=>{const e=prEl(id);if(!e||e.t==="pool")return;o+=`<g class="pr-bad" data-badid="${id}"><circle cx="${e.x+(prIsEv(e.t)?2:6)}" cy="${e.y+(prIsEv(e.t)?2:6)}" r="${7/k}" fill="${l==="err"?"#D71921":l==="warn"?"#E08A00":"#8D8784"}" stroke="#fff" stroke-width="${1.5/k}"/><text x="${e.x+(prIsEv(e.t)?2:6)}" y="${e.y+(prIsEv(e.t)?2:6)+3.6/k}" font-size="${10/k}" font-weight="700" fill="#fff" text-anchor="middle">!</text></g>`});
  const D=PR.drag;
  if(D&&D.guides)D.guides.forEach(g=>o+=g.v?`<path d="M${g.v} ${g.a-40}V${g.b+40}" stroke="#E0367A" stroke-width="${1/k}" stroke-dasharray="${4/k} ${3/k}"/>`:`<path d="M${g.a-40} ${g.h}H${g.b+40}" stroke="#E0367A" stroke-width="${1/k}" stroke-dasharray="${4/k} ${3/k}"/>`);
  if(D&&D.mode==="band")o+=`<rect x="${Math.min(D.x0,D.x1)}" y="${Math.min(D.y0,D.y1)}" width="${Math.abs(D.x1-D.x0)}" height="${Math.abs(D.y1-D.y0)}" fill="rgba(47,111,222,.08)" stroke="${PR_C.sel}" stroke-width="${1/k}"/>`;
  if(D&&D.mode==="connect"){const a=prEl(D.from);if(a)o+=`<path d="M${prCx(a)} ${prCy(a)}L${D.x1} ${D.y1}" stroke="${PR_C.sel}" stroke-width="${1.6/k}" stroke-dasharray="${6/k} ${4/k}" marker-end="url(#prArrS)"/>`;
    if(D.over){const t=prEl(D.over);if(t)o+=`<rect x="${t.x-5}" y="${t.y-5}" width="${t.w+10}" height="${t.h+10}" rx="8" fill="none" stroke="#2E9E5B" stroke-width="${2/k}"/>`}}
  if(PR.tool&&D&&D.mode==="ghost"){const s=PR_SZ[PR.tool]||[120,60];o+=`<rect x="${D.x1-s[0]/2}" y="${D.y1-s[1]/2}" width="${s[0]}" height="${s[1]}" rx="8" fill="rgba(47,111,222,.08)" stroke="${PR_C.sel}" stroke-dasharray="4 3"/>`}
  o+=prS2Over();$("#prOver").innerHTML=o;
  prPadPos();$("#prZoomV").textContent=Math.round(V.k*100)+"%";
  const ec=issues.filter(r=>r.lvl==="err").length,wc=issues.filter(r=>r.lvl==="warn").length,b=$("#prChk");
  b.className="kb-chip pr-chk"+(ec?" bad":wc?" warn":" ok");b.innerHTML=ec||wc?`<i></i>${ec?ec+" "+anPl(ec,"ошибка","ошибки","ошибок"):""}${ec&&wc?" · ":""}${wc?wc+" "+anPl(wc,"замечание","замечания","замечаний"):""}`:"<i></i>Схема в порядке";
  $("#prNum").classList.toggle("on",PR.num);
  if(!D)prRenderSide();
}
/* контекстная панель у выделенного элемента */
const PR_ICO={
  task:'<svg viewBox="0 0 20 20"><rect x="2.5" y="5" width="15" height="10" rx="3" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>',
  xor:'<svg viewBox="0 0 20 20"><path d="M10 2.5L17.5 10 10 17.5 2.5 10z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M7.5 7.5l5 5M12.5 7.5l-5 5" stroke="currentColor" stroke-width="1.6"/></svg>',
  and:'<svg viewBox="0 0 20 20"><path d="M10 2.5L17.5 10 10 17.5 2.5 10z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M10 6.5v7M6.5 10h7" stroke="currentColor" stroke-width="1.6"/></svg>',
  end:'<svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="6.5" fill="none" stroke="currentColor" stroke-width="3"/></svg>',
  inter:'<svg viewBox="0 0 20 20"><circle cx="10" cy="10" r="7.5" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="10" cy="10" r="5" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>',
  note:'<svg viewBox="0 0 20 20"><path d="M7 3.5H4v13h3M8 7.5h8M8 10.5h8M8 13.5h5" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>',
  link:'<svg viewBox="0 0 20 20"><path d="M3 15L15 4M9.5 4H15v5.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  type:'<svg viewBox="0 0 20 20"><path d="M12.5 3.5a4 4 0 00-4.9 5.2L3 13.3 6.7 17l4.6-4.6a4 4 0 005.2-4.9l-2.6 2.6-2.4-.6-.6-2.4z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>',
  del:'<svg viewBox="0 0 20 20"><path d="M4 6h12M8 6V4h4v2M6 6l.8 10h6.4L14 6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  lane:'<svg viewBox="0 0 20 20"><rect x="2.5" y="3.5" width="15" height="13" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M2.5 10h15M6 3.5v13" stroke="currentColor" stroke-width="1.3"/></svg>'
};
function prPadPos(){
  const pad=$("#prPad");if(PR.play||PR.ro||PR.sel.length!==1||PR.drag&&PR.drag.mode!=="ghost"||PR.edit){pad.hidden=true;return}
  const e=prEl(PR.sel[0]);if(!e){pad.hidden=true;return}const V=PR.V;
  let btns=[];
  if(e.t==="pool")btns=[["addlane","lane","Добавить дорожку"],["del","del","Удалить пул (шаги останутся)"]];
  else if(PR_SUPPORT.has(e.t))btns=[["link","link","Связать (потяните к шагу)"],["del","del","Удалить"]];
  else if(e.t.indexOf("_")>0){const nt=prNt(PR.m),T=t=>PR_T[t];
    if(nt==="epc"){const nx=prNextT(e,false);btns.push(["a:"+nx,nx,T(nx)+" — Tab"],["a:epc_xor","epc_xor","Оператор «исключающее ИЛИ» — Shift+Tab"],["a:epc_and","epc_and","Оператор «И»"],["o:epc_org","epc_org","Кто выполняет — оргединица"],["o:epc_doc","epc_doc","Документ"],["o:epc_sys","epc_sys","Система 1С"])}
    else if(nt==="idef0")btns.push(["a:i0_fn","i0_fn","Следующий блок — Tab"]);
    else if(nt==="vad")btns.push(["a:vad_fn","vad_fn","Следующий процесс — Tab"],["o:epc_org","epc_org","Владелец — оргединица"]);
    else if(nt==="flow")btns.push(["a:fc_proc","fc_proc","Действие — Tab"],["a:fc_dec","fc_dec","Условие — Shift+Tab"],["a:fc_io","fc_io","Ввод / вывод"],["a:fc_term","fc_term","Конец"]);
    btns.push(["note","note","Комментарий"],["link","link","Связать — потяните к элементу"],["type","type","Сменить тип"],["del","del","Удалить — Delete"])}
  else{if(e.t!=="end")btns.push(["a:task","task","Следующий шаг — Tab"],["a:xor","xor","Развилка «или — или»"],["a:and","and","Параллельно «и — и»"],["a:inter","inter","Промежуточное событие"],["a:end","end","Конец процесса"]);
    btns.push(["note","note","Комментарий"],["link","link","Связать — потяните к элементу"],["type","type","Сменить тип"],["del","del","Удалить — Delete"])}
  pad.innerHTML=btns.map(b=>`<button type="button" data-pad="${b[0]}" title="${esc(b[2])}">${PR_ICO[b[1]]||prPalIcon(b[1])}</button>`).join("");
  pad.hidden=false;pad.classList.toggle("wide",btns.length>5);
  const st=$("#prStage").getBoundingClientRect(),pw=pad.offsetWidth||40,ph=pad.offsetHeight||100;let x=V.x+(e.x+e.w)*V.k+10,y=V.y+e.y*V.k-4;
  if(x+pw>st.width-8){x=V.x+e.x*V.k-pw-10;if(e.t==="pool"||x<70)x=Math.min(st.width-pw-8,Math.max(70,V.x+(e.x+PR_HEAD)*V.k+8));}
  y=Math.max(8,Math.min(st.height-ph-8,y));if(e.t==="pool")y=Math.max(8,Math.min(st.height-ph-8,V.y+e.y*V.k+8));pad.style.left=x+"px";pad.style.top=y+"px";
}

/* ---------- геометрия и вспомогательное ---------- */
function prPt(ev){const r=$("#prSvg").getBoundingClientRect();return{x:(ev.clientX-r.left-PR.V.x)/PR.V.k,y:(ev.clientY-r.top-PR.V.y)/PR.V.k}}
function prHitEl(x,y,skip){const els=PR.m.els.filter(e=>e.t!=="pool"&&!(skip||[]).includes(e.id));for(let i=els.length-1;i>=0;i--){const e=els[i],p=6;if(x>=e.x-p&&x<=e.x+e.w+p&&y>=e.y-p&&y<=e.y+e.h+p)return e}return null}
function prFree(e){return!PR.m.els.some(o=>o!==e&&o.t!=="pool"&&!(e.x+e.w+14<o.x||o.x+o.w+14<e.x||e.y+e.h+14<o.y||o.y+o.h+14<e.y))}
function prGrowPool(e){const p=prPoolOf(PR.m,e);if(!p)return;if(e.x+e.w+40>p.x+p.w)p.w=Math.round(e.x+e.w+60-p.x);
  const L=prLaneRects(p),last=p.lanes[p.lanes.length-1];if(e.y+e.h+20>p.y+p.h){last.h+=Math.round(e.y+e.h+30-(p.y+p.h));p.h=p.lanes.reduce((s,l)=>s+l.h,0)}}
function prFlowType(a,b){if(PR_SUPPORT.has(a.t)||PR_SUPPORT.has(b.t))return"assoc";const pa=prPoolOf(PR.m,a),pb=prPoolOf(PR.m,b);return pa&&pb&&pa!==pb?"msg":"seq"}
function prLink(a,b){
  if(a.id===b.id)return null;const t=prFlowType(a,b);
  if(t==="seq"&&b.t==="start"){toast("В начальное событие нельзя войти — используйте промежуточное событие");return null}
  if(t==="seq"&&a.t==="end"){toast("Из конечного события нельзя выйти");return null}
  if(PR.m.flows.some(f=>f.from===a.id&&f.to===b.id))return null;
  const f={id:prId("fl"),t,from:a.id,to:b.id,name:""};PR.m.flows.push(f);return f;
}
function prAppend(src,t,sub){
  const s=PR_SZ[t],nt=prNt(PR.m),v=PR_NT[nt].dir==="v";let e;
  if(v){e=prNew(t,prCx(src),src.y+src.h+56+s[1]/2,{sub:sub||"",name:""});const bx=e.x;for(const dx of[0,210,-210,420,-420,630]){e.x=bx+dx;if(prFree(e))break}}
  else{e=prNew(t,src.x+src.w+70+s[0]/2,prCy(src)+(nt==="idef0"?Math.round(src.h*.75):0),{sub:sub||"",name:""});
  const base=e.y;for(const dy of[0,120,-120,240,-240,360]){e.y=base+dy;if(prFree(e))break}}
  PR.m.els.push(e);prGrowPool(e);prLink(src,e);PR.sel=[e.id];PR.selFlow=null;prEnsureVisible(e);prCommit();
  if(prLabeled(t))prStartEdit(e.id);return e;
}
const prInside=t=>prIsAct(t)||t.indexOf("_")>0&&!/^(epc_xor|epc_and|epc_or|fc_con)$/.test(t);
const prLabeled=t=>t.indexOf("_")>0?!/^(epc_xor|epc_and|epc_or)$/.test(t):(prIsAct(t)||t==="end"||prIsGw(t));
/* что ставить следующим по Tab / Shift+Tab */
function prNextT(e,alt){const nt=prNt(PR.m),P=PR_NT[nt];
  if(nt!=="epc")return alt?P.alt:P.next;if(alt)return"epc_xor";
  let s=e;for(let i=0;i<4&&s&&(prIsXGw(s.t)||prIsAnd(s.t));i++){const f=PR.m.flows.find(f=>f.t==="seq"&&f.to===s.id);s=f&&prEl(f.from)}
  return s&&s.t==="epc_ev"?"epc_fn":"epc_ev"}
function prAttach(src,t){const left=t==="epc_org",s=PR_SZ[t];let e=prNew(t,left?src.x-60-s[0]/2:src.x+src.w+60+s[0]/2,prCy(src));
  const by=e.y;for(const dy of[0,-70,70,-140,140]){e.y=by+dy;if(prFree(e))break}
  PR.m.els.push(e);PR.m.flows.push({id:prId("fl"),t:"assoc",from:left?e.id:src.id,to:left?src.id:e.id,name:""});PR.sel=[e.id];PR.selFlow=null;prEnsureVisible(e);prCommit();prStartEdit(e.id);return e
}
function prEnsureVisible(e){const st=$("#prStage").getBoundingClientRect(),V=PR.V,mg=70,x1=V.x+e.x*V.k,x2=V.x+(e.x+e.w)*V.k,y1=V.y+e.y*V.k,y2=V.y+(e.y+e.h)*V.k;
  if(x2>st.width-mg-80)V.x-=x2-(st.width-mg-80);if(x1<mg+50)V.x+=mg+50-x1;if(y2>st.height-mg)V.y-=y2-(st.height-mg);if(y1<mg)V.y+=mg-y1}
function prDelete(){
  if(PR.ro)return;if(PR.selFlow){PR.m.flows=PR.m.flows.filter(f=>f.id!==PR.selFlow);PR.selFlow=null;prCommit();return}
  if(!PR.sel.length)return;const ids=new Set(PR.sel);
  PR.m.els=PR.m.els.filter(e=>!ids.has(e.id));PR.m.flows=PR.m.flows.filter(f=>!ids.has(f.from)&&!ids.has(f.to));PR.sel=[];prCommit();
}
function prFit(){
  if(!PR.m)return;const st=$("#prStage").getBoundingClientRect(),b=prBBox(PR.m),pad=70;
  const k=Math.min(1.1,Math.max(.3,Math.min((st.width-pad*2)/Math.max(b.w,1),(st.height-pad*2)/Math.max(b.h,1))));
  PR.V={k,x:Math.round((st.width-b.w*k)/2-b.x*k),y:Math.round(Math.max(pad,(st.height-b.h*k)/2)-b.y*k)};prDraw();
}
function prZoom(f,cx,cy){const st=$("#prStage").getBoundingClientRect();if(cx==null){cx=st.width/2;cy=st.height/2}
  const k=Math.min(2.5,Math.max(.25,PR.V.k*f));PR.V.x=cx-(cx-PR.V.x)*k/PR.V.k;PR.V.y=cy-(cy-PR.V.y)*k/PR.V.k;PR.V.k=k;prDraw()}
function prCenterOn(ids){const els=ids.map(id=>prEl(id)||PR.m.flows.find(f=>f.id===id)).filter(Boolean);if(!els.length)return;
  const e=els[0].x!=null?els[0]:prEl(els[0].from);if(!e)return;const st=$("#prStage").getBoundingClientRect();PR.V.x=st.width/2-prCx(e)*PR.V.k;PR.V.y=st.height/2-prCy(e)*PR.V.k}

/* ---------- подписи ---------- */
function prStartEdit(id,isFlow,lane){
  if(PR.ro)return;const ta=$("#prEdit"),V=PR.V;let x,y,w,h,val,fs=12.5;
  if(isFlow){const f=PR.m.flows.find(f=>f.id===id);if(!f)return;const a=prEl(f.from),b=prEl(f.to);const mp=prMid(prRoute(a,b,f));x=mp[0]-70;y=mp[1]-32;w=140;h=40;val=f.name||""}
  else if(lane){const p=prEl(lane.pool),l=prLaneRects(p).find(r=>r.id===lane.id);x=l.x+PR_HEAD+6;y=l.y+l.h/2-20;w=200;h=40;val=(p.lanes.find(z=>z.id===lane.id)||{}).name||""}
  else{const e=prEl(id);if(!e)return;val=e.name||"";
    if(prInside(e.t)){x=e.x+4;y=e.y+4;w=e.w-8;h=e.h-8}else if(e.t==="pool"){x=e.x+PR_HEAD+6;y=e.y+6;w=220;h=40}else if(e.t==="note"){x=e.x+4;y=e.y+2;w=e.w;h=Math.max(e.h,50)}else{x=prCx(e)-75;y=e.y+e.h+2;w=150;h=40}}
  PR.edit={id,isFlow,lane,val0:val};
  Object.assign(ta.style,{left:V.x+x*V.k+"px",top:V.y+y*V.k+"px",width:w*V.k+"px",height:h*V.k+"px",fontSize:fs*V.k+"px"});
  ta.value=val;ta.hidden=false;ta.classList.toggle("act",!isFlow&&!lane&&prIsAct((prEl(id)||{}).t));ta.focus();ta.select();$("#prPad").hidden=true;
}
function prEndEdit(save){
  const E=PR.edit,ta=$("#prEdit");if(!E)return;PR.edit=null;ta.hidden=true;
  if(save){const v=ta.value.replace(/\s+$/,"");
    if(E.isFlow){const f=PR.m.flows.find(f=>f.id===E.id);if(f)f.name=v}
    else if(E.lane){const p=prEl(E.lane.pool),l=p&&p.lanes.find(z=>z.id===E.lane.id);if(l)l.name=v}
    else{const e=prEl(E.id);if(e)e.name=v}
    if(v!==E.val0)prCommit();else prDraw()}else prDraw();
  $("#prSvg").focus({preventScroll:true});
}

/* ---------- меню выбора типа ---------- */
function prTypeMenu(anchor){
  const e=prEl(PR.sel[0]),f=PR.selFlow&&PR.m.flows.find(x=>x.id===PR.selFlow);let items=[];
  const nt=prNt(PR.m);
  if(f&&nt==="idef0"&&f.t==="seq")items=[["role:","Выход → вход следующего блока",!f.role||f.role==="in"],["role:ctrl","Выход → управление",f.role==="ctrl"],["role:mech","Выход → механизм",f.role==="mech"]];
  else if(f&&nt!=="bpmn")items=[];
  else if(f){items=[["seq","Обычный поток (последовательность)",f.t==="seq"],["msg","Поток сообщений (между участниками)",f.t==="msg"]];const a=prEl(f.from);if(a&&prIsGw(a.t)&&a.t!=="and"&&f.t==="seq")items.push(["def","Поток по умолчанию (иначе)",!!f.def])}
  else if(e&&e.t.indexOf("_")>0)items=prTypeOpts(e).map(t=>[t+":",PR_T[t],e.t===t]);
  else if(e&&prIsAct(e.t))items=Object.entries(PR_TASKSUB).map(([k,v])=>["task:"+k,v,e.t==="task"&&e.sub===k]).concat([["sub:","Подпроцесс",e.t==="sub"]]);
  else if(e&&prIsEv(e.t))["start","inter","end"].forEach(t=>PR_EVOK[t].forEach(s=>items.push([t+":"+s,(t==="start"?"Начало":t==="end"?"Конец":"Промежуточное")+(s?" · "+PR_EVSUB[s].toLowerCase():""),e.t===t&&e.sub===s])));
  else if(e&&prIsGw(e.t))items=["xor","and","or","evt"].map(t=>[t+":",PR_T[t],e.t===t]);
  if(!items.length)return;const mn=$("#prMenu"),r=anchor.getBoundingClientRect(),st=$("#prStage").getBoundingClientRect();
  mn.innerHTML=items.map(i=>`<button type="button" data-prty="${i[0]}" class="${i[2]?"on":""}">${esc(i[1])}</button>`).join("");mn.hidden=false;
  mn.style.left=Math.min(st.width-260,r.right-st.left+6)+"px";mn.style.top=Math.max(6,Math.min(st.height-mn.offsetHeight-10,r.top-st.top))+"px";
}
function prApplyType(v){
  const f=PR.selFlow&&PR.m.flows.find(x=>x.id===PR.selFlow);
  if(f&&v.startsWith("role:")){const r=v.slice(5);if(r)f.role=r;else delete f.role;prCommit();return}
  if(f){if(v==="def"){PR.m.flows.filter(x=>x.from===f.from).forEach(x=>{if(x!==f)x.def=false});f.def=!f.def}else f.t=v;prCommit();return}
  const e=prEl(PR.sel[0]);if(!e)return;const[t,s]=v.split(":");const c=[prCx(e),prCy(e)],sz=PR_SZ[t];
  if((t==="task"||t==="sub")&&(e.t==="task"||e.t==="sub")){e.t=t;e.sub=s||""}else{e.t=t;e.sub=s||"";e.w=sz[0];e.h=sz[1];e.x=Math.round(c[0]-sz[0]/2);e.y=Math.round(c[1]-sz[1]/2)}
  if(t==="start")PR.m.flows=PR.m.flows.filter(x=>!(x.t==="seq"&&x.to===e.id));if(t==="end")PR.m.flows=PR.m.flows.filter(x=>!(x.t==="seq"&&x.from===e.id));
  prCommit();
}

/* ---------- этап 3: варианты типа и поля 1С / детализации ---------- */
function prTypeOpts(e){const P=PR_NT[prNt(PR.m)],sup=PR_SUPPORT.has(e.t);return P.pal.filter(t=>t!=="|"&&t!=="note"&&t!=="pool"&&PR_SUPPORT.has(t)===sup)}
const PR_NO1C=new Set(["note","pool","fc_con","epc_xor","epc_and","epc_or","xor","and","or","evt","start","end","inter","data","store","epc_org"]);
function prSide3(e,ro){let h="";
  if(e.t==="i0_fn"){const I=e.icom||{},F=(k,n,ph)=>`<label class="prs-f">${n}<textarea data-pricom="${k}" rows="2"${ro} placeholder="${ph}">${esc(I[k]||"")}</textarea></label>`;
    h+=`<div class="prs-h2">Стрелки IDEF0 <small>— по одной на строку</small></div>`+F("i","Входы (слева)","Что преобразуется")+F("c","Управление (сверху)","Регламенты, договор, нормы")+F("o","Выходы (справа)","Результат")+F("m","Механизмы (снизу)","Кто и чем выполняет")}
  if(!PR_NO1C.has(e.t)){const fl=prFormsList();
    h+=`<div class="prs-h2">Связь с 1С</div><label class="prs-f">Объект 1С<input data-pre="obj" list="prObjL" value="${esc(e.obj||"")}"${ro} placeholder="Документ.ЗаказКлиента"><datalist id="prObjL">${prObjSuggest().map(o=>`<option value="${esc(o)}">`).join("")}</datalist></label>
      <label class="prs-f">Форма из конструктора<select data-prformsel${ro?" disabled":""}><option value="">— не выбрана —</option>${fl.map(f=>`<option value="${esc(f.id)}"${e.form===f.id?" selected":""}>${esc(f.title)}${f.proj?" · "+esc(f.proj):""}</option>`).join("")}</select></label>
      ${e.form?`<button type="button" class="prs-add" data-propenform>Открыть форму →</button>`:""}`}
  if(prIsAct(e.t)){const L=PR.list.filter(p=>p.id!==PR.cur);
    h+=`<div class="prs-h2">Детализация</div><label class="prs-f">Процесс нижнего уровня<select data-prlinksel${ro?" disabled":""}><option value="">— нет —</option>${L.map(p=>`<option value="${esc(p.id)}"${e.link===p.id?" selected":""}>${esc(p.title)}</option>`).join("")}</select></label>
      ${e.link?`<button type="button" class="prs-add" data-prdrill="${esc(e.link)}">Открыть детализацию →</button>`:""}`}
  return h}

/* ---------- правая панель ---------- */
function prRenderSide(){
  const S=$("#prSide");if(!S||$("#prc").hidden)return;
  const iss=PR.issues||[],tabs=`<div class="prs-tabs"><button type="button" data-prtab="props" class="${PR.tab==="props"?"on":""}">Свойства</button><button type="button" data-prtab="kpi" class="${PR.tab==="kpi"?"on":""}">Показатели</button><button type="button" data-prtab="check" class="${PR.tab==="check"?"on":""}">Проверка${iss.filter(r=>r.lvl!=="info").length?`<em>${iss.filter(r=>r.lvl!=="info").length}</em>`:""}</button></div>`;
  if(!PR.m){S.innerHTML=tabs+'<p class="p-note" style="padding:14px">Откройте или создайте процесс.</p>';return}
  if(S.contains(document.activeElement)&&document.activeElement.matches("input,textarea,select")&&!S.dataset.force)return;
  let body="";const ro=PR.ro?" disabled":"";
  if(PR.tab==="kpi"){const d=prDoc();body=prKpiHtml(d,prMetrics(PR.m),+(d&&d.runs)||0)}
  else if(PR.tab==="check"){
    body=iss.length?iss.map((r,i)=>`<div class="prs-iss-w"><button type="button" class="prs-iss ${r.lvl}" data-priss="${i}"><i></i><span><b>${esc(r.msg)}</b>${r.tip?`<small>${esc(r.tip)}</small>`:""}</span></button>${r.fix&&!PR.ro?`<button type="button" class="prs-fix" data-prfix="${i}">${r.fix.k==="pool"?"Поставить в пул":"Исправить"}</button>`:""}</div>`).join(""):'<div class="prs-ok"><b>Ошибок нет</b><p>Схема соответствует BPMN 2.0: у процесса есть начало и конец, все шаги связаны.</p></div>';
  }else{
    const e=PR.sel.length===1&&prEl(PR.sel[0]),f=PR.selFlow&&PR.m.flows.find(x=>x.id===PR.selFlow);
    if(f){const a=prEl(f.from),b=prEl(f.to);
      body=`<div class="prs-h">${f.t==="seq"?"Поток":f.t==="msg"?"Поток сообщений":"Связь"}</div><p class="prs-sub">${esc((a&&a.name)||PR_T[a.t])} → ${esc((b&&b.name)||PR_T[b.t])}</p>
        <label class="prs-f">${a&&prIsGw(a.t)?"Условие":"Подпись"}<input data-prf="name" value="${esc(f.name||"")}"${ro} placeholder="${a&&prIsGw(a.t)?"Например: Да, Сумма > 100 000":""}"></label>
        ${prNt(PR.m)==="idef0"&&f.t==="seq"?`<label class="prs-f">Куда входит стрелка<select data-prf="role"${ro}><option value=""${!f.role||f.role==="in"?" selected":""}>Вход</option><option value="ctrl"${f.role==="ctrl"?" selected":""}>Управление (сверху)</option><option value="mech"${f.role==="mech"?" selected":""}>Механизм (снизу)</option></select></label>`:""}
        ${f.t!=="assoc"&&prNt(PR.m)==="bpmn"?`<label class="prs-f">Тип<select data-prf="t"${ro}><option value="seq"${f.t==="seq"?" selected":""}>Обычный поток</option><option value="msg"${f.t==="msg"?" selected":""}>Поток сообщений</option></select></label>`:""}
        ${a&&(a.t==="xor"||a.t==="or")&&f.t==="seq"&&PR.m.flows.filter(x=>x.t==="seq"&&x.from===a.id).length>1?`<label class="prs-f">Вероятность этой ветки, %<input type="number" min="0" max="100" data-prf="p" value="${f.p??""}"${ro} placeholder="поровну между ветками"></label>`:""}
        ${a&&prIsGw(a.t)&&a.t!=="and"&&f.t==="seq"?`<label class="prs-ck"><input type="checkbox" data-prf="def"${f.def?" checked":""}${ro}>Поток по умолчанию («иначе»)</label>`:""}`}
    else if(e&&e.t==="pool"){body=`<div class="prs-h">Пул</div><label class="prs-f">Участник (организация, подразделение)<input data-pre="name" value="${esc(e.name||"")}"${ro}></label><div class="prs-h2">Дорожки — кто выполняет</div>`+
      e.lanes.map((l,i)=>`<div class="prs-lane"><input data-prlane="${l.id}" value="${esc(l.name||"")}" placeholder="Роль или исполнитель"${ro}><input class="rate" type="number" min="0" data-prrate="${l.id}" value="${l.rate??""}" placeholder="₽/ч" title="Ставка исполнителя, ₽ в час — для расчёта стоимости"${ro}>${PR.ro||e.lanes.length<2?"":`<button type="button" data-prlanedel="${l.id}" title="Удалить дорожку">×</button>`}</div>`).join("")+(PR.ro?"":'<button type="button" class="prs-add" data-pad="addlane">+ Дорожка</button>')}
    else if(e){const opts=e.t.indexOf("_")>0?prTypeOpts(e).map(t=>`<option value="${t}:"${e.t===t?" selected":""}>${esc(PR_T[t])}</option>`).join(""):prIsAct(e.t)?Object.entries(PR_TASKSUB).map(([k,v])=>`<option value="task:${k}"${e.t==="task"&&e.sub===k?" selected":""}>${v}</option>`).join("")+`<option value="sub:"${e.t==="sub"?" selected":""}>Подпроцесс</option>`
        :prIsEv(e.t)?PR_EVOK[e.t].map(s=>`<option value="${e.t}:${s}"${e.sub===s?" selected":""}>${PR_EVSUB[s]}</option>`).join(""):prIsGw(e.t)?["xor","and","or","evt"].map(t=>`<option value="${t}:"${e.t===t?" selected":""}>${PR_T[t]}</option>`).join(""):"";
      const ln=prLaneOf(PR.m,e),nums=PR.num&&prIsAct(e.t)?prNumbers(PR.m)[e.id]:0;
      body=`<div class="prs-h">${nums?`<span class="prs-n">${nums}</span>`:""}${PR_T[e.t]}</div>${ln&&ln.name?`<p class="prs-sub">Исполнитель: <b>${esc(ln.name)}</b></p>`:""}
        <label class="prs-f">Название<textarea data-pre="name" rows="2"${ro} placeholder="${prIsAct(e.t)?"Глагол + объект: «Проверить заявку»":prIsGw(e.t)?"Вопрос: «Товар в наличии?»":""}">${esc(e.name||"")}</textarea></label>
        ${opts?`<label class="prs-f">Вид<select data-prtype${ro}>${opts}</select></label>`:""}
        ${prIsAct(e.t)?`<div class="prs-row"><label class="prs-f">Выполнение, мин<input type="number" min="0" data-pren="dur" value="${e.dur??""}"${ro}></label><label class="prs-f">Ожидание, мин<input type="number" min="0" data-pren="wait" value="${e.wait??""}"${ro} title="Сколько шаг ждёт в очереди до начала"></label></div>`:e.t==="inter"?`<label class="prs-f">Ожидание, мин<input type="number" min="0" data-pren="wait" value="${e.wait??""}"${ro}></label>`:""}
        ${e.t!=="note"?`<label class="prs-f">Описание шага<textarea data-pre="doc" rows="4"${ro} placeholder="Что делается, какие документы 1С, сроки">${esc(e.doc||"")}</textarea></label>`:""}${prSide3(e,ro)}`}
    else if(PR.sel.length>1){body=`<div class="prs-h">Выделено: ${PR.sel.length}</div><p class="prs-sub">Перетаскивайте вместе, Delete — удалить, Ctrl+C / Ctrl+V — копия.</p>`}
    else{const d=prDoc()||{},st={t:PR.m.els.filter(e=>prIsAct(e.t)).length,g:PR.m.els.filter(e=>prIsGw(e.t)).length,l:PR.m.els.filter(e=>e.t==="pool").reduce((s,p)=>s+p.lanes.length,0)};
      body=`<div class="prs-h">Процесс</div><p class="prs-sub">Нотация: <b>${esc(PR_NT[prNt(PR.m)].n)}</b></p><label class="prs-f">Раздел<input data-prd="folder" value="${esc(d.folder||"")}"${ro} placeholder="Проект или клиент"></label><label class="prs-f">Описание<textarea data-prd="desc" rows="4"${ro} placeholder="Цель процесса, границы, владелец">${esc(d.desc||"")}</textarea></label>
        <div class="prs-stat"><span><b>${st.t}</b>шагов</span><span><b>${st.g}</b>развилок</span>${prNt(PR.m)==="bpmn"?`<span><b>${st.l}</b>дорожек</span>`:`<span><b>${PR.m.els.filter(e=>e.obj||e.form).length}</b>связей с 1С</span>`}</div>
        <div class="prs-h2">Быстрые клавиши</div><dl class="prs-keys"><dt>Tab</dt><dd>следующий шаг за выделенным</dd><dt>Shift+Tab</dt><dd>развилка</dd><dt>Enter</dt><dd>подписать</dd><dt>Двойной щелчок</dt><dd>по пустому месту — новый шаг</dd><dt>Delete</dt><dd>удалить</dd><dt>Ctrl+Z / Ctrl+Y</dt><dd>отменить / вернуть</dd><dt>Ctrl+D</dt><dd>копия рядом</dd><dt>Пробел + мышь</dt><dd>сдвинуть холст</dd><dt>Ctrl + колесо</dt><dd>масштаб</dd></dl>
        ${d.upBy?`<p class="prs-sub" style="margin-top:14px">Изменил ${esc(d.upBy)}, ${dcTime(d.updatedAt)}</p>`:""}`}
  }
  S.innerHTML=tabs+`<div class="prs-body">${body}</div>`;
}

/* быстрые исправления из «Проверки» */
function prApplyFix(fx){if(PR.ro)return;
  if(fx.k==="pool"){const e=prEl(fx.id),p=prEl(fx.pool);if(!e||!p)return;
    /* дорожка — та же, что у соседнего по стрелке шага */
    const nb=PR.m.flows.filter(f=>f.t==="seq"&&(f.from===e.id||f.to===e.id)).map(f=>prEl(f.from===e.id?f.to:f.from)).find(o=>o&&prPoolOf(PR.m,o)===p);
    const L=prLaneRects(p),ln=(nb&&prLaneOf(PR.m,nb))||p.lanes[0],r=L.find(x=>x.id===ln.id)||L[0];
    /* ставим сразу после предыдущего по стрелке шага; если место занято — раздвигаем схему вправо */
    const pr=PR.m.flows.filter(f=>f.t==="seq"&&f.to===e.id).map(f=>prEl(f.from)).find(o=>o&&prPoolOf(PR.m,o)===p);
    const inP=PR.m.els.filter(o=>o.t!=="pool"&&prPoolOf(PR.m,o)===p);
    e.y=Math.round(r.y+r.h/2-e.h/2);e.x=pr?Math.round(pr.x+pr.w+60):Math.max(e.x,p.x+PR_HEAD*2+20);
    if(!prFree(e)){const x0=e.x-10,sh=e.w+60;inP.forEach(o=>{if(o!==e&&o.x>=x0)o.x+=sh})}
    for(const dy of[0,-110,110]){e.y+=dy;if(prFree(e))break;e.y-=dy}
    const mx=Math.max(...inP.concat([e]).map(o=>o.x+o.w));if(mx+50>p.x+p.w)p.w=Math.round(mx+60-p.x);
    PR.sel=[e.id];PR.selFlow=null;prCommit();toast("Шаг перенесён в пул — в дорожку «"+(ln.name||"без названия")+"»")}}

/* ---------- выгрузка и загрузка ---------- */
const prFile=ext=>(PR.title||"Процесс").replace(/[\\/:*?"<>|]+/g," ").trim().slice(0,80)+"."+ext;
async function prExport(k){
  if(!PR.m)return;
  if(k==="bpmn"&&prNt(PR.m)!=="bpmn"){toast("Формат BPMN — только для схем BPMN. Выгрузите картинку SVG или PNG");return}
  if(k==="bpmn")return saveFile(prFile("bpmn"),new Blob([prToXml(PR.m,PR.title)],{type:"application/xml"}));
  const svg=prStandalone(PR.m,PR.title,PR.num?prNumbers(PR.m):null);
  if(k==="svg")return saveFile(prFile("svg"),new Blob([svg],{type:"image/svg+xml"}));
  if(k==="png"){try{const im=new Image(),u=URL.createObjectURL(new Blob([svg],{type:"image/svg+xml"}));await new Promise((ok,no)=>{im.onload=ok;im.onerror=no;im.src=u});
    const c=document.createElement("canvas"),s=2;c.width=im.width*s;c.height=im.height*s;const x=c.getContext("2d");x.scale(s,s);x.drawImage(im,0,0);URL.revokeObjectURL(u);
    const b=await new Promise(r=>c.toBlob(r,"image/png"));return saveFile(prFile("png"),b)}catch(e){toast("Не удалось сделать картинку")}}
}
function prImport(){const i=document.createElement("input");i.type="file";i.accept=".bpmn,.xml,application/xml,text/xml";
  i.onchange=async()=>{const f=i.files[0];if(!f)return;try{const r=prFromXml(await f.text());await prCreate(r.title||f.name.replace(/\.(bpmn|xml)$/i,""),r.model,"");prFit();toast("Схема загружена: "+r.model.els.filter(e=>prIsNode(e.t)).length+" элементов")}catch(e){toast("Не удалось загрузить: "+e.message)}};i.click()}

/* ---------- мышь и клавиатура ---------- */
(function prWire(){
  const A=$("#prc");if(!A)return;const svg=$("#prSvg"),stage=$("#prStage");
  $("#prLogo").onclick=()=>{prSaveNow();A.hidden=true;openApps()};
  $("#prTitle").oninput=e=>{PR.title=e.target.value;prSaveSoon()};
  $("#prNum").onclick=()=>{PR.num=!PR.num;prSaveUi();prDraw()};
  $("#prLay").onclick=()=>{if(PR.ro||!PR.m)return;prLayout(PR.m);prCommit();prFit();toast("Схема выровнена")};
  $("#prChk").onclick=()=>{PR.tab="check";prRenderSide()};
  $("#prPlayB").onclick=()=>{if(PR.play)prPlayStop();else prPlayStart()};
  $("#prImp").onclick=()=>{$("#prExp").open=false;prImport()};
  $("#prExpM").onclick=e=>{const b=e.target.closest("[data-prexp]");if(b){$("#prExp").open=false;prExport(b.dataset.prexp)}};
  $("#prZoomIn").onclick=()=>prZoom(1.2);$("#prZoomOut").onclick=()=>prZoom(1/1.2);$("#prFitB").onclick=prFit;
  /* палитра: щелчок — выбрать, затем щелчок по холсту; или перетащить */
  $("#prPal").addEventListener("mousedown",e=>{const b=e.target.closest("[data-prtool]");if(!b||PR.ro||!PR.m)return;e.preventDefault();
    const t=b.dataset.prtool;PR.tool=PR.tool===t?null:t;$$("#prPal [data-prtool]").forEach(x=>x.classList.toggle("on",x.dataset.prtool===PR.tool));
    if(PR.tool){PR.drag={mode:"ghost",x1:-1e5,y1:-1e5,fromPal:true}}});
  A.addEventListener("click",e=>{const b=e.target.closest("[data-pract]");if(b){const a=b.dataset.pract;if(a==="new")prNewDialog();if(a==="import")prImport();return}
    const it=e.target.closest("[data-prid]"),dup=e.target.closest("[data-prdup]"),del=e.target.closest("[data-prdel]");
    if(dup){e.stopPropagation();const d=PR.list.find(p=>p.id===dup.dataset.prdup);if(d)prCreate(d.title+" (копия)",JSON.parse(JSON.stringify(d.model||prEmpty())),d.folder);return}
    if(del){e.stopPropagation();const d=PR.list.find(p=>p.id===del.dataset.prdel);if(!d)return;modal("Удалить процесс?",`<p>«${esc(d.title)}» будет удалён без возможности восстановления.</p>`,[["Отмена",null],["Удалить",()=>{prDelDoc(d.id);PR.list=PR.list.filter(p=>p.id!==d.id);if(PR.cur===d.id){PR.cur=null;PR.m=null;prRenderEmpty()}prRenderList()},true]]);return}
    if(it){prOpen(it.dataset.prid);return}
    const pd=e.target.closest("[data-pad]");if(pd){prPadAct(pd.dataset.pad,pd);return}
    const pp=e.target.closest("[data-pp]");if(pp){const a=pp.dataset.pp;if(a==="next")prPlayNext();if(a==="back")prPlayBack();if(a==="stop")prPlayStop();if(a==="restart")prPlayStart();
      if(a==="full"){const st=$("#prc");if(document.fullscreenElement)document.exitFullscreen().catch(()=>{});else st.requestFullscreen&&st.requestFullscreen().catch(()=>{});setTimeout(()=>{prPlayShow()},300)}
      if(a==="auto"){const P=PR.play;P.auto=!P.auto;clearInterval(P.timer);if(P.auto)P.timer=setInterval(()=>{if(!PR.play||PR.play.choose||!PR.play.cur){if(PR.play&&!PR.play.cur){clearInterval(P.timer);P.auto=false}return}prPlayNext()},1900);prPlayShow()}return}
    const pc=e.target.closest("[data-ppch]");if(pc){prPlayNext(pc.dataset.ppch);return}
    const mo=e.target.closest("[data-prmore]");if(mo){$("#prMore").open=false;const a=mo.dataset.prmore;if(a==="raci")prRaciDialog();if(a==="reg")prMakeReg();if(a==="tobe")prMakeToBe();if(a==="cmp")prCompare();if(a==="obj")prObjDialog();return}
    const of=e.target.closest("[data-propenform]");if(of){const el=prEl(PR.sel[0]);if(el&&el.form)prOpenForm(el.form);return}
    const dd=e.target.closest("[data-prdrill]");if(dd&&!e.target.closest("svg")){prOpenLinked(dd.dataset.prdrill);return}
    const ty=e.target.closest("[data-prty]");if(ty){$("#prMenu").hidden=true;prApplyType(ty.dataset.prty);return}
    const tb=e.target.closest("[data-prtab]");if(tb){PR.tab=tb.dataset.prtab;prRenderSide();return}
    const fx=e.target.closest("[data-prfix]");if(fx){const r=(PR.issues||[])[+fx.dataset.prfix];if(r&&r.fix)prApplyFix(r.fix);return}
    const is=e.target.closest("[data-priss]");if(is){const r=(PR.issues||[])[+is.dataset.priss];if(r&&r.ids.length){const fl=PR.m.flows.find(f=>f.id===r.ids[0]);if(fl){PR.selFlow=fl.id;PR.sel=[]}else{PR.sel=r.ids.filter(id=>prEl(id)).slice(0,1);PR.selFlow=null}prCenterOn(r.ids);prDraw()}return}
    const ld=e.target.closest("[data-prlanedel]");if(ld){const p=prEl(PR.sel[0]);if(p&&p.lanes.length>1){p.lanes=p.lanes.filter(l=>l.id!==ld.dataset.prlanedel);p.h=p.lanes.reduce((s,l)=>s+l.h,0);prCommit()}return}
    if(!e.target.closest("#prMenu"))$("#prMenu").hidden=true;
  });
  A.addEventListener("input",e=>{const t=e.target;
    if(t.id==="prcQ"){PR.q=t.value;PR.qf=true;prRenderList();return}
    const el=prEl(PR.sel[0]);
    if(t.dataset.pre&&el){el[t.dataset.pre]=t.value;clearTimeout(PR.inT);PR.inT=setTimeout(()=>{const s=$("#prSide");s.dataset.force="";prCommitQuiet()},350);prDrawQuiet()}
    if(t.dataset.prlane&&el){const l=el.lanes.find(z=>z.id===t.dataset.prlane);if(l){l.name=t.value;prDrawQuiet();clearTimeout(PR.inT);PR.inT=setTimeout(prCommitQuiet,350)}}
    if(t.dataset.pren&&el){el[t.dataset.pren]=t.value===""?"":Math.max(0,+t.value);clearTimeout(PR.inT);PR.inT=setTimeout(prCommitQuiet,400);return}
    if(t.dataset.prrate&&el){const l=el.lanes.find(z=>z.id===t.dataset.prrate);if(l){l.rate=t.value===""?"":Math.max(0,+t.value);clearTimeout(PR.inT);PR.inT=setTimeout(prCommitQuiet,400)}return}
    if(t.dataset.pricom&&el){el.icom=Object.assign({},el.icom||{},{[t.dataset.pricom]:t.value});prDrawQuiet();clearTimeout(PR.inT);PR.inT=setTimeout(prCommitQuiet,400);return}
    if(t.dataset.prf==="p"){const f=PR.m.flows.find(x=>x.id===PR.selFlow);if(f){f.p=t.value===""?undefined:Math.min(100,Math.max(0,+t.value));clearTimeout(PR.inT);PR.inT=setTimeout(prCommitQuiet,400)}return}
    if(t.dataset.prf==="name"){const f=PR.m.flows.find(x=>x.id===PR.selFlow);if(f){f.name=t.value;prDrawQuiet();clearTimeout(PR.inT);PR.inT=setTimeout(prCommitQuiet,350)}}
    if(t.dataset.prd){const d=prDoc();if(d){d[t.dataset.prd]=t.value;clearTimeout(PR.inT);PR.inT=setTimeout(()=>{prSaveNow();if(t.dataset.prd==="runs"){$("#prSide").dataset.force="1";prRenderSide();$("#prSide").dataset.force="";const n=$('[data-prd="runs"]');if(n){n.focus();n.setSelectionRange&&0}}},700)}}});
  A.addEventListener("change",e=>{const t=e.target;
    if(t.hasAttribute("data-prtype")){prApplyType(t.value);return}
    if(t.hasAttribute("data-prformsel")){const el=prEl(PR.sel[0]);if(el){const f=prFormsList().find(x=>x.id===t.value);if(f){el.form=f.id;el.formTitle=f.title}else{delete el.form;delete el.formTitle}$("#prSide").dataset.force="1";prCommit();$("#prSide").dataset.force=""}return}
    if(t.hasAttribute("data-prlinksel")){const el=prEl(PR.sel[0]);if(el){if(t.value)el.link=t.value;else delete el.link;$("#prSide").dataset.force="1";prCommit();$("#prSide").dataset.force=""}return}
    if(t.dataset.prf==="role"){prApplyType("role:"+t.value);return}
    if(t.dataset.prf==="t"){const f=PR.m.flows.find(x=>x.id===PR.selFlow);if(f){f.t=t.value;prCommit()}}
    if(t.dataset.prf==="def"){prApplyType("def")}});
  /* перерисовка без пересборки правой панели (когда печатают в ней) */
  window.prDrawQuiet=()=>{const a=document.activeElement;prDraw();};
  window.prCommitQuiet=()=>{const s=JSON.stringify(PR.m);if(PR.hist[PR.hi]===s)return;PR.hist=PR.hist.slice(0,PR.hi+1);PR.hist.push(s);PR.hi=PR.hist.length-1;prSaveSoon();prDraw()};

  svg.addEventListener("mousedown",ev=>{
    if(!PR.m)return;ev.preventDefault();svg.focus({preventScroll:true});$("#prMenu").hidden=true;if(PR.edit)prEndEdit(true);
    const p=prPt(ev),t=ev.target;
    if(ev.button===1||ev.button===2||PR.space){ev.preventDefault();PR.drag={mode:"pan",sx:ev.clientX,sy:ev.clientY,vx:PR.V.x,vy:PR.V.y};svg.classList.add("panning");return}
    if(ev.button!==0)return;
    if(PR.tool&&!PR.ro){const t2=PR.tool;prPlace(t2,p.x,p.y);return}
    const h=t.closest("[data-h]");
    if(h&&!PR.ro){const e=prEl(PR.sel[0]);PR.drag={mode:"resize",h:h.dataset.h,id:e.id,x0:p.x,y0:p.y,w0:e.w,h0:e.h,lanes0:e.lanes?e.lanes.map(l=>l.h):null,moved:false};return}
    const dr=t.closest("[data-drill]");if(dr&&!PR.drag){prOpenLinked(dr.getAttribute("data-drill"));return}
    const b1=t.closest(".pr-b1c");if(b1){const g1=b1.closest("[data-id]"),e1=g1&&prEl(g1.dataset.id);if(e1&&e1.form&&(ev.ctrlKey||ev.metaKey||PR.ro)){prOpenForm(e1.form);return}}
    const ln=t.closest(".pr-lane");const g=t.closest("[data-id]"),fl=t.closest("[data-fid]"),bd=t.closest("[data-badid]");
    if(bd){PR.sel=[bd.dataset.badid];PR.selFlow=null;PR.tab="check";prDraw();return}
    if(fl&&!g){PR.selFlow=fl.dataset.fid;PR.sel=[];prDraw();return}
    if(g){const id=g.dataset.id,e=prEl(id);
      if(ev.shiftKey||ev.ctrlKey||ev.metaKey){PR.sel=PR.sel.includes(id)?PR.sel.filter(x=>x!==id):PR.sel.concat(id);PR.selFlow=null;prDraw();return}
      if(!PR.sel.includes(id))PR.sel=[id];PR.selFlow=null;
      if(PR.ro){prDraw();return}
      /* что двигаем: выделенное + содержимое пулов */
      const ids=new Set(PR.sel);PR.sel.forEach(sid=>{const s=prEl(sid);if(s&&s.t==="pool")PR.m.els.forEach(o=>{if(o.t!=="pool"&&prPoolOf(PR.m,o)===s)ids.add(o.id)})});
      PR.drag={mode:"move",x0:p.x,y0:p.y,start:[...ids].map(i=>{const o=prEl(i);return[i,o.x,o.y]}),moved:false,main:id,lane:ln?{pool:ln.dataset.pool,id:ln.dataset.lane}:null};prDraw();return}
    /* пустое место — рамка выделения */
    PR.sel=[];PR.selFlow=null;PR.drag={mode:"band",x0:p.x,y0:p.y,x1:p.x,y1:p.y,add:ev.shiftKey};prDraw();
  });
  window.addEventListener("mousemove",ev=>{
    const D=PR.drag;if(!D||$("#prc").hidden)return;const p=prPt(ev);
    if(D.mode==="pan"){PR.V.x=D.vx+ev.clientX-D.sx;PR.V.y=D.vy+ev.clientY-D.sy;prDraw();return}
    if(D.mode==="ghost"){D.x1=p.x;D.y1=p.y;const r=stage.getBoundingClientRect();if(ev.clientX>r.left+60&&ev.buttons&1&&D.fromPal)D.dragging=true;prDraw();return}
    if(D.mode==="band"){D.x1=p.x;D.y1=p.y;const x1=Math.min(D.x0,D.x1),x2=Math.max(D.x0,D.x1),y1=Math.min(D.y0,D.y1),y2=Math.max(D.y0,D.y1);
      PR.sel=PR.m.els.filter(e=>e.x>=x1&&e.x+e.w<=x2&&e.y>=y1&&e.y+e.h<=y2).map(e=>e.id);prDraw();return}
    if(D.mode==="connect"){D.x1=p.x;D.y1=p.y;const o=prHitEl(p.x,p.y,[D.from]);D.over=o?o.id:null;prDraw();return}
    if(D.mode==="resize"){const e=prEl(D.id),dx=p.x-D.x0,dy=p.y-D.y0;D.moved=true;
      if(D.h==="pr")e.w=Math.max(300,Math.round(D.w0+dx));
      else if(D.h==="pb"){const last=e.lanes[e.lanes.length-1];last.h=Math.max(70,Math.round(D.lanes0[D.lanes0.length-1]+dy));e.h=e.lanes.reduce((s,l)=>s+l.h,0)}
      else if(D.h.startsWith("lane:")){const i=+D.h.slice(5);e.lanes[i].h=Math.max(70,Math.round(D.lanes0[i]+dy));e.h=e.lanes.reduce((s,l)=>s+l.h,0)}
      else if(D.h==="er"){e.w=Math.max(prIsAct(e.t)?80:60,Math.round((D.w0+dx)/5)*5);e.h=Math.max(prIsAct(e.t)?50:30,Math.round((D.h0+dy)/5)*5)}
      prDraw();return}
    if(D.mode==="move"){let dx=p.x-D.x0,dy=p.y-D.y0;if(!D.moved&&Math.hypot(dx,dy)*PR.V.k<3)return;D.moved=true;D.guides=[];
      const main=prEl(D.main),st=D.start.find(s=>s[0]===D.main);
      if(main&&main.t!=="pool"){   // направляющие по центрам соседей
        const cx=st[1]+main.w/2+dx,cy=st[2]+main.h/2+dy,others=PR.m.els.filter(o=>o.t!=="pool"&&!D.start.some(s=>s[0]===o.id)),tol=7/PR.V.k;
        let bx=null,by=null;others.forEach(o=>{const ox=prCx(o),oy=prCy(o);if(Math.abs(ox-cx)<tol&&(bx===null||Math.abs(ox-cx)<Math.abs(bx-cx)))bx=ox;if(Math.abs(oy-cy)<tol&&(by===null||Math.abs(oy-cy)<Math.abs(by-cy)))by=oy});
        if(bx!==null){dx+=bx-cx;const ys=others.filter(o=>Math.abs(prCx(o)-bx)<1).map(prCy).concat(cy);D.guides.push({v:bx,a:Math.min(...ys),b:Math.max(...ys)})}else dx=Math.round((st[1]+dx)/5)*5-st[1];
        if(by!==null){dy+=by-cy;const xs=others.filter(o=>Math.abs(prCy(o)-by)<1).map(prCx).concat(cx);D.guides.push({h:by,a:Math.min(...xs),b:Math.max(...xs)})}else dy=Math.round((st[2]+dy)/5)*5-st[2]}
      D.start.forEach(([i,x,y])=>{const o=prEl(i);if(o){o.x=Math.round(x+dx);o.y=Math.round(y+dy)}});prDraw()}
  });
  window.addEventListener("mouseup",ev=>{
    const D=PR.drag;if(!D)return;svg.classList.remove("panning");
    if(D.mode==="ghost"){if(D.dragging){const r=svg.getBoundingClientRect();PR.drag=null;if(ev.clientX>r.left&&ev.clientY>r.top&&ev.clientX<r.right&&ev.clientY<r.bottom){const p=prPt(ev);prPlace(PR.tool,p.x,p.y)}else{PR.tool=null;$$("#prPal [data-prtool]").forEach(x=>x.classList.remove("on"));prDraw()}}return}
    PR.drag=null;
    if(D.mode==="connect"){const a=prEl(D.from),p=prPt(ev),b=prHitEl(p.x,p.y,[D.from]);
      if(a&&b){const f=prLink(a,b);if(f){PR.selFlow=null;prCommit();if(prIsGw(a.t)&&a.t!=="and"&&f.t==="seq")prStartEdit(f.id,true)}else prDraw()}
      else if(a&&Math.hypot(p.x-prCx(a),p.y-prCy(a))>60&&!["data","store","note"].includes(a.t)){const e=prNew("task",p.x,p.y);PR.m.els.push(e);prGrowPool(e);prLink(a,e);PR.sel=[e.id];prCommit();prStartEdit(e.id)}
      else prDraw();return}
    if(D.mode==="move"&&D.moved){prGrowPools(D.start.map(s=>s[0]));prCommit();return}
    if(D.mode==="resize"&&D.moved){prCommit();return}
    prDraw();
  });
  svg.addEventListener("dblclick",ev=>{if(!PR.m||PR.ro)return;const t=ev.target,p=prPt(ev);
    const ln=t.closest(".pr-lane");if(ln){prStartEdit(null,false,{pool:ln.dataset.pool,id:ln.dataset.lane});return}
    const g=t.closest("[data-id]"),fl=t.closest("[data-fid]");
    if(g){const e=prEl(g.dataset.id);if(e.t==="pool"&&p.x>e.x+PR_HEAD){const e2=prNew(PR_NT[prNt(PR.m)].next,p.x,p.y);PR.m.els.push(e2);PR.sel=[e2.id];prCommit();prStartEdit(e2.id);return}prStartEdit(g.dataset.id);return}
    if(fl){prStartEdit(fl.dataset.fid,true);return}
    const e=prNew(PR_NT[prNt(PR.m)].next,p.x,p.y);PR.m.els.push(e);PR.sel=[e.id];prCommit();prStartEdit(e.id)});
  svg.addEventListener("contextmenu",e=>e.preventDefault());
  stage.addEventListener("wheel",ev=>{if(!PR.m||!svg.contains(ev.target)&&ev.target!==stage)return;ev.preventDefault();const r=svg.getBoundingClientRect();
    if(ev.ctrlKey||ev.metaKey)prZoom(Math.exp(-ev.deltaY*0.0022),ev.clientX-r.left,ev.clientY-r.top);
    else{PR.V.x-=ev.shiftKey?ev.deltaY:ev.deltaX;PR.V.y-=ev.shiftKey?0:ev.deltaY;prDraw()}},{passive:false});
  /* контекстная панель: связь тянется мышью */
  $("#prPad").addEventListener("mousedown",ev=>{const b=ev.target.closest('[data-pad="link"]');if(!b)return;ev.preventDefault();const p=prPt(ev);PR.drag={mode:"connect",from:PR.sel[0],x1:p.x,y1:p.y};prDraw()});
  const ta=$("#prEdit");
  ta.addEventListener("keydown",ev=>{
    if(ev.key==="Escape"){ev.preventDefault();prEndEdit(false)}
    else if(ev.key==="Enter"&&!ev.shiftKey){ev.preventDefault();prEndEdit(true)}
    else if(ev.key==="Tab"){ev.preventDefault();const E=PR.edit;prEndEdit(true);const e=E&&!E.isFlow&&!E.lane&&prEl(E.id);if(e&&e.t!=="end"&&e.t!=="pool"&&!PR_SUPPORT.has(e.t))prAppend(e,prNextT(e,ev.shiftKey))}});
  ta.addEventListener("blur",()=>{if(PR.edit)prEndEdit(true)});
  document.addEventListener("keydown",ev=>{
    if($("#prc").hidden||!PR.m||$(".modal"))return;const tg=ev.target;
    if(PR.play&&!(tg.matches&&tg.matches("input,textarea"))){if(ev.key===" "||ev.key==="ArrowRight"||ev.key==="Enter"){ev.preventDefault();if(!PR.play.choose)prPlayNext();}else if(ev.key==="ArrowLeft"){ev.preventDefault();prPlayBack()}else if(ev.key==="Escape")prPlayStop();return}if(tg.matches&&tg.matches("input,textarea,select")&&tg!==svg)return;
    if(ev.key===" "&&!PR.space){PR.space=true;svg.classList.add("pan");ev.preventDefault();return}
    const ctrl=ev.ctrlKey||ev.metaKey,k=ev.key.toLowerCase();
    if(k==="escape"){PR.tool=null;$$("#prPal [data-prtool]").forEach(x=>x.classList.remove("on"));PR.drag=null;$("#prMenu").hidden=true;PR.sel=[];PR.selFlow=null;prDraw();return}
    if(ctrl&&(k==="z"||k==="я")&&!ev.shiftKey){ev.preventDefault();prUndo();return}
    if(ctrl&&(k==="y"||k==="н"||(k==="z"||k==="я")&&ev.shiftKey)){ev.preventDefault();prRedo();return}
    if(ctrl&&(k==="a"||k==="ф")){ev.preventDefault();PR.sel=PR.m.els.map(e=>e.id);prDraw();return}
    if(k==="+"||k==="="){prZoom(1.2);return}if(k==="-"){prZoom(1/1.2);return}if(k==="0"&&!ctrl){prFit();return}
    if(PR.ro)return;
    if(k==="delete"||k==="backspace"){ev.preventDefault();prDelete();return}
    if(ctrl&&(k==="c"||k==="с")){const ids=new Set(PR.sel);PR.clip={els:PR.m.els.filter(e=>ids.has(e.id)),flows:PR.m.flows.filter(f=>ids.has(f.from)&&ids.has(f.to))};return}
    if(ctrl&&(k==="v"||k==="м")&&PR.clip){ev.preventDefault();prPaste(PR.clip);return}
    if(ctrl&&(k==="d"||k==="в")){ev.preventDefault();const ids=new Set(PR.sel);prPaste({els:PR.m.els.filter(e=>ids.has(e.id)),flows:PR.m.flows.filter(f=>ids.has(f.from)&&ids.has(f.to))});return}
    if(k==="tab"){ev.preventDefault();const e=PR.sel.length===1&&prEl(PR.sel[0]);if(e&&prIsNode(e.t)&&e.t!=="end"&&!PR_SUPPORT.has(e.t))prAppend(e,prNextT(e,ev.shiftKey));else if(!PR.sel.length){const st=PR.m.els.find(x=>prIsStart(PR.m,x));if(st){PR.sel=[st.id];prDraw()}}return}
    if(k==="enter"||k==="f2"){ev.preventDefault();if(PR.selFlow)prStartEdit(PR.selFlow,true);else if(PR.sel.length===1)prStartEdit(PR.sel[0]);return}
    if(k.startsWith("arrow")&&PR.sel.length){ev.preventDefault();const d=ev.shiftKey?10:1,dx=k==="arrowleft"?-d:k==="arrowright"?d:0,dy=k==="arrowup"?-d:k==="arrowdown"?d:0;PR.sel.forEach(id=>{const e=prEl(id);e.x+=dx;e.y+=dy});clearTimeout(PR.arT);prDraw();PR.arT=setTimeout(prCommit,400)}
  });
  document.addEventListener("keyup",ev=>{if(ev.key===" "){PR.space=false;svg.classList.remove("pan")}});
  window.addEventListener("resize",()=>{if(!$("#prc").hidden&&PR.m)prDraw()});
})();
function prGrowPools(ids){ids.forEach(id=>{const e=prEl(id);if(e&&e.t!=="pool")prGrowPool(e)})}
function prPlace(t,x,y){
  PR.tool=null;PR.drag=null;$$("#prPal [data-prtool]").forEach(b=>b.classList.remove("on"));
  if(t==="pool"){const p=prPool(Math.round(x-40),Math.round(y-60),"",["Исполнитель 1","Исполнитель 2"]);p.lanes.forEach(l=>l.h=140);p.h=280;
    const free=PR.m.els.filter(e=>e.t!=="pool"&&!prPoolOf(PR.m,e));
    if(!PR.m.els.some(e=>e.t==="pool")&&free.length){   // первый пул — сразу вокруг уже нарисованного
      const b=prBBox({els:free,flows:PR.m.flows.filter(f=>free.some(e=>e.id===f.from)&&free.some(e=>e.id===f.to))});p.x=Math.round(b.x-PR_HEAD*2-30);p.y=Math.round(b.y-50);p.w=Math.round(b.w+PR_HEAD*2+90);
      const h=Math.max(280,Math.round(b.h+100));p.lanes.forEach(l=>l.h=Math.round(h/2));p.h=p.lanes.reduce((s,l)=>s+l.h,0)}
    PR.m.els.unshift(p);PR.sel=[p.id];prCommit();prStartEdit(p.id);return}
  const e=prNew(t,x,y,{sub:"",name:""});PR.m.els.push(e);prGrowPool(e);PR.sel=[e.id];PR.selFlow=null;prCommit();
  if(t!=="data"&&t!=="store"||true)prStartEdit(e.id);
}
function prPaste(c){
  if(!c||!c.els.length)return;const map={};const els=c.els.filter(e=>e.t!=="pool").map(e=>{const n=Object.assign(JSON.parse(JSON.stringify(e)),{id:prId("el"),x:e.x+40,y:e.y+40});map[e.id]=n.id;return n});
  PR.m.els.push(...els);c.flows.forEach(f=>{if(map[f.from]&&map[f.to])PR.m.flows.push(Object.assign({},f,{id:prId("fl"),from:map[f.from],to:map[f.to]}))});
  PR.sel=els.map(e=>e.id);prCommit();
}
function prPadAct(a,btn){
  const e=prEl(PR.sel[0]);if(!e||PR.ro)return;
  if(a.startsWith("a:")){prAppend(e,a.slice(2));return}
  if(a.startsWith("o:")){prAttach(e,a.slice(2));return}
  if(a==="note"){const n=prNew("note",e.x+e.w+90,e.y-40);PR.m.els.push(n);PR.m.flows.push({id:prId("fl"),t:"assoc",from:n.id,to:e.id,name:""});PR.sel=[n.id];prCommit();prStartEdit(n.id);return}
  if(a==="type"){prTypeMenu(btn);return}
  if(a==="del"){prDelete();return}
  if(a==="addlane"){const p=e.t==="pool"?e:prPoolOf(PR.m,e);if(!p)return;if(p.lanes.length===1&&!p.lanes[0].name)p.lanes[0].name="Исполнитель 1";p.lanes.push({id:prId("lane"),name:"Исполнитель "+(p.lanes.length+1),h:140});p.h=p.lanes.reduce((s,l)=>s+l.h,0);prCommit();return}
}

/* --- «Процессы», этап 2: показатели, ответственность, регламент, «как есть / как будет», проигрывание --- */
const prFmtMin=m=>{m=Math.round(m||0);if(m<60)return m+" мин";const h=Math.floor(m/60),r=m%60;if(h<24)return h+" ч"+(r?" "+r+" мин":"");const d=Math.floor(h/24),hh=h%24;return d+" дн"+(hh?" "+hh+" ч":"")};
const prMoney=v=>Math.round(v).toLocaleString("ru-RU")+" ₽";
const prAuto=e=>["service","script","rule","send","receive"].includes(e.sub);
/* лента по исполнителю и ставка */
function prLaneById(m,id){for(const p of m.els.filter(e=>e.t==="pool")){const l=p.lanes.find(x=>x.id===id);if(l)return Object.assign({pool:p},l)}return null}
function prAllLanes(m){const out=[];m.els.filter(e=>e.t==="pool").sort((a,b)=>a.y-b.y).forEach(p=>{const named=p.lanes.length>1||p.lanes[0].name;(named?p.lanes:[{id:p.lanes[0].id,name:p.name||"Участник",rate:p.lanes[0].rate}]).forEach(l=>out.push({id:l.id,name:l.name||p.name||"Дорожка",rate:+l.rate||0,pool:p}))});return out}
/* ---------- расчёт: вероятность дойти до шага, время прибытия, трудозатраты, стоимость ---------- */
function prMetrics(m){
  const nodes=m.els.filter(e=>prIsNode(e.t)),byId=Object.fromEntries(nodes.map(e=>[e.id,e]));
  const seq=m.flows.filter(f=>f.t==="seq"&&byId[f.from]&&byId[f.to]);
  const outs={},ins={};nodes.forEach(e=>{outs[e.id]=[];ins[e.id]=[]});seq.forEach(f=>{outs[f.from].push(f);ins[f.to].push(f)});
  /* прямые рёбра (без возвратов) */
  const st={},fwd=new Set(),back=[];const order=nodes.slice().sort((a,b)=>(a.t==="start"?0:1)-(b.t==="start"?0:1)||a.x-b.x);
  const dfs=id=>{st[id]=1;outs[id].forEach(f=>{if(st[f.to]===1){back.push(f);return}fwd.add(f.id);if(!st[f.to])dfs(f.to)});st[id]=2};order.forEach(e=>{if(!st[e.id])dfs(e.id)});
  const w=f=>{const a=byId[f.from],o=outs[a.id].filter(x=>fwd.has(x.id)||back.includes(x));if(o.length<=1||prIsAnd(a.t))return 1;
    const given=o.filter(x=>x.p!==undefined&&x.p!==""&&!isNaN(+x.p));const rest=o.filter(x=>!given.includes(x)),left=Math.max(0,100-given.reduce((s,x)=>s+ +x.p,0));
    return(given.includes(f)?+f.p:(rest.length?left/rest.length:0))/100};
  /* доля повторов из‑за возвратов на доработку: 1/(1−p) для шагов внутри петли (оценка) */
  const loopK={};back.forEach(f=>{const p=Math.min(.9,w(f));if(p<=0)return;const body=new Set(),stack=[f.to];while(stack.length){const id=stack.pop();if(body.has(id))continue;body.add(id);if(id===f.from)continue;outs[id].filter(x=>fwd.has(x.id)).forEach(x=>stack.push(x.to))}
    if(body.has(f.from))body.forEach(id=>loopK[id]=(loopK[id]||1)*(1/(1-p)))});
  const indeg={};nodes.forEach(e=>indeg[e.id]=ins[e.id].filter(f=>fwd.has(f.id)).length);
  const P={},T={},q=nodes.filter(e=>!indeg[e.id]),starts=nodes.filter(e=>prIsStart(m,e));
  q.forEach(e=>{P[e.id]=prIsStart(m,e)?1/Math.max(1,starts.length):0;T[e.id]=0});
  const dur=e=>(+e.dur||0)*(loopK[e.id]||1),wait=e=>(+e.wait||0)*(loopK[e.id]||1);
  const tout=id=>T[id]+dur(byId[id])+wait(byId[id]);
  const done=new Set();const acc={};nodes.forEach(e=>acc[e.id]=[]);
  while(q.length){const e=q.shift();if(done.has(e.id))continue;done.add(e.id);
    if(acc[e.id].length){const a=acc[e.id];
      if(prIsAnd(e.t)&&a.length>1){P[e.id]=Math.max(...a.map(x=>x.p));T[e.id]=Math.max(...a.map(x=>x.t))}
      else{const sp=a.reduce((s,x)=>s+x.p,0);P[e.id]=Math.min(1,sp);T[e.id]=sp?a.reduce((s,x)=>s+x.p*x.t,0)/sp:0}}
    outs[e.id].filter(f=>fwd.has(f.id)).forEach(f=>{acc[f.to].push({p:P[e.id]*w(f),t:tout(e.id)});if(!--indeg[f.to])q.push(byId[f.to])})}
  nodes.forEach(e=>{if(P[e.id]==null){P[e.id]=0;T[e.id]=0}});
  const acts=nodes.filter(e=>prIsAct(e.t)),lanes=prAllLanes(m),laneOfE=e=>{const l=prLaneOf(m,e),p=prPoolOf(m,e);return l?l.id:p?p.lanes[0].id:null};
  const perLane={};let labor=0,cost=0,auto=0,manual=0;
  acts.forEach(e=>{const ln=laneOfE(e),L=lanes.find(x=>x.id===ln),mins=P[e.id]*dur(e);labor+=mins;const c=mins/60*(L?L.rate:0);cost+=c;
    if(ln){const r=perLane[ln]=perLane[ln]||{min:0,cost:0,steps:0};r.min+=mins;r.cost+=c;r.steps++}if(prAuto(e))auto++;else manual++});
  const ends=nodes.filter(e=>prIsEnd(m,e)),pe=ends.reduce((s,e)=>s+P[e.id],0);
  const cycle=pe?ends.reduce((s,e)=>s+P[e.id]*T[e.id],0)/pe:Math.max(0,...nodes.map(e=>tout(e.id)));
  let hand=0;seq.forEach(f=>{if(!fwd.has(f.id))return;const a=byId[f.from],b=byId[f.to],la=laneOfE(a),lb=laneOfE(b);if(la&&lb&&la!==lb)hand+=P[a.id]*w(f)});
  const timed=acts.filter(e=>+e.dur>0).length;
  return{P,T,cycle,labor,cost,steps:acts.length,auto,manual,hand,perLane,lanes,timed,loops:back.length,rates:lanes.some(l=>l.rate>0)};
}
function prKpiHtml(d,M,runs){
  const k=(t,v,s)=>`<div class="prk"><span>${t}</span><b>${v}</b>${s?`<small>${s}</small>`:""}</div>`;
  let h=`<div class="prk-grid">${k("Время цикла",prFmtMin(M.cycle),"от начала до конца, в среднем")}${k("Трудозатраты",prFmtMin(M.labor),"на один экземпляр процесса")}${k("Стоимость",M.rates?prMoney(M.cost):"—",M.rates?"по ставкам исполнителей":"укажите ставки в пуле")}${k("Передачи",(Math.round(M.hand*10)/10).toString().replace(".",","),"между исполнителями")}</div>`;
  h+=`<p class="prs-sub">Шагов: <b>${M.steps}</b>, автоматических: <b>${M.auto}</b> (${M.steps?Math.round(M.auto/M.steps*100):0}%).${M.timed<M.steps?` Время задано у ${M.timed} из ${M.steps} шагов.`:""}${M.loops?" Возвраты на доработку учтены как повторы.":""}</p>`;
  if(M.lanes.length){h+=`<div class="prs-h2">По исполнителям</div><table class="prk-t"><tr><th>Исполнитель</th><th>Время</th><th>₽</th></tr>${M.lanes.map(l=>{const r=M.perLane[l.id]||{min:0,cost:0};return`<tr><td>${esc(l.name)}</td><td>${prFmtMin(r.min)}</td><td>${l.rate?prMoney(r.cost):"—"}</td></tr>`}).join("")}</table>`}
  h+=`<div class="prs-h2">В месяц</div><label class="prs-f">Сколько раз в месяц проходит процесс<input type="number" min="0" data-prd="runs" value="${esc(d&&d.runs||"")}" placeholder="Например: 300 заказов"${PR.ro?" disabled":""}></label>`;
  if(runs>0)h+=`<p class="prs-sub">Трудозатраты: <b>${prFmtMin(M.labor*runs)}</b>${M.rates?`, стоимость: <b>${prMoney(M.cost*runs)}</b>`:""} в месяц.</p>`;
  h+=`<p class="prs-hint">Время шага, ожидание и вероятности веток задаются на вкладке «Свойства» у шага и у стрелки после развилки. Ставки (₽ в час) — у пула.</p>`;
  return h;
}

/* ---------- матрица ответственности (RACI) ---------- */
const PR_RACI={R:"Исполняет",A:"Отвечает за результат",C:"Консультирует",I:"Информируется"};
function prRaciOf(m,e){const own=prLaneOf(m,e)||(prPoolOf(m,e)?{id:prPoolOf(m,e).lanes[0].id}:null),r=Object.assign({},e.raci||{});if(own&&r[own.id]===undefined)r[own.id]="R";return r}
function prRaciDialog(){
  const m=PR.m,lanes=prAllLanes(m);if(!lanes.length){toast("Сначала добавьте пул с дорожками — это роли в матрице");return}
  const nums=prNumbers(m),acts=m.els.filter(e=>prIsAct(e.t)).sort((a,b)=>(nums[a.id]||999)-(nums[b.id]||999));
  const cell=(e,l)=>{const v=prRaciOf(m,e)[l.id]||"";return`<td><button type="button" class="rc rc-${v||"0"}" data-rc="${e.id}|${l.id}"${PR.ro?" disabled":""}>${v||"·"}</button></td>`};
  const draw=()=>`<p class="p-note">Щёлкните по клетке: R — исполняет, A — отвечает за результат, C — консультирует, I — информируется. R по умолчанию ставится исполнителю из дорожки.</p>
    <div class="rc-wrap"><table class="rc-t"><thead><tr><th>Шаг</th>${lanes.map(l=>`<th>${esc(l.name)}</th>`).join("")}</tr></thead><tbody>${acts.map(e=>{const r=prRaciOf(m,e),na=Object.values(r).filter(x=>x==="A").length;
      return`<tr><td class="rc-n">${nums[e.id]?`<i>${nums[e.id]}</i>`:""}${esc(e.name||"Без названия")}${na>1?' <em title="Отвечающий (A) должен быть один">2×A</em>':""}</td>${lanes.map(l=>cell(e,l)).join("")}</tr>`}).join("")}</tbody></table></div>`;
  modal("Матрица ответственности",`<div id="rcBox">${draw()}</div>`,[["Готово",null]]);const box=$(".modal");box.classList.add("prt-modal");
  box.addEventListener("click",e=>{const b=e.target.closest("[data-rc]");if(!b||PR.ro)return;const[id,ln]=b.dataset.rc.split("|"),el=prEl(id),cur=prRaciOf(m,el)[ln]||"",seqL=["","R","A","C","I"];
    el.raci=Object.assign({},el.raci||{});el.raci[ln]=seqL[(seqL.indexOf(cur)+1)%seqL.length];prCommitQuiet();$("#rcBox").innerHTML=draw()});
}

/* ---------- регламент в «Документацию» ---------- */
async function prPngData(m,title,nums,maxB){
  const svg=prStandalone(m,title,nums);let s=1.6;
  for(let i=0;i<4;i++){const im=new Image(),u=URL.createObjectURL(new Blob([svg],{type:"image/svg+xml"}));await new Promise((ok,no)=>{im.onload=ok;im.onerror=no;im.src=u});
    const c=document.createElement("canvas"),W=Math.min(2400,im.width*s);s=W/im.width;c.width=W;c.height=im.height*s;const x=c.getContext("2d");x.fillStyle="#fff";x.fillRect(0,0,c.width,c.height);x.scale(s,s);x.drawImage(im,0,0);URL.revokeObjectURL(u);
    const d=c.toDataURL("image/png");if(d.length<(maxB||1400000))return d;s*=0.7}
  return null;
}
async function prRegBlocks(){
  const m=PR.m,d=prDoc()||{},nums=prNumbers(m),M=prMetrics(m),lanes=prAllLanes(m),B=[],T=(tag,html)=>B.push({id:"b"+uid(),h:`<${tag}>${html}</${tag}>`});
  const acts=m.els.filter(e=>prIsAct(e.t)).sort((a,b)=>(nums[a.id]||999)-(nums[b.id]||999));
  const laneName=e=>prPerformer(m,e);
  const nm=e=>e?(e.name||(e.t==="end"?"Завершение процесса":PR_T[e.t])):"";
  T("h2","1. Общие положения");
  T("p",esc(d.desc||"Регламент описывает порядок выполнения процесса, исполнителей шагов и условия переходов."));
  const pools=m.els.filter(e=>e.t==="pool");if(pools.length)T("p","<b>Участники:</b> "+esc(pools.map(p=>p.name).filter(Boolean).join(", ")||"—"));
  if(lanes.length)T("p","<b>Роли:</b> "+esc(lanes.map(l=>l.name).join(", ")));
  const st=m.els.filter(e=>prIsNode(e.t)&&prIsStart(m,e)),en=m.els.filter(e=>prIsNode(e.t)&&prIsEnd(m,e));
  T("p","<b>Начало:</b> "+esc(st.map(nm).join("; ")||"—")+". <b>Результат:</b> "+esc(en.map(nm).join("; ")||"—")+".");
  T("h2","2. Схема процесса");
  const img=await prPngData(m,"",PR.num?nums:null);if(img)B.push({id:"b"+uid(),h:`<p><img src="${img}"></p>`});else T("p","Схема слишком большая для вставки — выгрузите её картинкой из сервиса «Процессы».");
  T("h2","3. Описание шагов");
  const next=e=>m.flows.filter(f=>f.t==="seq"&&f.from===e.id).map(f=>{const b=prEl(f.to);if(!b)return"";if(prIsGw(b.t)){const o=m.flows.filter(x=>x.t==="seq"&&x.from===b.id);return o.map(x=>{const t=prEl(x.to);return(x.name?esc(x.name)+" → ":"")+(t?(nums[t.id]?nums[t.id]+". ":"")+esc(nm(t)):"")}).join("<br>")}return(nums[b.id]?nums[b.id]+". ":"")+esc(nm(b))}).filter(Boolean).join("<br>");
  const data=e=>m.flows.filter(f=>f.t==="assoc"&&(f.from===e.id||f.to===e.id)).map(f=>{const o=prEl(f.from===e.id?f.to:f.from);return o&&(o.t==="data"||o.t==="store")?(f.from===e.id?"→ ":"← ")+esc(o.name||PR_T[o.t]):""}).filter(Boolean).join("<br>");
  B.push({id:"b"+uid(),h:`<table><tr><th>№</th><th>Шаг</th><th>Исполнитель</th><th>Описание</th><th>Документы и данные</th><th>Время</th><th>Далее</th></tr>${acts.map(e=>`<tr><td>${nums[e.id]||""}</td><td>${esc(nm(e))}${e.sub&&PR_TASKSUB[e.sub]?`<br><i>${esc(PR_TASKSUB[e.sub].toLowerCase())}</i>`:""}</td><td>${esc(laneName(e))}</td><td>${esc(e.doc||"")}</td><td>${data(e)}</td><td>${+e.dur?prFmtMin(+e.dur):""}${+e.wait?`<br>ожидание ${prFmtMin(+e.wait)}`:""}</td><td>${next(e)}</td></tr>`).join("")}</table>`});
  const gws=m.els.filter(e=>(e.t==="xor"||e.t==="or"||prIsXGw(e.t))&&m.flows.filter(f=>f.t==="seq"&&f.from===e.id).length>1);
  if(gws.length){T("h2","4. Развилки и условия");B.push({id:"b"+uid(),h:"<ul>"+gws.map(g=>`<li><b>${esc(g.name||"Развилка")}</b>: `+m.flows.filter(f=>f.t==="seq"&&f.from===g.id).map(f=>{const t=prEl(f.to);return`${esc(f.name||(f.def?"иначе":"—"))} → ${t?(nums[t.id]?nums[t.id]+". ":"")+esc(nm(t)):""}${f.p!==undefined&&f.p!==""?` (${f.p}%)`:""}`}).join("; ")+"</li>").join("")+"</ul>"})}
  if(lanes.length){T("h2",(gws.length?"5":"4")+". Матрица ответственности");
    B.push({id:"b"+uid(),h:`<table><tr><th>Шаг</th>${lanes.map(l=>`<th>${esc(l.name)}</th>`).join("")}</tr>${acts.map(e=>{const r=prRaciOf(m,e);return`<tr><td>${nums[e.id]?nums[e.id]+". ":""}${esc(nm(e))}</td>${lanes.map(l=>`<td>${r[l.id]||""}</td>`).join("")}</tr>`}).join("")}</table>`});
    T("p","R — исполняет, A — отвечает за результат, C — консультирует, I — информируется.")}
  if(M.timed){T("h2",(lanes.length?(gws.length?"6":"5"):(gws.length?"5":"4"))+". Показатели");
    B.push({id:"b"+uid(),h:`<ul><li>Время цикла: ${prFmtMin(M.cycle)}</li><li>Трудозатраты на один экземпляр: ${prFmtMin(M.labor)}</li>${M.rates?`<li>Стоимость одного экземпляра: ${prMoney(M.cost)}</li>`:""}<li>Шагов: ${M.steps}, из них автоматических: ${M.auto}</li>${+d.runs?`<li>В месяц (${d.runs} раз): ${prFmtMin(M.labor*d.runs)}${M.rates?", "+prMoney(M.cost*d.runs):""}</li>`:""}</ul>`})}
  T("p",`<i>Сформировано из схемы «${esc(PR.title)}» в сервисе «Процессы» ${dcTime(Date.now())}.</i>`);
  return B;
}
async function prMakeReg(){
  if(!PR.m)return;const d=prDoc();if(!d)return;if(!dcExec()){toast("Регламент формирует исполнитель");return}
  toast("Собираю регламент…");let blocks;try{blocks=await prRegBlocks()}catch(e){toast("Не удалось собрать регламент: "+e.message);return}
  const title="Регламент: "+(PR.title||"процесс").replace(/\s*[—-]\s*как (есть|будет)$/i,""),ex=d.reg&&DC.docs.find(x=>x.id===d.reg);
  try{
    if(ex){const v=Object.assign({},ex,{title,blocks,updatedAt:now(),upBy:dcMe()});delete v.id;await appPut("docs",ex.id,v);await dcSetStatus(ex.id,"draft","Регламент обновлён из схемы процесса");DC.cur=ex.id}
    else{const id="d"+uid();await appPut("docs",id,{title,space:d.folder||"Регламенты",blocks,by:dcMe(),createdAt:now(),updatedAt:now(),upBy:dcMe(),proc:PR.cur});
      await appPut("docstatus",id,{status:"draft",log:[{at:now(),who:dcMe(),act:"Регламент сформирован из схемы процесса",note:PR.title}]});d.reg=id;await prSaveNow();DC.cur=id}
  }catch(e){toast("Не удалось сохранить регламент: "+e.message);return}
  prSaveNow();$("#prc").hidden=true;openDocs();DC.cur=DC.cur;DC.mode="view";dcRender();setApp("docs");toast(ex?"Регламент обновлён — статус «Черновик»":"Регламент создан в «Документации» — его можно править и отправить на согласование");
}

/* ---------- «как есть» / «как будет» ---------- */
const PR_VAR={asis:"как есть",tobe:"как будет"};
async function prMakeToBe(){
  const d=prDoc();if(!d||PR.ro)return;await prSaveNow();
  if(!d.variant){d.variant="asis";const c=Object.assign({},d,{variant:"asis"});delete c.id;await prPut(d.id,c)}
  const model=JSON.parse(JSON.stringify(PR.m));   // те же id элементов — чтобы видеть, что изменилось
  const base=(d.title||"Процесс").replace(/\s*[—-]\s*как (есть|будет)$/i,"");
  const id=uid(),v={title:base+" — как будет",folder:d.folder||"",desc:d.desc||"",model,by:AUTH?AUTH.name||AUTH.login:"",createdAt:Date.now(),updatedAt:Date.now(),upBy:AUTH?AUTH.name||AUTH.login:"",client:CLIENT,n:d.n||0,variant:"tobe",asis:d.id,runs:d.runs||""};
  PR.list=PR.list.concat([Object.assign({id},v)]);await prPut(id,v);
  if(!/как есть/i.test(d.title||"")){d.title=base+" — как есть";if(PR.cur===d.id){PR.title=d.title;$("#prTitle").value=d.title}await prSaveNow()}
  prOpen(id);toast("Создан вариант «как будет». Меняйте его — отличия от «как есть» видны по кнопке «Сравнить»");
}
function prPair(){const d=prDoc();if(!d)return null;if(d.variant==="tobe"&&d.asis)return{asis:PR.list.find(x=>x.id===d.asis),tobe:d};const t=PR.list.filter(x=>x.asis===d.id).sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0))[0];return t?{asis:d,tobe:t}:null}
function prDiff(A,Bm){
  const a=Object.fromEntries(A.els.filter(e=>prIsNode(e.t)||e.t==="data"||e.t==="store").map(e=>[e.id,e])),b=Object.fromEntries(Bm.els.filter(e=>prIsNode(e.t)||e.t==="data"||e.t==="store").map(e=>[e.id,e]));
  const ln=(m,e)=>{const l=prLaneOf(m,e);return l?l.name:""};
  const added=Object.values(b).filter(e=>!a[e.id]),removed=Object.values(a).filter(e=>!b[e.id]),changed=[];
  Object.values(b).forEach(e=>{const o=a[e.id];if(!o)return;const why=[];if((o.name||"")!==(e.name||""))why.push("название");if(ln(A,o)!==ln(Bm,e))why.push("исполнитель: "+(ln(A,o)||"—")+" → "+(ln(Bm,e)||"—"));if((o.sub||"")!==(e.sub||"")||o.t!==e.t)why.push("вид: "+(PR_TASKSUB[o.sub]||PR_T[o.t])+" → "+(PR_TASKSUB[e.sub]||PR_T[e.t]));if((+o.dur||0)!==(+e.dur||0))why.push("время: "+prFmtMin(+o.dur)+" → "+prFmtMin(+e.dur));if(why.length)changed.push({e,o,why})});
  return{added,removed,changed};
}
function prCompare(){
  const pr=prPair();if(!pr||!pr.asis||!pr.tobe){if(PR.ro){toast("Для этого процесса нет пары «как есть / как будет»");return}
    modal("Сравнение «как есть / как будет»",`<p>У этого процесса ещё нет варианта «как будет». Создать копию, в которой вы нарисуете процесс после автоматизации? Отличия и экономия посчитаются сами.</p>`,[["Отмена",null],["Создать «как будет»",()=>{prMakeToBe()},true]]);return}
  const A=pr.asis.id===PR.cur?PR.m:pr.asis.model,B=pr.tobe.id===PR.cur?PR.m:pr.tobe.model,Ma=prMetrics(A),Mb=prMetrics(B),D=prDiff(A,B),runs=+(pr.tobe.runs||pr.asis.runs)||0;
  const row=(t,va,vb,fmt,better)=>{const dv=vb-va,good=better==="less"?dv<0:dv>0;return`<tr><td>${t}</td><td>${fmt(va)}</td><td>${fmt(vb)}</td><td class="${dv?(good?"g":"b"):""}">${dv?(dv>0?"+":"−")+fmt(Math.abs(dv)):"—"}</td></tr>`};
  const num=v=>(Math.round(v*10)/10).toString().replace(".",",");
  const save=Ma.labor-Mb.labor,saveC=Ma.cost-Mb.cost;
  const li=(e,cls,txt)=>`<li class="${cls}"><b>${esc(e.name||PR_T[e.t])}</b>${txt?` — ${esc(txt)}`:""}</li>`;
  modal("Как есть → как будет",`<div class="cmp-head"><span class="v a">как есть</span>${esc(pr.asis.title)}<span class="ar">→</span><span class="v b">как будет</span>${esc(pr.tobe.title)}</div>
    ${save>0?`<div class="cmp-win"><b>−${prFmtMin(save)}</b> работы на каждый экземпляр процесса${saveC>0?`, <b>−${prMoney(saveC)}</b>`:""}${runs?`<br>При ${runs} в месяц: экономия <b>${prFmtMin(save*runs)}</b>${saveC>0?` и <b>${prMoney(saveC*runs)}</b>`:""} в месяц`:"<br><small>Укажите на вкладке «Показатели», сколько раз в месяц проходит процесс, — посчитаю экономию в месяц.</small>"}</div>`:""}
    <table class="cmp-t"><tr><th></th><th>Как есть</th><th>Как будет</th><th>Разница</th></tr>
      ${row("Время цикла",Ma.cycle,Mb.cycle,prFmtMin,"less")}${row("Трудозатраты",Ma.labor,Mb.labor,prFmtMin,"less")}${Ma.rates||Mb.rates?row("Стоимость",Ma.cost,Mb.cost,prMoney,"less"):""}
      ${row("Шагов",Ma.steps,Mb.steps,num,"less")}${row("Ручных шагов",Ma.manual,Mb.manual,num,"less")}${row("Автоматических",Ma.auto,Mb.auto,num,"more")}${row("Передач между исполнителями",Ma.hand,Mb.hand,num,"less")}</table>
    <div class="cmp-lists">${D.added.length?`<div><h4 class="g">Добавлено (${D.added.length})</h4><ul>${D.added.map(e=>li(e,"g",prLaneOf(B,e)?prLaneOf(B,e).name:"")).join("")}</ul></div>`:""}
      ${D.removed.length?`<div><h4 class="b">Убрано (${D.removed.length})</h4><ul>${D.removed.map(e=>li(e,"b","")).join("")}</ul></div>`:""}
      ${D.changed.length?`<div><h4 class="y">Изменено (${D.changed.length})</h4><ul>${D.changed.map(c=>li(c.e,"y",c.why.join(", "))).join("")}</ul></div>`:""}
      ${!D.added.length&&!D.removed.length&&!D.changed.length?'<p class="p-note">Схемы пока одинаковые — меняйте вариант «как будет».</p>':""}</div>
    ${Ma.timed<Ma.steps||Mb.timed<Mb.steps?'<p class="p-note">Для точных цифр задайте время у всех шагов в обоих вариантах.</p>':""}`,
    [["Закрыть",null],[PR.cmp?"Убрать подсветку":"Подсветить на схеме",()=>{PR.cmp=PR.cmp?null:{pair:pr};if(PR.cmp&&PR.cur!==pr.tobe.id)prOpen(pr.tobe.id);prDraw()},true]]);
  $(".modal").classList.add("prt-modal");
}

/* ---------- проигрывание ---------- */
function prPlayStart(){
  if(!PR.m)return;const st=PR.m.els.filter(e=>prIsNode(e.t)&&prIsStart(PR.m,e)).sort((a,b)=>a.y-b.y||a.x-b.x);if(!st.length){toast("Нет начального события — проигрывать нечего");return}
  PR.play={cur:st[0].id,act:st.slice(1).map(e=>e.id),seen:[st[0].id],flows:[],arr:{},hist:[],t:0,n:0,auto:false,choose:null};
  PR.sel=[];PR.selFlow=null;$("#prPlay").hidden=false;$("#prc").classList.add("playing");prPlayShow();
}
function prPlayStop(){if(!PR.play)return;clearInterval(PR.play.timer);PR.play=null;$("#prPlay").hidden=true;$("#prc").classList.remove("playing");if(document.fullscreenElement)document.exitFullscreen().catch(()=>{});prDraw()}
function prPlayNext(choice){
  const P=PR.play;if(!P||!P.cur)return;const e=prEl(P.cur);if(!e)return;
  const outs=PR.m.flows.filter(f=>f.t==="seq"&&f.from===e.id),msgs=PR.m.flows.filter(f=>f.t==="msg"&&f.from===e.id);
  if((e.t==="xor"||e.t==="or"||e.t==="evt"||prIsXGw(e.t))&&outs.length>1&&!choice){P.choose=e.id;prPlayShow();return}
  P.hist.push(JSON.stringify({cur:P.cur,act:P.act,seen:P.seen,flows:P.flows,arr:P.arr,t:P.t,n:P.n}));
  const go=choice?[outs.find(f=>f.id===choice)]:outs;P.choose=null;
  if(prIsAct(e.t))P.t+=(+e.dur||0)+(+e.wait||0);else if(e.t==="inter")P.t+=+e.wait||0;
  go.concat(msgs).filter(Boolean).forEach(f=>{P.flows.push(f.id);const t=prEl(f.to);if(!t)return;
    const nin=PR.m.flows.filter(x=>x.t==="seq"&&x.to===t.id).length;
    if(prIsAnd(t.t)&&nin>1){P.arr[t.id]=(P.arr[t.id]||0)+1;if(P.arr[t.id]<nin)return}
    if(!P.act.includes(t.id))P.act.push(t.id)});
  P.cur=P.act.shift()||null;if(P.cur){P.seen.push(P.cur);if(prIsAct((prEl(P.cur)||{}).t))P.n++}
  prPlayShow();
}
function prPlayBack(){const P=PR.play;if(!P||!P.hist.length)return;Object.assign(P,JSON.parse(P.hist.pop()),{choose:null});prPlayShow()}
function prPlayShow(){
  const P=PR.play,box=$("#prPlay");if(!P)return;
  if(!P.cur){clearInterval(P.timer);P.auto=false;box.innerHTML=`<div class="pp-card fin"><div class="pp-h"><span class="pp-n">✓</span><b>Процесс пройден</b></div><p>${P.n} ${anPl(P.n,"шаг","шага","шагов")}${P.t?" · по времени шагов: "+prFmtMin(P.t):""}</p><div class="pp-b"><button type="button" data-pp="restart">Сначала</button><button type="button" data-pp="back">◀ Назад</button><button type="button" class="pri" data-pp="stop">Закончить</button></div></div>`;prDraw();return}
  const e=prEl(P.cur),ln={name:prPerformer(PR.m,e)},nums=prNumbers(PR.m),outs=PR.m.flows.filter(f=>f.t==="seq"&&f.from===e.id);
  let body=`<div class="pp-h">${nums[e.id]?`<span class="pp-n">${nums[e.id]}</span>`:`<span class="pp-n ev">${prIsEv(e.t)?"●":"◆"}</span>`}<b>${esc(e.name||PR_T[e.t])}</b>${ln&&ln.name?`<span class="pp-who">${esc(ln.name)}</span>`:""}</div>`;
  if(e.doc)body+=`<p>${esc(e.doc)}</p>`;
  const meta=[prIsAct(e.t)&&e.sub?PR_TASKSUB[e.sub]:"",+e.dur?"выполнение "+prFmtMin(+e.dur):"",+e.wait?"ожидание "+prFmtMin(+e.wait):"",P.t?"прошло "+prFmtMin(P.t):""].filter(Boolean);if(meta.length)body+=`<small>${esc(meta.join(" · "))}</small>`;
  if(P.choose){body+=`<div class="pp-ch">${outs.map(f=>{const t=prEl(f.to);return`<button type="button" data-ppch="${f.id}">${esc(f.name||(f.def?"Иначе":""))||"→"} <span>${esc(t?t.name||PR_T[t.t]:"")}</span></button>`}).join("")}</div>`}
  else if(prIsEnd(PR.m,e))body+=`<small>${P.act.length?"Эта ветка завершена, остальные продолжаются.":"Конец процесса."}</small>`;
  body+=`<div class="pp-b"><button type="button" data-pp="back"${P.hist.length?"":" disabled"}>◀ Назад</button>${P.choose?"":`<button type="button" class="pri" data-pp="next">Далее ▶</button>`}<button type="button" data-pp="auto" class="${P.auto?"on":""}" title="Автопроигрывание">${P.auto?"❚❚ Пауза":"▷ Авто"}</button><button type="button" data-pp="full" title="На весь экран">⛶</button><button type="button" data-pp="stop" title="Закончить (Esc)">✕</button></div>`;
  box.innerHTML=`<div class="pp-card">${body}</div>`;
  /* показать текущий шаг */
  const st=$("#prStage").getBoundingClientRect(),V=PR.V,sx=V.x+prCx(e)*V.k,sy=V.y+prCy(e)*V.k;
  if(sx<120||sx>st.width-120||sy<90||sy>st.height-220){PR.V.x+=st.width/2-sx;PR.V.y+=(st.height-180)/2-sy}
  prDraw();
}
function prS2Over(){
  let o="";const k=PR.V.k;
  if(PR.play){const P=PR.play;
    P.flows.forEach(fid=>{const f=PR.m.flows.find(x=>x.id===fid);if(!f)return;const a=prEl(f.from),b=prEl(f.to);if(a&&b)o+=`<path d="${prPath(prRoute(a,b,f))}" fill="none" stroke="#2E9E5B" stroke-width="${3.5/k}" stroke-opacity=".55" stroke-linejoin="round"/>`});
    P.seen.forEach(id=>{const e=prEl(id);if(e&&id!==P.cur)o+=`<rect x="${e.x-4}" y="${e.y-4}" width="${e.w+8}" height="${e.h+8}" rx="10" fill="rgba(46,158,91,.10)" stroke="#2E9E5B" stroke-width="${1.2/k}"/>`});
    const c=prEl(P.cur);if(c)o+=`<rect class="pp-glow" x="${c.x-8}" y="${c.y-8}" width="${c.w+16}" height="${c.h+16}" rx="12" fill="none" stroke="#D71921" stroke-width="${3/k}"/>`;
    P.act.forEach(id=>{const e=prEl(id);if(e)o+=`<rect x="${e.x-6}" y="${e.y-6}" width="${e.w+12}" height="${e.h+12}" rx="11" fill="none" stroke="#E08A00" stroke-width="${2/k}" stroke-dasharray="${5/k} ${4/k}"/>`})}
  if(PR.cmp&&PR.cmp.pair&&PR.cur===PR.cmp.pair.tobe.id){const A=PR.list.find(x=>x.id===PR.cmp.pair.asis.id);if(A&&A.model){const D=prDiff(A.model,PR.m);
    D.added.forEach(e=>o+=`<rect x="${e.x-7}" y="${e.y-7}" width="${e.w+14}" height="${e.h+14}" rx="11" fill="rgba(46,158,91,.14)" stroke="#2E9E5B" stroke-width="${2/k}"/><text x="${e.x+e.w+4}" y="${e.y-10}" font-size="${11/k}" font-weight="700" fill="#1E7B3E">новое</text>`);
    D.changed.forEach(c=>{const e=c.e;o+=`<rect x="${e.x-7}" y="${e.y-7}" width="${e.w+14}" height="${e.h+14}" rx="11" fill="rgba(224,138,0,.12)" stroke="#E08A00" stroke-width="${2/k}"><title>${prX(c.why.join(", "))}</title></rect>`});
    PR.cmpInfo=D}}
  return o;
}

/* --- «Процессы», этап 3: нотации eEPC, IDEF0, VAD, блок-схема; связь с 1С и детализация --- */
const PR_NT={
  bpmn:{n:"BPMN 2.0",d:"Процессы с дорожками исполнителей, событиями и шлюзами — международный стандарт",pal:["start","inter","end","|","task","sub","|","xor","and","or","|","data","store","note","pool"],next:"task",alt:"xor"},
  epc:{n:"eEPC (ARIS)",d:"Событие → функция → событие; оргединицы, документы и системы 1С у функций",dir:"v",pal:["epc_ev","epc_fn","epc_path","|","epc_xor","epc_and","epc_or","|","epc_org","epc_doc","epc_sys","note"],next:"epc_fn",alt:"epc_xor"},
  idef0:{n:"IDEF0",d:"Функциональные блоки: входы, управление, выходы, механизмы",pal:["i0_fn","note"],next:"i0_fn",alt:"i0_fn"},
  vad:{n:"Цепочка ценности (VAD)",d:"Верхний уровень: процессы компании одной цепочкой, с переходом в детали",pal:["vad_fn","|","epc_org","epc_doc","note"],next:"vad_fn",alt:"vad_fn"},
  flow:{n:"Блок-схема",d:"Алгоритм по ГОСТ 19.701: начало, действия, условия, ввод-вывод",dir:"v",pal:["fc_term","fc_proc","fc_dec","fc_io","|","fc_pre","fc_doc","fc_con","note"],next:"fc_proc",alt:"fc_dec"}
};
const prNt=m=>(m&&m.nt&&PR_NT[m.nt])?m.nt:"bpmn";
Object.assign(PR_SZ,{epc_ev:[150,56],epc_fn:[150,64],epc_path:[150,64],epc_xor:[38,38],epc_and:[38,38],epc_or:[38,38],epc_org:[130,52],epc_doc:[120,56],epc_sys:[120,52],
  i0_fn:[170,96],vad_fn:[170,72],fc_term:[140,46],fc_proc:[150,60],fc_dec:[150,80],fc_io:[150,56],fc_pre:[150,60],fc_doc:[140,60],fc_con:[34,34]});
Object.assign(PR_T,{epc_ev:"Событие",epc_fn:"Функция",epc_path:"Ссылка на процесс",epc_xor:"Оператор «исключающее ИЛИ»",epc_and:"Оператор «И»",epc_or:"Оператор «ИЛИ»",epc_org:"Организационная единица",epc_doc:"Документ",epc_sys:"Система (1С)",
  i0_fn:"Функциональный блок",vad_fn:"Процесс цепочки",fc_term:"Начало / конец",fc_proc:"Действие",fc_dec:"Условие",fc_io:"Ввод / вывод",fc_pre:"Подпрограмма",fc_doc:"Документ",fc_con:"Соединитель"});
const PR_SUPPORT=new Set(["data","store","note","epc_org","epc_doc","epc_sys"]);
const prIsXGw=t=>t==="epc_xor"||t==="epc_or"||t==="fc_dec";
const prIsAnd=t=>t==="and"||t==="epc_and";
function prIsStart(m,e){if(e.t==="start")return true;if(e.t==="epc_ev"||e.t==="fc_term")return!m.flows.some(f=>f.t==="seq"&&f.to===e.id);return false}
function prIsEnd(m,e){if(e.t==="end")return true;if(e.t==="epc_ev"||e.t==="fc_term")return!m.flows.some(f=>f.t==="seq"&&f.from===e.id)&&m.flows.some(f=>f.t==="seq"&&f.to===e.id);return false}
/* исполнитель шага: дорожка BPMN или связанная оргединица */
function prPerformer(m,e){const l=prLaneOf(m,e);if(l&&l.name)return l.name;const p=prPoolOf(m,e);if(p&&p.name&&!(p.lanes.length>1))return p.name;
  const o=m.flows.filter(f=>f.from===e.id||f.to===e.id).map(f=>m.els.find(x=>x.id===(f.from===e.id?f.to:f.from))).find(x=>x&&x.t==="epc_org");return o?o.name||"":""}

/* ---------- фигуры ---------- */
function prShapeX(e,o){
  const x=e.x,y=e.y,w=e.w,h=e.h,cx=x+w/2,cy=y+h/2;let g="";
  const text=(fs,mw,col,maxL)=>{const L=prWrap(e.name,mw,fs).slice(0,maxL||4),lh=fs*1.22;return prLabel(L,cx,cy-(L.length-1)*lh/2+fs*.35,fs,null,col)};
  const num=()=>o.num?`<g><rect x="${x+w-26}" y="${y-9}" width="${String(o.num).length*7+14}" height="18" rx="9" fill="${PR_C.num}"/><text x="${x+w-19+String(o.num).length*3.5}" y="${y+4}" font-size="11" font-weight="700" fill="#fff" text-anchor="middle">${o.num}</text></g>`:"";
  switch(e.t){
    case"epc_ev":{const k=16;g+=`<path d="M${x+k} ${y}H${x+w-k}L${x+w} ${cy}L${x+w-k} ${y+h}H${x+k}L${x} ${cy}Z" fill="#F6E3FA" stroke="#A24FB7" stroke-width="1.6" stroke-linejoin="round"/>`+text(12,w-36,"#4A1D57");break}
    case"epc_fn":case"epc_path":{g+=`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="12" fill="#E3F4E8" stroke="#2E9E5B" stroke-width="1.6"/>`;
      if(e.t==="epc_path")g+=`<path d="M${x+w-30} ${y+h}v-12h30" fill="none" stroke="#2E9E5B" stroke-width="1.2"/><path d="M${x+w-24} ${y+h-6}l6-6m0 0h-5m5 0v5" stroke="#2E9E5B" stroke-width="1.2" fill="none"/>`;
      g+=text(12.5,w-18,"#14532D")+num();break}
    case"epc_xor":case"epc_and":case"epc_or":{const c="#5B6472";g+=`<circle cx="${cx}" cy="${cy}" r="${w/2}" fill="#fff" stroke="${c}" stroke-width="1.8"/>`;
      g+=e.t==="epc_xor"?`<text x="${cx}" y="${cy+5}" font-size="13" font-weight="700" text-anchor="middle" fill="${c}">XOR</text>`.replace("XOR","×").replace('font-size="13"','font-size="20"').replace(`y="${cy+5}"`,`y="${cy+7}"`):
        e.t==="epc_and"?`<path d="M${cx-7} ${cy+6}L${cx} ${cy-7}L${cx+7} ${cy+6}" fill="none" stroke="${c}" stroke-width="2.2" stroke-linejoin="round"/>`:`<path d="M${cx-7} ${cy-6}L${cx} ${cy+7}L${cx+7} ${cy-6}" fill="none" stroke="${c}" stroke-width="2.2" stroke-linejoin="round"/>`;break}
    case"epc_org":{g+=`<ellipse cx="${cx}" cy="${cy}" rx="${w/2}" ry="${h/2}" fill="#FFF6CC" stroke="#B98A00" stroke-width="1.5"/><path d="M${x+18} ${y+8}v${h-16}" stroke="#B98A00" stroke-width="1.5"/>`+prLabel(prWrap(e.name,w-40,11.5).slice(0,3),cx+8,cy-(Math.min(3,prWrap(e.name,w-40,11.5).length)-1)*7+4,11.5,null,"#5C4500");break}
    case"epc_doc":case"fc_doc":{const wv=`M${x} ${y}H${x+w}V${y+h-10}C${x+w*.75} ${y+h-24} ${x+w*.25} ${y+h+6} ${x} ${y+h-10}Z`;g+=`<path d="${wv}" fill="#fff" stroke="#5B6472" stroke-width="1.5"/>`+text(11.5,w-16,"#3A3F48",3).replace(/y="([\d.]+)"/,(m,v)=>`y="${(+v-4).toFixed(1)}"`);break}
    case"epc_sys":{g+=`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4" fill="#E9F0FF" stroke="#2F6FDE" stroke-width="1.5"/><path d="M${x+12} ${y}v${h}" stroke="#2F6FDE" stroke-width="1.3"/>`+prLabel(prWrap(e.name,w-26,11.5).slice(0,3),cx+6,cy+4,11.5,null,"#1D3F86");break}
    case"i0_fn":{g+=`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#fff" stroke="#2B2926" stroke-width="1.8"/>`+text(13,w-20,"#2B2926")+`<text x="${x+w-6}" y="${y+h-6}" font-size="11" font-weight="700" text-anchor="end" fill="#5D5A55">A${o.num||""}</text>`;g+=prIcom(e);break}
    case"vad_fn":{const k=18;g+=`<path d="M${x} ${y}H${x+w-k}L${x+w} ${cy}L${x+w-k} ${y+h}H${x}L${x+k} ${cy}Z" fill="#E9F0FF" stroke="#2F6FDE" stroke-width="1.7" stroke-linejoin="round"/>`+prLabel(prWrap(e.name,w-k*2-10,12.5).slice(0,3),cx+4,cy-(Math.min(3,prWrap(e.name,w-46,12.5).length)-1)*7.6+4.5,12.5,null,"#1D3F86","600")+num();break}
    case"fc_term":{g+=`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h/2}" fill="#EAF6EF" stroke="#2E9E5B" stroke-width="1.7"/>`+text(12.5,w-24,"#14532D");break}
    case"fc_proc":{g+=`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#fff" stroke="#3A3733" stroke-width="1.6"/>`+text(12.5,w-16)+num();break}
    case"fc_pre":{g+=`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#fff" stroke="#3A3733" stroke-width="1.6"/><path d="M${x+12} ${y}v${h}M${x+w-12} ${y}v${h}" stroke="#3A3733" stroke-width="1.3"/>`+text(12,w-34)+num();break}
    case"fc_dec":{g+=`<path d="M${cx} ${y}L${x+w} ${cy}L${cx} ${y+h}L${x} ${cy}Z" fill="#FFF8E8" stroke="#B97A00" stroke-width="1.7" stroke-linejoin="round"/>`+text(12,w*.62,"#5C3B00",3);break}
    case"fc_io":{const k=16;g+=`<path d="M${x+k} ${y}H${x+w}L${x+w-k} ${y+h}H${x}Z" fill="#F3EEFF" stroke="#6B46C1" stroke-width="1.6" stroke-linejoin="round"/>`+text(12,w-40,"#3B2380")+num();break}
    case"fc_con":{g+=`<circle cx="${cx}" cy="${cy}" r="${w/2}" fill="#fff" stroke="#3A3733" stroke-width="1.5"/>`+prLabel([String(e.name||"").slice(0,3)],cx,cy+4.5,12.5,null,PR_C.ink,"600");break}
  }
  return`<g class="pr-el" data-id="${e.id}">${g}${prBadges(e)}</g>`;
}
/* значки: 1С-объект и переход в процесс нижнего уровня */
function prBadges(e){let g="";const bx=e.x+4,by=e.y+e.h-4;
  if(e.obj||e.form)g+=`<g class="pr-b1c"><title>${prX([e.obj,e.formTitle].filter(Boolean).join(" · "))}</title><rect x="${bx}" y="${by-14}" width="24" height="14" rx="4" fill="#D71921"/><text x="${bx+12}" y="${by-3.5}" font-size="9.5" font-weight="700" fill="#fff" text-anchor="middle">1С</text></g>`;
  if(e.link)g+=`<g class="pr-drill" data-drill="${e.link}"><title>Открыть процесс нижнего уровня</title><circle cx="${e.x+e.w-2}" cy="${e.y+e.h-2}" r="9" fill="#2F6FDE"/><path d="M${e.x+e.w-6} ${e.y+e.h+2}l7-7m0 0h-5m5 0v5" stroke="#fff" stroke-width="1.6" fill="none" stroke-linecap="round"/></g>`;
  return g}
/* IDEF0: стрелки входов, управления, выходов и механизмов, заданные списком */
function prIcom(e){const I=e.icom||{};let g="";const ar=(x1,y1,x2,y2)=>`<path d="M${x1} ${y1}L${x2} ${y2}" stroke="#2B2926" stroke-width="1.4" marker-end="url(#prArr)"/>`;
  const list=k=>String(I[k]||"").split("\n").map(s=>s.trim()).filter(Boolean);
  const side=(k,fn)=>{const L=list(k);L.forEach((s,i)=>fn(s,(i+1)/(L.length+1),L.length>1&&i<Math.floor(L.length/2),L.length>2&&i>0&&i<L.length-1?16:0))};
  side("i",(s,f)=>{const yy=e.y+e.h*f;g+=ar(e.x-80,yy,e.x,yy)+prLabel(prWrap(s,74,10.5).slice(0,2),e.x-78,yy-5,10.5,"start","#4A4744")});
  side("o",(s,f)=>{const yy=e.y+e.h*f;g+=ar(e.x+e.w,yy,e.x+e.w+80,yy)+prLabel(prWrap(s,74,10.5).slice(0,2),e.x+e.w+6,yy-5,10.5,"start","#4A4744")});
  side("c",(s,f,lt,dy)=>{const xx=e.x+e.w*f;g+=ar(xx,e.y-60,xx,e.y)+prLabel(prWrap(s,84,10.5).slice(0,2),lt?xx-4:xx+4,e.y-48+dy,10.5,lt?"end":"start","#4A4744")});
  side("m",(s,f,lt,dy)=>{const xx=e.x+e.w*f;g+=`<path d="M${xx} ${e.y+e.h+60}L${xx} ${e.y+e.h}" stroke="#2B2926" stroke-width="1.4" marker-end="url(#prArr)"/>`+prLabel(prWrap(s,84,10.5).slice(0,2),lt?xx-4:xx+4,e.y+e.h+40-dy,10.5,lt?"end":"start","#4A4744")});
  return g}
/* маршрут IDEF0: выход справа → вход слева / управление сверху / механизм снизу */
function prRouteI0(a,b,f){
  const p1=[a.x+a.w,a.y+a.h/2],r=f.role||"in";
  if(r==="ctrl"){const tx=b.x+b.w*.5,ty=b.y;return[p1,[Math.max(p1[0]+20,Math.min(tx,p1[0]+20)),p1[1]],[p1[0]+20,ty-24],[tx,ty-24],[tx,ty]]}
  if(r==="mech"){const tx=b.x+b.w*.5,ty=b.y+b.h;return[p1,[p1[0]+20,p1[1]],[p1[0]+20,ty+24],[tx,ty+24],[tx,ty]]}
  const p2=[b.x,b.y+b.h/2];if(p2[0]>p1[0]+30){const mx=Math.round((p1[0]+p2[0])/2);return[p1,[mx,p1[1]],[mx,p2[1]],p2]}
  const low=Math.max(a.y+a.h,b.y+b.h)+30;return[p1,[p1[0]+20,p1[1]],[p1[0]+20,low],[p2[0]-20,low],[p2[0]-20,p2[1]],p2]}
/* вертикальный маршрут для eEPC и блок-схем */
function prRouteV(a,b,f){
  if(f&&f.t==="assoc")return[prEdgePt(a,prCx(b),prCy(b)),prEdgePt(b,prCx(a),prCy(a))];
  const ax=prCx(a),bx=prCx(b);
  if(b.y>=a.y+a.h+12){const p1=[ax,a.y+a.h],p2=[bx,b.y];
    /* по пути вниз стоят другие блоки — обходим сбоку по просвету между столбцами */
    const M=prCurM,ob=M&&M.els.includes(a)?M.els.filter(e=>e!==a&&e!==b&&e.t!=="pool"&&e.y>a.y+a.h-2&&e.y+e.h<b.y+2&&e.x<ax+4&&e.x+e.w>ax-4):[];
    if(ob.length){const right=bx>=ax,sx=right?Math.max(...ob.map(e=>e.x+e.w),a.x+a.w)+22:Math.min(...ob.map(e=>e.x),a.x)-22,p0=[right?a.x+a.w:a.x,prCy(a)],yy=b.y-18;
      if(Math.abs(bx-sx)<4)return[p0,[sx,p0[1]],[sx,b.y]];return[p0,[sx,p0[1]],[sx,yy],[bx,yy],p2]}
    if(Math.abs(p1[0]-p2[0])<2)return[p1,[p1[0],p2[1]]];
    if(prIsGw(a.t)&&Math.abs(bx-ax)>a.w/2){const s=bx>ax?[a.x+a.w,prCy(a)]:[a.x,prCy(a)];return[s,[bx,s[1]],p2]}
    const my=Math.round((p1[1]+p2[1])/2);return[p1,[p1[0],my],[p2[0],my],p2]}
  if(Math.abs(prCy(a)-prCy(b))<Math.max(a.h,b.h)/2){const r=bx>ax;return[[r?a.x+a.w:a.x,prCy(a)],[r?b.x:b.x+b.w,prCy(b)]]}
  const side=Math.max(a.x+a.w,b.x+b.w)+30,p1=[a.x+a.w,prCy(a)],p2=[b.x+b.w,prCy(b)];return[p1,[side,p1[1]],[side,p2[1]],p2]}

/* ---------- проверка по нотациям ---------- */
function prValidateX(m){
  const nt=prNt(m),R=[],add=(lvl,msg,ids,tip)=>R.push({lvl,msg,ids:ids||[],tip:tip||""}),nm=e=>e.name?`«${e.name}»`:PR_T[e.t].toLowerCase();
  const seq=m.flows.filter(f=>f.t==="seq"),inc=id=>seq.filter(f=>f.to===id),out=id=>seq.filter(f=>f.from===id),byId=id=>m.els.find(e=>e.id===id);
  const main=m.els.filter(e=>prIsNode(e.t));
  if(!main.length){add("info","Схема пуста — выберите элемент в палитре слева или дважды щёлкните по полю.");return R}
  main.forEach(e=>{if(!String(e.name||"").trim()&&e.t!=="fc_con"&&!prIsGw(e.t))add("warn",`${PR_T[e.t]} без названия.`,[e.id])});
  if(nt==="epc"){
    const evs=main.filter(e=>e.t==="epc_ev");
    if(!main.some(e=>e.t==="epc_ev"&&!inc(e.id).length))add("err","Процесс eEPC должен начинаться с события.",main.slice(0,1).map(e=>e.id),"Добавьте сверху событие: «Поступил заказ».");
    if(!main.some(e=>e.t==="epc_ev"&&!out(e.id).length))add("err","Процесс eEPC должен заканчиваться событием.",main.slice(-1).map(e=>e.id),"Добавьте внизу событие-результат: «Заказ отгружен».");
    seq.forEach(f=>{const a=byId(f.from),b=byId(f.to);if(!a||!b)return;
      if(a.t==="epc_fn"&&b.t==="epc_fn"||a.t==="epc_path"&&b.t==="epc_fn"||a.t==="epc_fn"&&b.t==="epc_path")add("warn",`Между функциями ${nm(a)} и ${nm(b)} нет события.`,[f.id],"В eEPC функции и события чередуются: вставьте событие-результат первой функции.");
      if(a.t==="epc_ev"&&b.t==="epc_ev")add("warn",`Два события подряд: ${nm(a)} → ${nm(b)}.`,[f.id],"Между событиями должна быть функция.");
      if(a.t==="epc_ev"&&(b.t==="epc_xor"||b.t==="epc_or")&&out(b.id).length>1)add("err",`После события ${nm(a)} стоит развилка «ИЛИ» — событие не принимает решений.`,[b.id],"Решение принимает функция: поставьте функцию перед оператором.")});
    main.filter(e=>e.t==="epc_fn").forEach(e=>{if(!m.flows.some(f=>(f.from===e.id||f.to===e.id)&&(byId(f.from===e.id?f.to:f.from)||{}).t==="epc_org"))add("info",`У функции ${nm(e)} не указана оргединица — кто её выполняет?`,[e.id],"Добавьте оргединицу (жёлтый овал) и соедините с функцией.")});
  }
  if(nt==="flow"){
    const terms=main.filter(e=>e.t==="fc_term");
    if(!terms.some(e=>!inc(e.id).length&&out(e.id).length))add("err","Нет блока «Начало».",main.slice(0,1).map(e=>e.id),"Алгоритм начинается со скруглённого блока «Начало».");
    if(!terms.some(e=>inc(e.id).length&&!out(e.id).length))add("err","Нет блока «Конец».",main.slice(-1).map(e=>e.id));
    main.filter(e=>e.t==="fc_dec").forEach(e=>{const o=out(e.id);if(o.length<2)add("err",`У условия ${nm(e)} меньше двух выходов.`,[e.id],"У условия два выхода: «Да» и «Нет».");else if(o.some(f=>!f.name))add("warn",`Выходы условия ${nm(e)} не подписаны.`,[e.id],"Подпишите стрелки «Да» / «Нет».")});
    terms.filter(e=>inc(e.id).length&&out(e.id).length).forEach(e=>add("warn",`Блок ${nm(e)} одновременно и вход, и выход.`,[e.id]));
  }
  if(nt==="idef0"){
    const bl=main.filter(e=>e.t==="i0_fn"),has=(e,k,role)=>String((e.icom||{})[k]||"").trim()||m.flows.some(f=>(k==="o"?f.from===e.id:f.to===e.id&&(f.role||"in")===role));
    bl.forEach(e=>{if(!has(e,"o"))add("err",`У блока ${nm(e)} нет выхода.`,[e.id],"По IDEF0 у функции обязательно есть результат — стрелка справа.");
      if(!has(e,"c","ctrl"))add("warn",`У блока ${nm(e)} нет управления.`,[e.id],"Управление (сверху) — правила, регламенты, приказы, по которым выполняется функция.");
      if(!has(e,"m","mech"))add("info",`У блока ${nm(e)} не указаны механизмы — кто или что выполняет.`,[e.id])});
    if(bl.length>6)add("info",`На диаграмме ${bl.length} блоков — по стандарту 3–6.`,[],"Сгруппируйте блоки и вынесите детали в декомпозицию (ссылка на процесс нижнего уровня).");
  }
  if(nt==="vad"){const ch=main.filter(e=>e.t==="vad_fn");if(ch.length&&!ch.some(e=>e.link))add("info","Звенья цепочки не связаны с детальными процессами.",[],"У звена в свойствах выберите «Детализация» — двойной переход откроет процесс нижнего уровня.");}
  if(nt!=="vad"&&nt!=="idef0")main.filter(e=>!inc(e.id).length&&!out(e.id).length&&!prIsStart(m,e)).forEach(e=>add("warn",`Элемент ${nm(e)} ни с чем не связан.`,[e.id]));
  return R;
}

/* ---------- раскладка ---------- */
function prLayoutX(m){
  const nt=prNt(m),nodes=m.els.filter(e=>prIsNode(e.t));if(!nodes.length)return;
  const byId=Object.fromEntries(nodes.map(e=>[e.id,e])),outs={};nodes.forEach(e=>outs[e.id]=[]);
  m.flows.filter(f=>f.t==="seq"&&byId[f.from]&&byId[f.to]).forEach(f=>outs[f.from].push(f.to));
  const st={},fwd={};nodes.forEach(e=>fwd[e.id]=[]);
  const order=nodes.slice().sort((a,b)=>(prIsStart(m,a)?0:1)-(prIsStart(m,b)?0:1)||a.y-b.y||a.x-b.x);
  const dfs=id=>{st[id]=1;outs[id].forEach(t=>{if(st[t]===1)return;fwd[id].push(t);if(!st[t])dfs(t)});st[id]=2};order.forEach(e=>{if(!st[e.id])dfs(e.id)});
  const rank={},indeg={};nodes.forEach(e=>{indeg[e.id]=0;rank[e.id]=0});Object.values(fwd).forEach(a=>a.forEach(t=>indeg[t]++));
  const q=nodes.filter(e=>!indeg[e.id]).map(e=>e.id),seen=[];while(q.length){const id=q.shift();seen.push(id);fwd[id].forEach(t=>{rank[t]=Math.max(rank[t],rank[id]+1);if(!--indeg[t])q.push(t)})}
  if(nt==="idef0"){nodes.slice().sort((a,b)=>rank[a.id]-rank[b.id]||a.y-b.y).forEach((e,i)=>{e.x=140+i*260;e.y=120+i*170})}
  else if(nt==="vad"){const ch=nodes.slice().sort((a,b)=>rank[a.id]-rank[b.id]||a.x-b.x);let x=80;ch.forEach(e=>{e.x=x;e.y=120;x+=e.w+36})}
  else{   /* сверху вниз: ветки держат свои столбцы, основной путь — по центру */
    const ROW=nt==="epc"?100:105,GAP=50;
    const ext={};nodes.forEach(e=>ext[e.id]={L:0,R:0});m.els.filter(e=>PR_SUPPORT.has(e.t)&&e.t!=="note").forEach(e=>{const f=m.flows.find(f=>f.from===e.id||f.to===e.id);if(!f)return;const o=ext[f.from===e.id?f.to:f.from];if(!o)return;
      if(e.t==="epc_org")o.L=Math.max(o.L,e.w+50);else o.R+=e.w+(o.R?16:50)});
    const lab={};m.flows.forEach(f=>{if(f.t==="seq")lab[f.from+">"+f.to]=String(f.name||"").toLowerCase()});
    const pre={};nodes.forEach(e=>pre[e.id]=[]);Object.entries(fwd).forEach(([a,l])=>l.forEach(t=>pre[t].push(a)));
    const desc=id=>{const S=new Set(),st=[id];while(st.length){const x=st.pop();if(S.has(x))continue;S.add(x);fwd[x].forEach(t=>st.push(t))}return S.size};
    const col={},want={};let s0=0;
    seen.forEach(id=>{const P=pre[id];
      if(!P.length){col[id]=s0;s0+=1;return}
      if(P.length===1){const p=P[0],kids=fwd[p];if(kids.length===1){col[id]=col[p];return}
        if(!want[p]){const main=kids.find(k=>lab[p+">"+k]==="нет")||kids.slice().sort((a,b)=>desc(b)-desc(a))[0];want[p]={};want[p][main]=col[p];let k=0;
          /* боковая ветка — в столбец, который свободен на её высоте */
          const busy=(c,r0,r1)=>Object.keys(col).some(n=>col[n]===c&&rank[n]>=r0&&rank[n]<=r1)||Object.values(want).some(w=>Object.entries(w).some(([n,cc])=>cc===c&&n!==main&&rank[n]>=r0&&rank[n]<=r1));
          kids.filter(x=>x!==main).forEach(x=>{const r0=rank[p],r1=rank[x]+3;for(let d=1;d<8;d++){const L=col[p]-d,R=col[p]+d;const c=!busy(L,r0,r1)?L:!busy(R,r0,r1)?R:null;if(c!=null){want[p][x]=c;break}}if(want[p][x]==null)want[p][x]=col[p]-(++k)})}
        col[id]=want[p][id];return}
      col[id]=P.map(p=>col[p]).sort((a,b)=>Math.abs(a)-Math.abs(b)||a-b)[0]});
    /* один столбец в одной строке — один узел */
    const byR={};seen.forEach(id=>{(byR[rank[id]]=byR[rank[id]]||[]).push(id)});
    Object.values(byR).forEach(a=>{const used=new Set();a.sort((x,y)=>Math.abs(col[x])-Math.abs(col[y])).forEach(id=>{let c=col[id];const dir=c<0?-1:1;while(used.has(c))c+=dir;col[id]=c;used.add(c)})});
    const cw=Math.max(150,...nodes.map(e=>ext[e.id].L+Math.max(e.w,150)+ext[e.id].R))+GAP;
    nodes.forEach(e=>{const X=ext[e.id],c=col[e.id]||0,inner=Math.max(e.w,150);const cx=400+c*cw+(X.L-X.R)/2;e.x=Math.round(cx-e.w/2);e.y=Math.round(80+rank[e.id]*ROW+(ROW-e.h)/2)});
  }
  /* оргединицы, документы, системы — рядом со своими функциями */
  const used={};m.els.filter(e=>PR_SUPPORT.has(e.t)).forEach(e=>{const f=m.flows.find(f=>f.from===e.id||f.to===e.id);if(!f)return;const o=m.els.find(x=>x.id===(f.from===e.id?f.to:f.from));if(!o||PR_SUPPORT.has(o.t))return;
    const k=o.id+(e.t==="epc_org"?"L":"R"),n=used[k]=(used[k]||0)+1;
    if(nt==="vad"){e.x=Math.round(prCx(o)-e.w/2);e.y=Math.round(o.y+o.h+40+(n-1)*(e.h+12));return}
    if(e.t==="epc_org"){e.x=Math.round(o.x-e.w-50);e.y=Math.round(prCy(o)-e.h/2+(n-1)*(e.h+10))}
    else{e.x=Math.round(o.x+o.w+50+(n-1)*(e.w+16));e.y=Math.round(prCy(o)-e.h/2)}});
}

/* ---------- палитра по нотации ---------- */
function prPalIcon(t){const s0=PR_SZ[t]||[100,60],s=s0[0]>60?[56,Math.round(Math.min(40,56*s0[1]/s0[0]+8))]:s0,e={id:"pal",t,x:0,y:0,w:s[0],h:s[1],name:"",sub:""};
  const body=t.includes("_")?prShapeX(e,{}):t==="pool"?"":prShape(e,{});const pad=4;
  if(t==="pool")return'<svg viewBox="0 0 24 24"><rect x="2.5" y="4" width="19" height="16" rx="1.5" fill="#FBFAF8" stroke="#8D8784" stroke-width="1.4"/><path d="M6.5 4v16M6.5 12h15" stroke="#8D8784" stroke-width="1.2"/></svg>';
  return`<svg viewBox="${-pad} ${-pad} ${s[0]+pad*2} ${s[1]+pad*2}" preserveAspectRatio="xMidYMid meet">${body.replace(/<text[\s\S]*?<\/text>/g,"")}</svg>`}
function prRenderPal(){const nt=prNt(PR.m),P=PR_NT[nt];
  $("#prPal").innerHTML=`<div class="prp-nt" title="${esc(P.d)}">${esc(nt==="bpmn"?"BPMN":nt==="epc"?"eEPC":nt==="idef0"?"IDEF0":nt==="vad"?"VAD":"Блок")}</div>`+P.pal.map(t=>t==="|"?"<i></i>":`<button type="button" data-prtool="${t}" title="${esc(PR_T[t])}">${prPalIcon(t)}</button>`).join("");
  PR.palNt=nt}

/* ---------- шаблоны других нотаций ---------- */
PR_TPL.push(
  {k:"epc_order",nt:"epc",n:"Обработка заказа (eEPC)",d:"Событие → функция → событие, оргединицы и 1С",spec:{nt:"epc",steps:[
    {id:"e1",t:"epc_ev",name:"Поступил заказ клиента"},{id:"f1",t:"epc_fn",name:"Зарегистрировать заказ",dur:10},{id:"e2",t:"epc_ev",name:"Заказ зарегистрирован"},{id:"f2",t:"epc_fn",name:"Проверить наличие товара",dur:5},
    {id:"x",t:"epc_xor"},{id:"e3",t:"epc_ev",name:"Товар в наличии"},{id:"e4",t:"epc_ev",name:"Товара нет"},{id:"f3",t:"epc_fn",name:"Отгрузить товар",dur:40},{id:"f4",t:"epc_fn",name:"Заказать у поставщика",dur:20},
    {id:"e5",t:"epc_ev",name:"Заказ отгружен"},{id:"e6",t:"epc_ev",name:"Заказ поставщику оформлен"}],
    links:[["e1","f1"],["f1","e2"],["e2","f2"],["f2","x"],["x","e3"],["x","e4"],["e3","f3"],["e4","f4"],["f3","e5"],["f4","e6"]],
    data:[{t:"epc_org",name:"Отдел продаж",link:["f1","in"]},{t:"epc_sys",name:"1С:УТ",link:["f1","out"]},{t:"epc_doc",name:"Заказ клиента",link:["f1","out"]},{t:"epc_org",name:"Склад",link:["f3","in"]},{t:"epc_doc",name:"Реализация товаров",link:["f3","out"]},{t:"epc_org",name:"Отдел закупок",link:["f4","in"]}]}},
  {k:"idef0_impl",nt:"idef0",n:"Внедрение 1С (IDEF0)",d:"Обследование → проект → разработка → внедрение",spec:{nt:"idef0",steps:[
    {id:"a",t:"i0_fn",name:"Обследовать процессы заказчика",icom:{i:"Запрос заказчика",c:"Договор\nМетодика обследования",m:"Аналитик"}},
    {id:"b",t:"i0_fn",name:"Спроектировать решение",icom:{c:"Стандарты 1С",m:"Архитектор"}},
    {id:"c",t:"i0_fn",name:"Разработать доработки",icom:{c:"Техническое задание",m:"Разработчик 1С\n1С:Предприятие"}},
    {id:"d",t:"i0_fn",name:"Внедрить и обучить",icom:{o:"Работающая система",c:"План внедрения",m:"Консультант"}}],
    links:[["a","b","Отчёт об обследовании"],["b","c","Техническое задание"],["c","d","Доработанная конфигурация"]]}},
  {k:"vad_trade",nt:"vad",n:"Цепочка ценности торговой компании",d:"Верхний уровень для портфеля процессов",spec:{nt:"vad",steps:[
    {id:"a",t:"vad_fn",name:"Закупки"},{id:"b",t:"vad_fn",name:"Складская логистика"},{id:"c",t:"vad_fn",name:"Продажи"},{id:"d",t:"vad_fn",name:"Доставка"},{id:"e",t:"vad_fn",name:"Сервис и возвраты"}],
    links:[["a","b"],["b","c"],["c","d"],["d","e"]],data:[{t:"epc_org",name:"Отдел закупок",link:["a","in"]},{t:"epc_org",name:"Склад",link:["b","in"]},{t:"epc_org",name:"Отдел продаж",link:["c","in"]},{t:"epc_org",name:"Логистика",link:["d","in"]}]}},
  {k:"flow_post",nt:"flow",n:"Алгоритм проведения документа",d:"Блок-схема: проверки и запись движений",spec:{nt:"flow",steps:[
    {id:"s",t:"fc_term",name:"Начало проведения"},{id:"a",t:"fc_proc",name:"Проверить заполнение реквизитов"},{id:"d",t:"fc_dec",name:"Реквизиты заполнены?"},{id:"e",t:"fc_io",name:"Сообщить об ошибке"},
    {id:"b",t:"fc_pre",name:"Проверить остатки"},{id:"d2",t:"fc_dec",name:"Остатков хватает?"},{id:"c",t:"fc_proc",name:"Записать движения регистров"},{id:"x",t:"fc_term",name:"Отказ"},{id:"z",t:"fc_term",name:"Документ проведён"}],
    links:[["s","a"],["a","d"],["d","b","Да"],["d","e","Нет"],["e","x"],["b","d2"],["d2","c","Да"],["d2","e","Нет"],["c","z"]]}}
);
/* blank-схемы по нотациям */
function prBlankNt(nt){const m=prEmpty();if(nt!=="bpmn")m.nt=nt;
  const first={bpmn:["start","Начало"],epc:["epc_ev","Событие-триггер"],idef0:["i0_fn","Функция"],vad:["vad_fn","Процесс"],flow:["fc_term","Начало"]}[nt];
  const e=prNew(first[0],nt==="epc"||nt==="flow"?400:180,nt==="epc"||nt==="flow"?110:220,{name:first[1]});m.els.push(e);return{m,s:e}}

/* ---------- связь с 1С ---------- */
const PR_1C_KIND=["Документ","Справочник","Регистр сведений","Регистр накопления","Регистр бухгалтерии","Отчёт","Обработка","Бизнес-процесс","Задача","Перечисление","План видов характеристик"];
function prObjSuggest(){
  const set=new Set();PR.list.forEach(p=>((p.model||{}).els||[]).forEach(e=>{if(e.obj)set.add(e.obj)}));
  (PR.m?PR.m.els:[]).forEach(e=>{if(e.obj)set.add(e.obj)});
  try{S.forms.forEach(f=>{if(f.obj)set.add(f.obj)})}catch(e){}
  PR_1C_KIND.forEach(k=>set.add(k+"."));return[...set].sort((a,b)=>a.localeCompare(b,"ru"))}
function prFormsList(){try{return S.forms.map(f=>({id:f.id,title:f.title||"Форма",proj:(S.projects.find(p=>p.id===f.projectId)||{}).name||""}))}catch(e){return[]}}
async function prOpenForm(fid){
  if(!fid)return;if(!prFormsList().some(f=>f.id===fid)){toast("Форма не найдена — возможно, её удалили");return}
  await prSaveNow();$("#prc").hidden=true;$("#apps").hidden=true;setApp("forms");try{await openForm(fid);toast("Открыта форма из шага процесса")}catch(e){toast("Не удалось открыть форму")}
}
function prOpenLinked(id){if(!PR.list.some(p=>p.id===id)){toast("Процесс нижнего уровня не найден");return}prSaveNow();prOpen(id);toast("Детализация. Вернуться — в списке слева")}
/* реестр объектов 1С по всем процессам и каркас ТЗ */
function prObjRegistry(){
  const rows={};PR.list.forEach(p=>{const m=p.id===PR.cur?PR.m:p.model;if(!m)return;const nums=prNumbers(m);
    m.els.forEach(e=>{if(!e.obj&&!e.form)return;const k=(e.obj||"")+"|"+(e.form||"");const r=rows[k]=rows[k]||{obj:e.obj||"",form:e.form,formTitle:e.formTitle||"",uses:[]};r.uses.push({p:p.title,pid:p.id,step:(nums[e.id]?nums[e.id]+". ":"")+(e.name||PR_T[e.t])})})});
  return Object.values(rows).sort((a,b)=>(a.obj||a.formTitle).localeCompare(b.obj||b.formTitle,"ru"));
}
function prObjDialog(){
  const R=prObjRegistry(),cur=PR.m?PR.m.els.filter(e=>e.obj||e.form).length:0;
  modal("Объекты 1С в процессах",`<p class="p-note">Какие документы, справочники и формы участвуют в процессах — чтобы понимать, что затронет доработка. Привязать объект к шагу: выделите шаг → «Свойства» → «Объект 1С».</p>
    ${R.length?`<div class="rc-wrap"><table class="cmp-t ob-t"><tr><th>Объект 1С</th><th>Форма в конструкторе</th><th>Где используется</th></tr>${R.map(r=>`<tr><td><b>${esc(r.obj||"—")}</b></td><td>${r.form?`<button type="button" class="lnk" data-prform="${esc(r.form)}">${esc(r.formTitle||"Форма")}</button>`:"—"}</td><td>${r.uses.map(u=>`<button type="button" class="lnk" data-pruse="${esc(u.pid)}">${esc(u.p)}</button>: ${esc(u.step)}`).join("<br>")}</td></tr>`).join("")}</table></div>`:'<div class="prs-ok"><b>Пока ничего не привязано</b><p>Укажите у шагов, с какими объектами 1С они работают.</p></div>'}`,
    [["Закрыть",null],...(cur&&dcExec()?[["Каркас ТЗ по этому процессу",()=>{prMakeTz()},true]]:[])]);
  const box=$(".modal");box.classList.add("prt-modal");
  box.addEventListener("click",e=>{const f=e.target.closest("[data-prform]"),u=e.target.closest("[data-pruse]");if(f){closeModal();prOpenForm(f.dataset.prform)}if(u){closeModal();prOpen(u.dataset.pruse)}});
}
async function prMakeTz(){
  const m=PR.m,nums=prNumbers(m),steps=m.els.filter(e=>(e.obj||e.form)&&prIsNode(e.t)).sort((a,b)=>(nums[a.id]||999)-(nums[b.id]||999));if(!steps.length){toast("Ни один шаг не связан с объектами 1С");return}
  const B=[],T=(tag,h)=>B.push({id:"b"+uid(),h:`<${tag}>${h}</${tag}>`}),base=(PR.title||"процесс").replace(/\s*[—-]\s*как (есть|будет)$/i,"");
  T("h2","1. Общие сведения");T("p",`Доработки конфигурации 1С для процесса «${esc(base)}». ${esc((prDoc()||{}).desc||"")}`);
  T("h2","2. Схема процесса");const img=await prPngData(m,"",PR.num?nums:null);if(img)B.push({id:"b"+uid(),h:`<p><img src="${img}"></p>`});
  T("h2","3. Объекты и формы по шагам");
  B.push({id:"b"+uid(),h:`<table><tr><th>№</th><th>Шаг процесса</th><th>Исполнитель</th><th>Объект 1С</th><th>Форма</th><th>Что нужно сделать</th></tr>${steps.map(e=>`<tr><td>${nums[e.id]||""}</td><td>${esc(e.name||PR_T[e.t])}</td><td>${esc(prPerformer(m,e))}</td><td>${esc(e.obj||"")}</td><td>${esc(e.formTitle||"")}</td><td>${esc(e.doc||"Описать требования")}</td></tr>`).join("")}</table>`});
  const objs=[...new Set(steps.map(e=>e.obj).filter(Boolean))];
  T("h2","4. Требования к объектам");objs.forEach(o=>{T("h3",esc(o));T("p","Реквизиты, табличные части, проверки при записи и проведении, права доступа: …")});
  T("h2","5. Приёмка");T("p","Сценарии проверки — по шагам процесса: пройти процесс в режиме «Проиграть» на тестовой базе.");
  T("p",`<i>Каркас сформирован из схемы «${esc(PR.title)}» ${dcTime(Date.now())}.</i>`);
  const id="d"+uid();try{await appPut("docs",id,{title:"ТЗ: доработки по процессу «"+base+"»",space:(prDoc()||{}).folder||"Техническое задание",blocks:B,by:dcMe(),createdAt:now(),updatedAt:now(),upBy:dcMe(),proc:PR.cur});
    await appPut("docstatus",id,{status:"draft",log:[{at:now(),who:dcMe(),act:"Каркас ТЗ сформирован из процесса",note:PR.title}]})}catch(e){toast("Не удалось создать документ: "+e.message);return}
  prSaveNow();$("#prc").hidden=true;openDocs();DC.cur=id;DC.mode="view";dcRender();setApp("docs");toast("Каркас ТЗ создан в «Документации»");
}

/* --- «Процессы», этап 4: волшебное поле — схема из текста (разбор на месте; Claude — где доступен) --- */
/* глаголы: «принимает» → «принимать» → «принять» */
const PR_IRR={пишет:"писать",пишут:"писать",ждёт:"ждать",ждет:"ждать",ждут:"ждать",берёт:"брать",берет:"брать",берут:"брать",ведёт:"вести",ведет:"вести",ведут:"вести",везёт:"везти",везет:"везти",несёт:"нести",несет:"нести",идёт:"идти",идет:"идти",шлёт:"слать",шлет:"слать",ищет:"искать",ищут:"искать",кладёт:"класть",кладет:"класть",едет:"ехать",едут:"ехать",звонят:"звонить",пьёт:"пить",даёт:"давать",дает:"давать",дают:"давать",
  ставит:"ставить",ставят:"ставить",шьёт:"шить",моет:"мыть",закроет:"закрыть",откроет:"открыть",напишет:"написать",сделает:"сделать",проверит:"проверить",отправит:"отправить",примет:"принять",примут:"принять",возьмёт:"взять",возьмет:"взять",найдёт:"найти",найдет:"найти",придёт:"прийти",придет:"прийти",пришлёт:"прислать",пришлет:"прислать",вышлет:"выслать",
  может:"",могут:"",должен:"",должна:"",должны:"",нужно:"",надо:""};
const PR_NOUN=new Set("режим аноним интим счёт счет отчёт отчет учёт учет расчёт расчет пересчёт пересчет зачёт зачет бюджет пакет объект проект предмет ответ совет кабинет интернет билет лимит кредит аудит визит депозит транзит дебет приоритет комитет эффект аспект реестр ит итог свет брит акцепт рецепт конверт паспорт экспорт импорт транспорт отпуск продукт кит магнит сайт лифт софт инвойс спецсчёт субсчёт субсчет".split(" "));
const PR_PF={принимать:"принять",проверять:"проверить",оформлять:"оформить",отправлять:"отправить",выставлять:"выставить",заполнять:"заполнить",согласовывать:"согласовать",подписывать:"подписать",отгружать:"отгрузить",собирать:"собрать",получать:"получить",создавать:"создать",передавать:"передать",выдавать:"выдать",вносить:"внести",заказывать:"заказать",оплачивать:"оплатить",рассчитывать:"рассчитать",списывать:"списать",уточнять:"уточнить",решать:"решить",готовить:"подготовить",формировать:"сформировать",резервировать:"зарезервировать",регистрировать:"зарегистрировать",проводить:"провести",печатать:"распечатать",звонить:"позвонить",сверять:"сверить",вводить:"ввести",заводить:"завести",уведомлять:"уведомить",сообщать:"сообщить",информировать:"проинформировать",закрывать:"закрыть",открывать:"открыть",контролировать:"проконтролировать",фиксировать:"зафиксировать",делать:"сделать",писать:"написать",выбирать:"выбрать",осматривать:"осмотреть",публиковать:"опубликовать",утверждать:"утвердить",загружать:"загрузить",выгружать:"выгрузить",считать:"посчитать",доставлять:"доставить",упаковывать:"упаковать",возвращать:"вернуть",исправлять:"исправить",обрабатывать:"обработать",анализировать:"проанализировать",планировать:"запланировать",назначать:"назначить",приходовать:"оприходовать",размещать:"разместить",искать:"найти",включать:"включить",добавлять:"добавить",удалять:"удалить",обновлять:"обновить",переводить:"перевести",выполнять:"выполнить",запускать:"запустить",тестировать:"протестировать",внедрять:"внедрить",обучать:"обучить",настраивать:"настроить",разрабатывать:"разработать",описывать:"описать",проектировать:"спроектировать",оценивать:"оценить",давать:"дать",брать:"взять",отдавать:"отдать",продавать:"продать",покупать:"купить",закупать:"закупить",сдавать:"сдать",выписывать:"выписать",вызывать:"вызвать",показывать:"показать",рассматривать:"рассмотреть",изучать:"изучить",одобрять:"одобрить",отклонять:"отклонить",отменять:"отменить",подтверждать:"подтвердить",привозить:"привезти",отвозить:"отвезти",составлять:"составить",присваивать:"присвоить",фактурировать:"выставить счёт-фактуру",распределять:"распределить",перемещать:"переместить",комплектовать:"укомплектовать",маркировать:"промаркировать",взвешивать:"взвесить",пересчитывать:"пересчитать",актуализировать:"актуализировать",инвентаризировать:"провести инвентаризацию",выпускать:"выпустить",производить:"произвести",изготавливать:"изготовить",ремонтировать:"отремонтировать",чинить:"починить",устанавливать:"установить",монтировать:"смонтировать",списать:"списать",звать:"позвать",просить:"попросить",требовать:"потребовать",ждать:"дождаться",начислять:"начислить",удерживать:"удержать",перечислять:"перечислить",платить:"заплатить",погашать:"погасить",переносить:"перенести",сохранять:"сохранить",архивировать:"заархивировать",сканировать:"отсканировать",прикреплять:"прикрепить",прикладывать:"приложить",направлять:"направить",пересылать:"переслать",возмещать:"возместить",компенсировать:"компенсировать",обзванивать:"обзвонить",приглашать:"пригласить",встречать:"встретить",проводить_:"провести",оставлять:"оставить",дорабатывать:"доработать",заключать:"заключить",продлевать:"продлить",расторгать:"расторгнуть",выезжать:"выехать",приезжать:"приехать",забирать:"забрать",выгружать_:"выгрузить",подбирать:"подобрать",ставить:"поставить",создавать_:"создать",отправлять_:"отправить",заносить:"занести",относить:"отнести",приносить:"принести",вычитывать:"вычитать",редактировать:"отредактировать",визировать:"завизировать",регистрировать_:"зарегистрировать",обзвонить:"обзвонить",выявлять:"выявить",идти:"пойти",присылать:"прислать",приезжать_:"приехать",звонить_:"позвонить",запрашивать:"запросить",спрашивать:"спросить",отвечать:"ответить",ждать_:"дождаться",ехать:"поехать",бежать:"сбегать",устранять:"устранить",сопровождать:"сопроводить",консультировать:"проконсультировать"};
const PR_ROLEW=/^(менеджер|склад|кладовщ|бухгалт|кассир|клиент|покупател|заказчик|поставщик|руководител|директор|начальник|юрист|логист|курьер|водител|аналитик|архитектор|разработчик|программист|консультант|тестировщик|оператор|специалист|сотрудник|инициатор|согласующ|экономист|казначе|снабжен|закупщик|продав|администратор|секретар|кадровик|отдел|служб|департамент|систем|1с|робот|бот|банк|контрагент|исполнител|пользовател|экспедитор|мастер|технолог|инженер|диспетчер|приёмщик|приемщик|контролёр|контролер|охран|ревизор|аудитор|финансист|маркетолог|дизайнер|отк|цех|бригадир|комплектовщик|сборщик|упаковщик|грузчик|сервис|портал|сайт|кадр|hr|ит|it|руководство|бухгалтерия|продажи|закупки|производство|логистика|транспорт|приёмка|приемка|комиссия|совет|правление|ceo|cfo|pm|тимлид|лид)/i;
const PR_SKIPW=new Set(["и","а","но","затем","потом","далее","сначала","после","этого","чего","также","тоже","ещё","еще","сразу","обычно","всегда","иногда","уже","опять","снова","здесь","там","тут","он","она","они","оно","мы","я","вы","все","каждый","это"]);
function prVerbInf(w){const l=w.toLowerCase();if(l in PR_IRR)return PR_IRR[l];if(PR_NOUN.has(l)||l.length<4)return null;
  const R=[[/ивают$/,"ивать"],[/ывают$/,"ывать"],[/уют$/,"овать"],[/ают$/,"ать"],[/яют$/,"ять"],[/еют$/,"еть"],[/ивает$/,"ивать"],[/ывает$/,"ывать"],[/ует$/,"овать"],[/аёт$/,"авать"],[/ает$/,"ать"],[/яет$/,"ять"],[/еет$/,"еть"],[/([^аеёиоуыэюя])ит$/,"$1ить"],[/([^аеёиоуыэюя])ят$/,"$1ить"],[/ываем$/,"ывать"],[/иваем$/,"ивать"],[/уем$/,"овать"],[/аем$/,"ать"],[/яем$/,"ять"],[/([^аеёиоуыэюя])им$/,"$1ить"]];
  for(const[r,s]of R)if(r.test(l))return l.replace(r,s);
  if(/^[а-яё]{4,}(ать|ять|ить|еть|уть|ыть|оть|ти|чь)$/.test(l)&&!/(ость|асть|печать|память|сеть|мать|гать)$/.test(l))return l;return null}
const PR_PREP=/^(в|во|на|по|с|со|к|ко|от|до|из|за|для|о|об|при|у|без|через|между|над|под|перед|про)$/i;
const prIsRefl=w=>/^[а-яё]{3,}(ется|ётся|ится|ются|ятся|утся|ется)$/i.test(w)&&!PR_NOUN.has(w.toLowerCase());
const prCap=s=>s?s.charAt(0).toUpperCase()+s.slice(1):s;
const prLow=s=>s&&!/^[А-ЯЁA-Z0-9]{2}/.test(s)?s.charAt(0).toLowerCase()+s.slice(1):s;
const prClean=s=>String(s||"").replace(/\s+/g," ").replace(/^[\s,;:—–\-]+|[\s,;:—–\-.!]+$/g,"").trim();
/* длительность: «(15 мин)», «за 2 часа», «в течение дня» */
function prDurOf(s,wait){const U=(n,u)=>{u=u.toLowerCase();const d=wait?1440:480;return Math.round(n*(/^м/.test(u)?1:/^ч/.test(u)?60:/^(д|сут)/.test(u)?d:/^нед/.test(u)?d*(wait?7:5):/^мес/.test(u)?d*(wait?30:21):1))};
  const re=wait?/(?:\(\s*|(?:^|\s)(?:за|в течение|около|примерно|до|~)\s+|(?:^|\s))(\d+(?:[.,]\d+)?|пол)\s*(мин[а-яё]*|м(?=[\s).,]|$)|час[а-яё]*|ч(?=[\s).,]|$)|дн[а-яё]*|день|сут[а-яё]*|недел[а-яё]*|нед(?=[\s).,]|$)|месяц[а-яё]*|мес(?=[\s).,]|$))\s*\)?/i
    :/(?:\(\s*|(?:^|\s)(?:за|в течение|около|примерно|~)\s+)(\d+(?:[.,]\d+)?|пол)\s*(мин[а-яё]*|м(?=[\s).,]|$)|час[а-яё]*|ч(?=[\s).,]|$)|дн[а-яё]*|день|сут[а-яё]*|недел[а-яё]*|нед(?=[\s).,]|$))\s*\)?/i;
  let m=s.match(re);if(m){const n=m[1]==="пол"?.5:parseFloat(m[1].replace(",","."));return{v:U(n,m[2]),s:s.replace(m[0]," ")}}
  m=s.match(/(?:\(\s*|(?:^|\s)(?:за|в течение)\s+)(минуту|час|день|неделю|сутки|месяц)\s*\)?/i);if(m)return{v:U(1,m[1]),s:s.replace(m[0]," ")};return{v:0,s}}
const prCamel=s=>s.replace(/[«»"]/g,"").split(/[\s\-]+/).filter(Boolean).map(w=>prCap(w)).join("").replace(/[^0-9A-Za-zА-Яа-яЁё_]/g,"");
/* одно действие: исполнитель, имя, вид задачи, 1С, длительность */
function prClause(raw,ctx){
  let s=" "+raw+" ",it={k:"task",role:"",sub:"",dur:0,obj:""};
  const d=prDurOf(s,false);if(d.v){it.dur=d.v;s=d.s}
  const why=s.match(/,?\s+(?:для\s+того,?\s+)?(чтобы|чтоб)\s+(.+)$/i);if(why){it.doc=prCap(why[1]+" "+prClean(why[2]));s=s.slice(0,why.index)+" "}
  if(/\s(в|во|через)\s+1[сcС]\b|\sв\s+1[сcС](?=[\s,.;:]|$)|\s1[сcС]:/i.test(s)){it.in1c=true;it.sub="user";s=s.replace(/\s(?:в|через)\s+1[сcС](?:[:\s]+[А-ЯЁA-Z][^\s,]*)?(?=[\s,.;:]|$)/i," ")}
  const ob=s.match(/(документ|справочник|регистр сведений|регистр накопления|отч[её]т|обработк|бизнес-процесс)[а-яё]*\s+«([^»]+)»/i);
  if(ob){const k=ob[1].toLowerCase(),kind=k.startsWith("документ")?"Документ":k.startsWith("справоч")?"Справочник":k.startsWith("регистр св")?"РегистрСведений":k.startsWith("регистр н")?"РегистрНакопления":k.startsWith("отч")?"Отчет":k.startsWith("обработ")?"Обработка":"БизнесПроцесс";it.obj=kind+"."+prCamel(ob[2]);it.sub=it.sub||"user"}
  if(/(^|\s)(автоматически|сама?\s+система|система\s+сама|робот|без участия)(?=[\s,.;:]|$)/i.test(s)){it.sub="service";s=s.replace(/(^|\s)автоматически(?=[\s,.;:]|$)/i," ")}
  if(/(^|\s)вручную(?=[\s,.;:]|$)/i.test(s)){it.sub="manual";s=s.replace(/(^|\s)вручную(?=[\s,.;:]|$)/i," ")}
  s=s.replace(/(^|\s)(сам|сама|сами|сразу|потом|затем)(?=[\s,.]|$)/gi," ");
  s=prClean(s);
  /* «Склад: собрать заказ», «(Склад)» */
  let m=s.match(/^([^:?]{2,40}?)\s*:\s+(.+)$/);if(m&&m[1].split(" ").length<=4&&!m[1].split(" ").some(w=>prVerbInf(w)!=null||prIsRefl(w))){it.role=prCap(prClean(m[1]));s=m[2]}
  m=s.match(/^(.+?)\s*\(([^()]{2,40})\)$/);if(m&&!/\d/.test(m[2])){it.role=prCap(m[2].trim());s=m[1]}
  let W=s.split(" ").filter(Boolean);while(W.length>1&&PR_SKIPW.has(W[0].toLowerCase())&&!/^(он|она|они|мы)$/i.test(W[0]))W.shift();
  if(W.length&&/^(он|она|они|оно)$/i.test(W[0])){W.shift();it.role=it.role||ctx.role||""}
  if(W.length&&/^(мы|я)$/i.test(W[0])){W.shift()}
  let vi=-1,refl=false;for(let i=0;i<Math.min(W.length,6);i++){const w=W[i].replace(/[,.;:]$/,"");if(prVerbInf(w)!=null&&prVerbInf(w)!==""||prIsRefl(w)){vi=i;refl=prIsRefl(w);break}if(PR_IRR[w.toLowerCase()]===""){W.splice(i,1);i--}}
  if(vi>0&&!it.role){const pre=W.slice(0,vi),aft=W.slice(vi+1);
    if(!refl&&!PR_ROLEW.test(pre[0])&&aft.length&&PR_ROLEW.test(aft[aft.length-1])&&!/(у|ю|ам|ям|ом|ем|ой|ей)$/i.test(aft[aft.length-1])&&aft.length<=3&&!PR_PREP.test(aft[aft.length-2]||"")){   /* «заявку принимает менеджер» */
      it.role=prCap(aft[aft.length-1]);W=[W[vi],...pre.map((w,i)=>i?w:prLow(w)),...aft.slice(0,-1)];vi=0}
    else if(pre.length<=4&&(PR_ROLEW.test(pre[0])&&!PR_PREP.test(pre[0])||!pre.some(w=>PR_PREP.test(w)))){
      if(pre.some(w=>PR_ROLEW.test(w)&&!/(у|ю|ам|ям|ом|ем)$/i.test(w))&&!PR_PREP.test(pre[0])||/^[А-ЯЁ]/.test(pre[0])&&pre.length<=3&&!refl&&!/[ую]$/i.test(pre[pre.length-1])){it.role=prCap(pre.join(" "));W=W.slice(vi);vi=0}}}
  if(vi===0&&!refl){const inf=prVerbInf(W[0].replace(/[,.;:]$/,""));let rest=W.slice(1);
    /* «принимает заявку менеджер» */
    if(!it.role&&rest.length>1&&PR_ROLEW.test(rest[rest.length-1])&&!/(у|ю|ам|ям|ом|ем|ой|ей|а|я|и|ы)$/i.test(rest[rest.length-1])&&rest.length<=6&&!PR_PREP.test(rest[rest.length-2]||"")){it.role=prCap(rest[rest.length-1]);rest=rest.slice(0,-1)}
    it.name=prCap(((PR_PF[inf]||inf)+" "+rest.join(" ")).trim())}
  else it.name=!refl&&/^(в|во|на|к|ко)$/i.test(W[0]||"")?"Пойти "+W.join(" "):prCap(W.join(" "));
  if(/^(отправить|направить|уведомить|сообщить|переслать|выслать|написать)(\s|$)/i.test(it.name)&&!it.sub)it.sub="send";
  if(/^(получить)(\s|$)/i.test(it.name)&&/(письм|сообщ|ответ|уведомл)/i.test(it.name)&&!it.sub)it.sub="receive";
  if(it.obj){const nm2=it.name.replace(/\s*(документ|справочник|регистр сведений|регистр накопления|отч[её]т|обработк|бизнес-процесс)[а-яё]*\s+«[^»]+»/i,"");if(nm2.split(" ").length>=2)it.name=nm2}
  it.name=prClean(it.name).slice(0,90);it.roleSet=!!it.role;it.raw=prCap(prClean(raw.replace(/\(\s*\d[^)]*\)/g,"")));if(it.role)it.role=it.role.replace(/[.,;:]+$/,"");return it}
/* текст → список пунктов */
function prSplitClauses(s){
  const Q=[];s=s.replace(/«[^»]*»/g,q=>{Q.push(q);return"\u0001"+(Q.length-1)+"\u0002"});
  s=s.replace(/,?\s+(?:а\s+|и\s+)?(?:одновременно|параллельно|в\s+то\s+же\s+время|тем\s+временем)(?:\s+с\s+этим)?\s*[,:—–-]?\s+/gi," затем \u0003");
  let parts=s.split(/,?\s+(?:а\s+)?(?:затем|потом|после\s+(?:этого|чего)|далее|и\s+наконец|наконец)\s*,?\s+/i);
  /* «…, покупает его там», «… и идёт домой» — новый шаг, только если дальше правда глагол */
  const isV=w=>{w=(w||"").replace(/[,.;:]$/,"");const v=prVerbInf(w);return v!=null&&v!==""&&/(ет|ёт|ит|ют|ят|ут|ать|ять|ить|еть|ти)$/i.test(w)};
  /* новое действие: глагол сразу или «бухгалтер проводит…» — исполнитель и глагол в первых словах */
  const starts=nx=>{const W=nx.trim().split(/\s+/);while(W.length>1&&/^(снова|повторно|опять|сразу|затем|потом|также|тоже|ещё|еще|заново|обязательно|обычно|дополнительно)$/i.test(W[0]))W.shift();if(isV(W[0]))return true;for(let k=1;k<=3&&k<W.length;k++)if(isV(W[k]))return PR_ROLEW.test(W[0])&&!PR_PREP.test(W[0]);return false};
  parts=parts.flatMap(p=>{const bits=p.split(/(,\s+(?:а\s+|и\s+)?|\s+и\s+|\s+а\s+)/),out=[bits[0]];for(let i=1;i<bits.length;i+=2){const nx=bits[i+1]||"";
    if(starts(nx)&&!/^\s*(если|когда|чтобы|чтоб|который|которая|которые|что)\s/i.test(nx))out.push(nx);else out[out.length-1]+=bits[i]+nx}return out});
  /* «и проверяет» без исполнителя — делит, только если дальше и правда глагол */
  return parts.map(p=>p.replace(/\u0001(\d+)\u0002/g,(_,i)=>Q[+i])).map(p=>p.startsWith("\u0003")?"\u0003"+prClean(p.slice(1)):prClean(p)).filter(x=>x&&x!=="\u0003")}
function prCondCompl(c1,c2){const neg=c=>/(^|\s)(нет|не|нету|отсутству[а-яё]*)(\s|$)/i.test(c);if(neg(c1)===neg(c2))return false;
  const STOP=["нет","не","есть","имеется","нету","его","её","ее","их","он","она","они","оно","это","так","тогда","то","всё","все"];
  const ws=c=>c.toLowerCase().replace(/[^а-яёa-z0-9\s]/g," ").split(/\s+/).filter(w=>w&&!STOP.includes(w)&&!/^отсутству/.test(w)).map(w=>w.slice(0,5));
  const w1=ws(c1),w2=ws(c2);return!w2.length||w2.some(w=>w1.includes(w))}
function prMagicItems(text){
  const Q=[];let t=String(text||"").replace(/«[^»]*»/g,q=>{Q.push(q);return"\u0001"+(Q.length-1)+"\u0002"});
  t=t.replace(/\r/g,"").replace(/^\s*(\d+[.)]|[-•*–—])\s+/gm,"").replace(/\s*(?:→|->|=>|⇒)\s*/g,".\n");
  const sents=t.split(/(?<=[.!?;])\s+|\n+/).map(x=>x.replace(/\u0001(\d+)\u0002/g,(_,i)=>Q[+i])).map(x=>x.trim().replace(/[.;!]+$/,"")).filter(x=>x&&!/^\d+$/.test(x));
  const root=[],ctx={role:"",tasks:[],first:true};let L=null;   /* L — последняя развилка: {node,list,br,parent} */
  const clauses=s=>prSplitClauses(s).map(c=>{const par=c.startsWith("\u0003"),r=prItem(par?c.slice(1):c,ctx);if(par&&r)[].concat(r)[0].par=true;return r}).flat().filter(Boolean);
  const NEG=/(?:^|[,;.]\s*|\s)(?:а\s+)?(?:иначе|в\s+противном\s+случае|если\s+же\s+нет|а\s+если\s+нет|если\s+нет|если\s+не\s+так|нет\s*[—–-])\s*[,:—–-]?\s*/i;
  const ended=l=>l.length&&l[l.length-1].k==="end"||l.length&&l[l.length-1].k==="loop";
  const isLast=x=>x&&x.list[x.list.length-1]===x.node;
  /* ветка, в которую сейчас «пишет» текст: самая вложенная последняя развилка */
  const frag=(s,parentL,out)=>{out=out||[];const keep=L;L=parentL;parse(s,out);const inner=L;L=keep;return{out,inner:inner!==parentL?inner:null}};
  const mkIf=(cond,th,el,list)=>{const node={k:"if",cond:prCap(cond),role:ctx.role,then:[],els:[]};list.push(node);const me={node,list,br:el?"els":"then",parent:L};
    const a=th?frag(th,me,node.then):{};const b=el?frag(el,me,node.els):{};
    L=b.inner||a.inner||me;if(!b.inner&&!a.inner)L=me;return me};
  const mentions=(txt,role)=>{const st=(role||"").toLowerCase().split(/\s+/)[0].slice(0,6);return st.length>=4&&String(txt).toLowerCase().includes(st)};
  const branchText=br=>br.map(x=>x.raw||x.name||"").join(" ");
  function parse(s,list){
    s=s.trim();if(!s)return;
    /* условие в середине фразы: «Дима покупает шашлык, если шашлыка нет, тогда …» */
    const mid=s.match(/^(?!(?:а\s+|и\s+)?(?:если|в\s+случае)\s)(.+?)(?:,\s*|\s+[—–-]\s+|\s+)(?:а\s+)?(?:если|в\s+случае,?\s*если)\s+(.+)$/i);
    if(mid&&prClean(mid[1]).split(" ").length>=2&&!/\?$/.test(mid[1])){list.push(...clauses(mid[1]));s="если "+mid[2]}
    let m=s.match(/^(?:а\s+|и\s+)?(?:если|в\s+случае,?\s*если|в\s+случае|при\s+условии,?\s*что)\s+(.+)$/i);
    if(m){let body=m[1],cond,rest;const sep=body.match(/\s+[—–-]\s+|\s*:\s+|,\s*(?:то|тогда|значит)\s+|\s+(?:то|тогда)\s+|,\s+/);
      if(sep){cond=body.slice(0,sep.index);rest=body.slice(sep.index+sep[0].length)}else{cond=body;rest="";
        /* сказано голосом, без запятых: «если товара нет менеджер заказывает у поставщика» — граница там, где начинается действие */
        const W=body.split(/\s+/),isV=w=>{const v=prVerbInf(w);return v!=null&&v!==""};
        for(let k=1;k<W.length;k++){if(PR_ROLEW.test(W[k])&&!/(у|ю|ам|ям|ом|ем|ой|ей)$/i.test(W[k])&&W.slice(k+1,k+4).some(isV)||k>=2&&isV(W[k])&&!/(ет|ит|ют|ят)$/i.test(W[k-1])&&!/^(нет|не|есть)$/i.test(W[k])){if(/^(не)$/i.test(W[k-1]))continue;cond=W.slice(0,k).join(" ");rest=W.slice(k).join(" ");break}}}
      cond=prClean(cond);const yn=cond.toLowerCase();
      if((yn==="да"||yn==="нет")&&L){const tgt=yn==="да"?L.node.then:L.node.els;const f=frag(rest,L,tgt);L.br=yn==="да"?"then":"els";if(f.inner)L=f.inner;return}
      let th=rest,el="";const ng=rest.match(NEG);if(ng){th=rest.slice(0,ng.index);el=rest.slice(ng.index+ng[0].length)}
      /* «Если X — … . Если не X / его нет / сложный — …» — вторая ветка той же развилки */
      for(let c=L;c;c=c.parent){if(isLast(c)&&!c.node.els.length&&(prCondCompl(c.node.cond,cond)||c.node.then.length&&/^[а-яё]+$/i.test(cond)&&cond.split(" ").length===1&&!/^(да|нет)$/i.test(cond))){
        c.br="els";const f=frag(th,c,c.node.els);if(el)frag(el,c,c.node.then);c.br="els";L=f.inner||c;return}}
      const me=mkIf(cond,th,el,list);if(!th&&!el)me.node.wait=true;return}
    /* «Иначе.» отдельной фразой (так бывает при диктовке) — следующая фраза пойдёт в эту ветку */
    if(/^(?:а\s+)?(?:иначе|в\s+противном\s+случае|если\s+нет|нет)$/i.test(s)&&L){L.br="els";L.node.wait=true;return}
    if(/^(?:если\s+)?да$/i.test(s)&&L){L.br="then";L.node.wait=true;return}
    m=s.match(/^(?:а\s+)?(?:иначе|в\s+противном\s+случае|если\s+же\s+нет|если\s+нет|нет)\s*[,:—–-]?\s*(.+)$/i);
    if(m&&L){let x=m[1];if(/^сразу\s+/i.test(x)){x=x.replace(/^сразу\s+/i,"");const i=L.list.indexOf(L.node),f=frag(x,L.parent);L.list.splice(i+1,0,...f.out);return}
      const f=frag(x,L,L.node.els);L.br="els";if(f.inner)L=f.inner;return}
    m=s.match(/^(?:да)\s*[,:—–-]+\s*(.+)$/i);if(m&&L){const f=frag(m[1],L,L.node.then);L.br="then";if(f.inner)L=f.inner;return}
    if(/\?$/.test(s)){let q=s.replace(/\?+$/,"");const it=prClause(q,ctx);if(it.role)ctx.role=it.role;
      const node={k:"if",cond:prCap(q.replace(/^[^:]{2,40}:\s+/,"")),role:it.role||ctx.role,then:[],els:[],ask:true};list.push(node);L={node,list,br:"then",parent:L};return}
    m=s.match(/^(?:и\s+|а\s+)?(?:одновременно|параллельно|в\s+то\s+же\s+время|в\s+это\s+же\s+время|в\s+это\s+время|тем\s+временем)(?:\s+с\s+этим)?\s*[,:—–-]?\s*(.+)$/i);
    if(m){const cs=clauses(m[1]);cs.forEach(c=>c.par=true);list.push(...cs);return}
    const cs=clauses(s);if(!cs.length)return;
    /* продолжение ветки сразу после развилки */
    if(L&&isLast(L)&&list===L.list&&L.node.wait){L.node[L.br].push(...cs);L.node.wait=false;return}
    if(L&&isLast(L)&&list===L.list){const br=L.node[L.br];
      if(cs[0].k==="end"&&!ended(br)&&br.length){br.push(...cs);return}
      const r=cs[0].roleSet&&cs[0].role;if(r&&br.length&&!ended(br)&&mentions(branchText(br),r)&&!L.list.slice(0,L.list.indexOf(L.node)).some(x=>x.role===r)){br.push(...cs);return}}
    list.push(...cs)}
  for(const s of sents)parse(s,root);
  return root;
  function prItem(c,ctx){
    const first=ctx.first;ctx.first=false;
    let m=c.match(/^(?:начало|старт|триггер)(?:\s*[:—–-]\s*(.*))?$/i);if(m){return{k:"start",name:prCap(prClean(m[1]||""))||"Начало",role:ctx.role}}
    if(/^начало\s+[а-яё]/i.test(c))return{k:"start",name:prCap(c),role:ctx.role};
    m=c.match(/^(?:конец|финиш|завершение|итог|результат)(?:\s*[:—–-]\s*(.*))?$/i);if(m)return{k:"end",name:prCap(prClean(m[1]||""))||"Конец",role:ctx.role};
    if(/^конец\s+[а-яё]/i.test(c))return{k:"end",name:prCap(c),role:ctx.role};
    if(/^(?:процесс\s+)?(?:заверш|законч|прекращ|останавлив|остана)[а-яё]*(?:\s+процесс)?$/i.test(c))return{k:"end",name:"Конец",role:ctx.role};
    if(/^(?:отказ|отмена|отклонено|не\s+согласовано)$/i.test(c))return{k:"end",name:prCap(c),role:ctx.role};
    m=c.match(/^когда\s+(.+)$/i);if(m){const nm=prCap(prClean(m[1]));return first?{k:"start",name:nm,role:ctx.role,sub:"message"}:{k:"inter",sub:"message",name:nm,role:ctx.role}}
    m=c.match(/^через\s+(.+?(?:мин[а-яё]*|час[а-яё]*|дн[а-яё]*|день|сут[а-яё]*|недел[а-яё]*|месяц[а-яё]*))(?:[,\s]+(.+))?$/i);
    if(m){const d=prDurOf(" "+m[1],true);const ev={k:"inter",sub:"timer",name:"Через "+m[1],wait:d.v,role:ctx.role};if(m[2]){const a=prItem(m[2],ctx);if(a&&!Array.isArray(a)){return[ev,a]}}return ev}
    m=c.match(/^(?:(?:мы\s+)?(?:ждём|ждем|ждать|ждёт|ждет|ждут|ожидаем|ожидает|ожидают|ожидание|ожидать|пауза|дожидаемся|дожидается))\s*(.*)$/i)||c.match(/^([^:]{2,30}?)\s+(?:ждёт|ждет|ожидает|ждут|ожидают)\s+(.*)$/i)&&[null,c.replace(/^([^:]{2,30}?)\s+(?:ждёт|ждет|ожидает|ждут|ожидают)\s+/i,"")];
    if(m){const d=prDurOf(" "+m[1],true);let nm=prClean(d.s);const msg=/(оплат|ответ|письм|подтвержд|сообщ|звон|заявк|документ|поступлен|согласован|счёт|счет|акт|товар|груз|деньг|решени|постав)/i.test(nm);
      if(msg){const w=nm.split(" "),f=w[0].toLowerCase();let nom=f.replace(/([еа])ния$/,"$1ние").replace(/у$/,"а").replace(/ю$/,"я");w[0]=nom;const g=/ние$/.test(nom)?"о":/[ая]$/.test(nom)?"а":/[ое]$/.test(nom)?"о":/[ыи]$/.test(nom)?"ы":"";nm=prCap(w.join(" "))+" получен"+g}
      else if(!nm&&d.v)nm=prClean(m[1]);
      return{k:"inter",sub:msg?"message":d.v?"timer":"",name:prCap(nm)||"Ожидание",wait:d.v,role:ctx.role}}
    /* возврат: «снова отправляет на согласование руководителю», «возвращается к проверке» */
    if(/(^|\s)(снова|повторно|опять|заново|ещё\s+раз|еще\s+раз)(\s|$)|^возвращ[а-яё]*\s+(к|на)\s/i.test(c)&&ctx.tasks.length){
      const it0=prClause(c.replace(/(^|\s)(снова|повторно|опять|заново|ещё\s+раз|еще\s+раз)(?=\s|$)/gi," "),Object.assign({},ctx));
      const st=w=>w.toLowerCase().replace(/[^а-яёa-z0-9]/g,"").slice(0,5);const W=new Set(String(it0.name||"").split(/\s+/).slice(1).map(st).filter(x=>x.length>=4));
      const raw=c.toLowerCase();let best=null,bs=0;ctx.tasks.forEach(tk=>{let sc=String(tk.name).split(/\s+/).map(st).filter(x=>W.has(x)).length;if(tk.role&&mentions(raw,tk.role))sc+=1.5;if(it0.name&&tk.name.toLowerCase()===it0.name.toLowerCase())sc+=3;if(sc>bs||sc===bs&&sc>0){best=tk;bs=sc}});
      if(best&&bs>=1)return{k:"loop",to:best,role:ctx.role}}
    const it=prClause(c,ctx);if(!it.name)return null;
    if(it.role)ctx.role=it.role;else it.role=ctx.role;
    ctx.tasks.push(it);return it}
}
/* пункты → граф (общий, в терминах BPMN) */
function prMagicGraph(items,opt){
  items=items.flat();const N=[],E=[];let n=0,endId=null;const nid=()=>"m"+(++n);
  const emit=(o,pend)=>{o.id=nid();N.push(o);pend.forEach(p=>E.push([p.id,o.id,p.label||""]));return[{id:o.id}]};
  /* параллельные: «… одновременно X» — группа с предыдущим пунктом */
  const group=list=>{const out=[];list.forEach(it=>{if(it.k==="if"){it.then=group(it.then);it.els=group(it.els)}
    if(it.par&&out.length){const prev=out[out.length-1];if(prev.k==="and")prev.br.push(it);else out[out.length-1]={k:"and",br:[prev,it],role:prev.role}}else out.push(it)});return out};
  const run=(list,pend)=>{for(const it of list){if(!pend.length&&N.length)break;pend=step(it,pend)}return pend};
  const step=(it,pend)=>{
    if(it.k==="loop"){if(it.to&&it.to.nid)pend.forEach(p=>E.push([p.id,it.to.nid,p.label||""]));return[]}
    if(it.k==="end"){if(/^конец$/i.test(it.name)&&endId){pend.forEach(p=>E.push([p.id,endId,p.label||""]));return[]}const r=emit({t:"end",name:it.name,role:it.role},pend);if(/^конец$/i.test(it.name))endId=r[0].id;return[]}
    if(it.k==="start")return emit({t:N.length?"inter":"start",name:it.name,role:it.role,sub:N.length?"message":(it.sub||"")},pend);
    if(it.k==="inter")return emit({t:"inter",name:it.name,sub:it.sub||"",wait:it.wait||0,role:it.role},pend);
    if(it.k==="if"){const g=emit({t:"xor",name:/\?$/.test(it.cond)?it.cond:it.cond+"?",cond:it.cond,role:((pend.length===1&&N.find(x=>x.id===pend[0].id))||{}).role||it.role},pend)[0].id;
      const a=it.then.length?run(it.then,[{id:g,label:"Да"}]):[{id:g,label:"Да"}];const b=it.els.length?run(it.els,[{id:g,label:"Нет"}]):[{id:g,label:"Нет"}];return a.concat(b)}
    if(it.k==="and"){const s=emit({t:"and",name:"",role:it.role},pend)[0].id;const outs=it.br.flatMap(b=>run([b],[{id:s}]));return outs.length?emit({t:"and",name:"",role:it.br[it.br.length-1].role,join:true},outs):[]}
    const r=emit({t:"task",name:it.name,role:it.role,sub:it.sub||"",dur:it.dur||0,obj:it.obj||"",in1c:!!it.in1c,doc:it.doc||""},pend);it.nid=r[0].id;return r};
  /* одинаковый хвост у веток «Да» и «Нет» — один раз после развилки; «купить его» → «купить шашлык» */
  const ended=l=>l.length&&(l[l.length-1].k==="end"||l[l.length-1].k==="loop");
  const key=it=>it&&it.k==="task"?(it.role||"")+"|"+it.name.toLowerCase():it&&it.k==="end"?"end|"+it.name.toLowerCase():null;
  const tidy=list=>{const out=[];list.forEach(it=>{if(it.k!=="if"){out.push(it);return}it.then=tidy(it.then);it.els=tidy(it.els);
      let subj=(it.cond||"").toLowerCase().split(/\s+/)[0]||"";if(/\s(нет|не\s)/i.test(" "+(it.cond||"")+" ")&&/[^аеиоуыэюя]а$/.test(subj))subj=subj.slice(0,-1);if(subj&&!/^(не|нет|его|её|ее|их|он|она|они|это|все|всё)$/.test(subj)&&/[бвгджзклмнпрстфхцчшщйое]$/.test(subj))
        [...it.then,...it.els].forEach(x=>{if(x.k==="task")x.name=x.name.replace(/(^|\s)его(?=\s|$)/i,"$1"+subj)});
      [it.then,it.els].forEach(b=>{const l=b[b.length-1];if(l&&l.k==="task"&&/^(Отменить|Прервать|Прекратить|Остановить|Аннулировать)\s/.test(l.name)&&!ended(b))b.push({k:"end",name:"Конец",role:l.role})});
      const tail=[];while(it.then.length&&it.els.length&&key(it.then[it.then.length-1])&&key(it.then[it.then.length-1])===key(it.els[it.els.length-1])){tail.unshift(it.then.pop());it.els.pop()}
      out.push(it,...tail)});return out};
  items=tidy(items);
  const list=group(items);
  /* старт: если первый пункт — «поступила заявка», «клиент обращается» */
  if(opt.start&&list.length&&list[0].k==="task"){const f=list[0];if(/^(поступ|приход|пришл|пришёл|пришел|получен|появ|возник|обращ|оставить|зайти|позвонить|прислать|присыла|прийти)/i.test(f.name)||/^(клиент|покупател|заказчик|контрагент)/i.test(f.role||"")&&/^(оставить|прислать|позвонить|отправить|обратиться|написать|заказать|оформить заявку|сделать заказ)/i.test(f.name))
    list[0]={k:"start",name:(f.raw||f.name).slice(0,90),role:/^(клиент|покупател|заказчик|контрагент|поставщик)/i.test(f.role||"")?f.role:""}}
  let pend=[];if(opt.start&&!(list[0]&&list[0].k==="start"))pend=emit({t:"start",name:"Начало",role:(list.find(x=>x.role)||{}).role||""},[]);
  pend=run(list,pend);
  if(opt.end&&pend.length){if(endId)pend.forEach(p=>E.push([p.id,endId,p.label||""]));else emit({t:"end",name:"Конец",role:(N[N.length-1]||{}).role||""},pend);pend=[]}
  return{N,E,pend}}
/* «Принять заявку» → «Заявка принята» — название события после функции (eEPC) */
const PR_PART={принять:"принят",проверить:"проверен",оформить:"оформлен",отправить:"отправлен",выставить:"выставлен",заполнить:"заполнен",согласовать:"согласован",подписать:"подписан",отгрузить:"отгружен",собрать:"собран",получить:"получен",создать:"создан",передать:"передан",зарегистрировать:"зарегистрирован",оплатить:"оплачен",провести:"проведён",вернуть:"возвращён",утвердить:"утверждён",разместить:"размещён",заказать:"заказан",рассчитать:"рассчитан",списать:"списан",сформировать:"сформирован",зарезервировать:"зарезервирован",доставить:"доставлен",исправить:"исправлен",обработать:"обработан",закрыть:"закрыт",решить:"решён",рассмотреть:"рассмотрен",доработать:"доработан",внести:"внесён",ввести:"введён",подготовить:"подготовлен",распечатать:"распечатан",уточнить:"уточнён",одобрить:"одобрен",отклонить:"отклонён",отменить:"отменён",подтвердить:"подтверждён",составить:"составлен",выдать:"выдан",купить:"куплен",закупить:"закуплен",упаковать:"упакован",загрузить:"загружен",выгрузить:"выгружен",опубликовать:"опубликован",назначить:"назначен",запланировать:"запланирован",выполнить:"выполнен",сверить:"сверен",оприходовать:"оприходован",зафиксировать:"зафиксирован",начислить:"начислен",перечислить:"перечислен",доработать_:"доработан",протестировать:"протестирован",внедрить:"внедрён",настроить:"настроен",разработать:"разработан",описать:"описан",спроектировать:"спроектирован",оценить:"оценён",обследовать:"обследован"};
function prEvName(name){const W=String(name||"").split(/\s+/),v=(W[0]||"").toLowerCase(),p=PR_PART[v];
  if(!p||W.length<2||PR_PREP.test(W[1]))return name+" — выполнено";
  let o=W.slice(1);let f=o[0].toLowerCase();if(/^(его|её|ее|их)$/.test(f))return name+" — выполнено";
  f=f.replace(/у$/,"а").replace(/ю$/,"я");o[0]=f;
  const st=p.replace(/ё/g,"е"),part=/[ая]$/.test(f)?st+"а":/[ое]$/.test(f)&&!/ие$/.test(f)?st+"о":/ие$/.test(f)?st+"о":/[ыи]$/.test(f)?st+"ы":p;
  const k=o.findIndex((w,i)=>i>0&&PR_PREP.test(w)),obj=k>0?o.slice(0,k):o,tail=k>0?" "+o.slice(k).join(" "):"";
  return prCap(obj.join(" "))+" "+part+tail}
/* граф → описание для prBuild в нужной нотации */
function prMagicSpec(text,nt,opt){
  const items=prMagicItems(text),flat=nt==="idef0"||nt==="vad"||nt==="flow";
  const flatten=l=>l.flatMap(it=>{if(it.k==="if"&&(nt==="idef0"||nt==="vad"))return[...flatten(it.then),...flatten(it.els)];if(it.k==="if"){it.then=flatten(it.then);it.els=flatten(it.els);return[it]}if(!(nt==="bpmn"||nt==="epc"))it.par=false;return[it]});
  let its=flatten(items.flat());if(nt==="idef0"||nt==="vad")its=its.filter(x=>x.k==="task");
  const G=prMagicGraph(its,{start:opt.replace&&(nt==="bpmn"||nt==="epc"||nt==="flow"),end:opt.replace&&(nt==="bpmn"||nt==="epc"||nt==="flow")});
  /* «Менеджер» и «Менеджер по продажам», «Специалист» и «Специалиста второй линии» — одна роль, полное название */
  {const all=[...new Set(G.N.map(x=>x.role).filter(Boolean))],st=r=>r.toLowerCase().split(/\s+/)[0].slice(0,6),full={};
    all.forEach(r=>{const best=all.filter(o=>st(o)===st(r)).sort((a,b)=>b.length-a.length)[0];full[r]=best});G.N.forEach(x=>{if(x.role)x.role=full[x.role]})}
  const roles=[...new Set(G.N.map(x=>x.role).filter(Boolean))];
  const spec={nt,steps:[],links:[],data:[]};const S=spec.steps,L=spec.links;
  if(nt==="bpmn"){if(roles.length){spec.lanes=roles;G.N.forEach(x=>{if(!x.role)x.role=roles[0]})}
    G.N.forEach(x=>{const s={id:x.id,t:x.t,name:x.name,sub:x.sub||""};if(x.doc)s.doc=x.doc;if(roles.length)s.lane=x.role;if(x.dur)s.dur=x.dur;if(x.wait)s.wait=x.wait;if(x.obj)s.obj=x.obj;S.push(s)});G.E.forEach(e=>L.push(e))}
  else if(nt==="epc"){const map={start:"epc_ev",end:"epc_ev",inter:"epc_ev",task:"epc_fn",xor:"epc_xor",and:"epc_and"},byId={};G.N.forEach(x=>byId[x.id]=x);let k=0;
    const nomG=w=>/[кгхжшчщ]и$/i.test(w)?w.replace(/и$/i,"а"):/ы$/i.test(w)?w.replace(/ы$/i,"а"):/и$/i.test(w)?w.replace(/и$/i,"я"):/а$/i.test(w)?w.replace(/а$/i,""):w;
    const neg=c=>/\sнет$/i.test(c)?prCap(c.replace(/\sнет$/i,"").split(" ").map((w,i)=>i?w:nomG(w)).join(" "))+" есть":/^не\s/i.test(c)?prCap(c.replace(/^не\s+/i,"")):/\sне\s/i.test(c)?prCap(c.replace(/\sне\s/i," ")):c.split(" ").length>1?c.replace(/\s(\S+)$/," не $1"):"Не "+prLow(c);
    G.N.forEach(x=>{const s={id:x.id,t:map[x.t],name:x.t==="xor"||x.t==="and"?"":x.name};if(x.dur)s.dur=x.dur;if(x.obj)s.obj=x.obj;S.push(s);
      if(x.t==="task"){if(x.role)spec.data.push({t:"epc_org",name:x.role,link:[x.id,"in"]});if(x.in1c)spec.data.push({t:"epc_sys",name:"1С",link:[x.id,"out"]})}});
    G.E.forEach(([a,b,l])=>{const A=byId[a],B=byId[b];
      if(A.t==="xor"&&B.t!=="end"&&B.t!=="start"&&B.t!=="inter"){const id="ev"+(++k);S.push({id,t:"epc_ev",name:l==="Нет"?neg(A.cond):prCap(A.cond)});L.push([a,id],[id,b]);return}
      if(A.t==="task"&&B.t==="task"){const id="ev"+(++k);S.push({id,t:"epc_ev",name:prEvName(A.name)});L.push([a,id],[id,b]);return}
      L.push([a,b])});
    if(opt.replace)G.N.filter(x=>x.t==="task"&&!G.E.some(e=>e[0]===x.id)).forEach(x=>{const id="ev"+(++k);S.push({id,t:"epc_ev",name:prEvName(x.name)});L.push([x.id,id])})}
  else if(nt==="flow"){G.N.forEach(x=>{const t=x.t==="start"||x.t==="end"?"fc_term":x.t==="xor"?"fc_dec":(x.sub==="send"||x.sub==="receive"||/^(ввести|вывести|распечатать|напечатать|показать|сообщить|уведомить|отправить|получить)(\s|$)/i.test(x.name))?"fc_io":"fc_proc";
      const s={id:x.id,t,name:x.t==="inter"?"Ждать: "+prLow(x.name):x.name};if(x.obj)s.obj=x.obj;S.push(s)});G.E.forEach(e=>L.push(e))}
  else{const t=nt==="idef0"?"i0_fn":"vad_fn";G.N.forEach(x=>{const s={id:x.id,t,name:x.name};if(x.obj)s.obj=x.obj;
      if(nt==="idef0"){const m=[x.role,x.in1c?"1С":""].filter(Boolean).join("\n");if(m)s.icom={m}}else if(x.role)spec.data.push({t:"epc_org",name:x.role,link:[x.id,"in"]});S.push(s)});G.E.forEach(([a,b])=>L.push([a,b]))}
  /* в режиме «продолжить» ветки без конца — к следующему шагу схемы */
  spec.open=G.pend.map(p=>p.id);
  spec.stats={steps:G.N.filter(x=>x.t==="task").length,gw:G.N.filter(x=>x.t==="xor").length,par:G.N.filter(x=>x.t==="and"&&!x.join).length,ev:G.N.filter(x=>x.t==="inter"||x.t==="start"||x.t==="end").length,roles,obj:G.N.filter(x=>x.obj||x.in1c).length};
  return spec}

/* ---------- слияние фрагмента со схемой ---------- */
const PR_DEFNAMES=new Set(["","Начало","Первый шаг","Конец","Шаг","Событие-триггер","Функция","Процесс"]);
function prMagicEmptyish(m){const nodes=m.els.filter(e=>prIsNode(e.t)&&!PR_SUPPORT.has(e.t));return!m.els.some(e=>e.t==="pool")&&nodes.length<=3&&nodes.every(e=>PR_DEFNAMES.has(e.name||""))}
function prMagicAnchor(m){
  const sel=PR.sel.length===1&&m.els.find(e=>e.id===PR.sel[0]);
  if(sel&&prIsNode(sel.t)&&!PR_SUPPORT.has(sel.t)&&!(sel.t==="end"||prIsEnd(m,sel)&&sel.t!=="epc_ev"))return{a:sel};
  const seq=m.flows.filter(f=>f.t==="seq"),nodes=m.els.filter(e=>prIsNode(e.t)&&!PR_SUPPORT.has(e.t));
  const end=sel&&(sel.t==="end"||prIsEnd(m,sel))?sel:nodes.filter(e=>e.t==="end"||prIsEnd(m,e)&&e.t!=="epc_ev").sort((a,b)=>b.x-a.x)[0];
  if(end){const f=seq.find(f=>f.to===end.id);if(f)return{a:m.els.find(e=>e.id===f.from),end,cut:f.id}}
  const leaf=nodes.filter(e=>!seq.some(f=>f.from===e.id)).sort((a,b)=>(b.x+b.y)-(a.x+a.y))[0];return{a:leaf||null}}
function prMagicMerge(base,spec,force){
  const replace=force==="replace"||force!=="append"&&prMagicEmptyish(base);
  const fr=prBuild(Object.assign({},spec));const newIds=fr.els.filter(e=>e.t!=="pool").map(e=>e.id);
  if(replace){if(base.nt)fr.nt=base.nt;return{m:fr,newIds,replace:true}}
  const m=JSON.parse(JSON.stringify(base)),nt=prNt(m),v=PR_NT[nt].dir==="v";const A=prMagicAnchor(m),a=A.a;
  const fp=fr.els.find(e=>e.t==="pool"),els=fr.els.filter(e=>e.t!=="pool"),nodes=els.filter(e=>prIsNode(e.t)&&!PR_SUPPORT.has(e.t));
  if(!nodes.length)return{m,newIds:[],replace:false};
  const seq=fr.flows.filter(f=>f.t==="seq"),firsts=nodes.filter(e=>!seq.some(f=>f.to===e.id)),fb=prBBox({els,flows:[]}),f0=firsts[0]||nodes[0];
  let dx,dy;if(a){if(v){dx=prCx(a)-prCx(f0);dy=a.y+a.h+56-fb.y}else{dx=a.x+a.w+70-fb.x;dy=prCy(a)-prCy(f0)}}else{const b=prBBox(m);if(v){dx=b.x+b.w/2-(fb.x+fb.w/2);dy=b.y+b.h+80-fb.y}else{dx=b.x+b.w+90-fb.x;dy=b.y-fb.y}}
  /* дорожки: шаг встаёт в дорожку своего исполнителя; новой роли — новая дорожка */
  const P=m.els.find(e=>e.t==="pool"),laneOf={};if(fp)els.forEach(e=>{const l=prLaneOf(fr,e);if(l&&l.name)laneOf[e.id]=l.name});
  els.forEach(e=>{e.x=Math.round(e.x+dx);e.y=Math.round(e.y+dy)});
  if(P&&fp){const key=s=>String(s||"").toLowerCase().replace(/[^а-яёa-z0-9]/g,"").slice(0,10);
    const find=n=>{const k=key(n);return P.lanes.find(l=>key(l.name)===k)||P.lanes.find(l=>{const q=key(l.name);return q&&k&&(q.startsWith(k)||k.startsWith(q))})};
    Object.values(laneOf).forEach(n=>{if(!find(n)){if(P.lanes.length===1&&!P.lanes[0].name){P.lanes[0].name=n}else{P.lanes.push({id:prId("lane"),name:n,h:140});P.h=P.lanes.reduce((s,l)=>s+l.h,0)}}});
    const R=prLaneRects(P);els.forEach(e=>{const n=laneOf[e.id];if(!n)return;const ln=find(n),r=ln&&R.find(r=>r.id===ln.id);if(r)e.y=Math.round(r.y+r.h/2-e.h/2)})}
  m.els.push(...els);m.flows.push(...fr.flows);
  /* вставка в середину: шаги после выделенного сдвигаются, связи идут через новый фрагмент */
  if(a&&!A.end&&!prIsGw(a.t)){const out=m.flows.filter(f=>f.t==="seq"&&f.from===a.id&&!els.some(e=>e.id===f.to));
    if(out.length){const fs=new Set(els.map(e=>e.id)),nb=prBBox({els,flows:[]}),sh=v?nb.h+56:nb.w+70;if(P)A.inP=new Set(m.els.filter(e=>e.t!=="pool"&&!fs.has(e.id)&&prPoolOf(m,e)===P).map(e=>e.id));
      m.els.forEach(e=>{if(fs.has(e.id)||e.t==="pool")return;if(v?e.y>=a.y+a.h-2:e.x>=a.x+a.w-2){if(v)e.y+=Math.round(sh);else e.x+=Math.round(sh)}});
      if(v&&P)P.h=P.lanes.reduce((s,l)=>s+l.h,0);
      m.flows=m.flows.filter(f=>!out.includes(f));A.next=out.map(f=>m.els.find(e=>e.id===f.to)).filter(Boolean)}}
  /* «Конец» в тексте при уже нарисованном конце — один конец, а не два */
  const tgtEnd=A.end||(A.next&&A.next.length===1?A.next[0]:null);
  if(tgtEnd)els.filter(e=>e.t==="end").forEach(fe=>{m.flows.forEach(f=>{if(f.to===fe.id)f.to=tgtEnd.id});if(tgtEnd.t==="end"&&fe.name&&fe.name!=="Конец"&&(!tgtEnd.name||tgtEnd.name==="Конец"))tgtEnd.name=fe.name;
    m.els=m.els.filter(e=>e!==fe);const i=newIds.indexOf(fe.id);if(i>=0)newIds.splice(i,1);els.splice(els.indexOf(fe),1)});
  if(A.cut)m.flows=m.flows.filter(f=>f.id!==A.cut);
  if(a)firsts.forEach(f=>m.flows.push({id:prId("fl"),t:"seq",from:a.id,to:f.id,name:""}));
  if(A.end){const open=(spec.open||[]).map(id=>{const i=spec.steps.findIndex(s=>s.id===id);return i>=0?fr.els.filter(e=>e.t!=="pool")[i]:null}).filter(Boolean);
    const outs=open.length?open:nodes.filter(e=>!seq.some(f=>f.from===e.id)&&e.t!=="end");
    const E=A.end,nb=prBBox({els,flows:[]});if(v){E.x=Math.round(prCx(outs[0]||nb)-E.w/2);E.y=Math.round(nb.y+nb.h+60)}else{E.x=Math.round(nb.x+nb.w+70);E.y=Math.round(prCy(outs[outs.length-1]||f0)-E.h/2)}
    outs.forEach(o=>m.flows.push({id:prId("fl"),t:"seq",from:o.id,to:E.id,name:""}))}
  else if(A.next){const open=(spec.open||[]).map(id=>{const i=spec.steps.findIndex(s=>s.id===id);return i>=0?fr.els.filter(e=>e.t!=="pool")[i]:null}).filter(Boolean);
    const outs=open.length?open:nodes.filter(e=>!seq.some(f=>f.from===e.id)&&e.t!=="end");
    outs.forEach(o=>A.next.forEach(nx=>m.flows.push({id:prId("fl"),t:"seq",from:o.id,to:nx.id,name:""})))}
  if(P){const all=m.els.filter(e=>e.t!=="pool"&&(A.inP?A.inP.has(e.id):prPoolOf(m,e)===P)||els.includes(e));const mx=Math.max(...all.map(e=>e.x+e.w));if(mx+60>P.x+P.w)P.w=Math.round(mx+70-P.x)}
  return{m,newIds,replace:false}}

/* ---------- Claude (только в веб-версии, если доступен) ---------- */
const PR_MG={sample:null,ctl:null,busy:false};
(async()=>{try{if(window.claude&&window.claude.use){const s=await window.claude.use("sample");if(s){PR_MG.sample=s;const b=document.getElementById("prMagicAi");if(b)b.hidden=false}}}catch(e){}})();
function prMagicPrompt(text,nt,replace){
  const m=PR.m,A=replace?{}:prMagicAnchor(m),lanes=(m.els.find(e=>e.t==="pool")||{lanes:[]}).lanes.map(l=>l.name).filter(Boolean);
  const T={bpmn:'"start","task","xor","and","inter","end" (у задачи sub: "user" — в 1С, "service" — автоматически, "manual" — вручную, "send", "receive" или ""); исполнители — "lanes" и "lane" у каждого шага',
    epc:'"epc_ev" (событие), "epc_fn" (функция), "epc_xor", "epc_and", "epc_or" (операторы без названия); события и функции чередуются; исполнители — в "data" как {"t":"epc_org","name":…,"link":[id функции,"in"]}, системы 1С — {"t":"epc_sys","name":"1С:…","link":[id,"out"]}, документы — {"t":"epc_doc",…,"link":[id,"out"]}; "lanes" не нужны',
    idef0:'только "i0_fn"; у блока "icom": {"i":"входы","c":"управление","o":"выходы","m":"механизмы"} — по одному на строку через \\n; связи [из, в, "что передаётся"]; "lanes" не нужны',
    vad:'только "vad_fn" цепочкой слева направо; владельцы — в "data" как {"t":"epc_org","name":…,"link":[id,"in"]}',
    flow:'"fc_term" (начало и конец), "fc_proc" (действие), "fc_dec" (условие, ветки "Да"/"Нет"), "fc_io" (ввод-вывод), "fc_pre" (подпрограмма)'}[nt];
  const ctx=replace?"Нарисуй процесс целиком: с начальным и конечным событием.":`Схема уже есть — допиши продолжение после шага «${(A.a&&A.a.name)||"последний шаг"}». Начальное событие НЕ добавляй; конечное — только если в описании процесс заканчивается.${lanes.length?` Существующие исполнители: ${lanes.join(", ")} — используй эти названия, если речь о них.`:""} Шаги в схеме сейчас: ${m.els.filter(e=>prIsAct(e.t)).map(e=>e.name).filter(Boolean).slice(0,40).join("; ")||"—"}.`;
  return`Ты — бизнес-аналитик внедрения 1С. Преврати описание пользователя в схему процесса в нотации ${PR_NT[nt].n}.
${ctx}
Ответь только JSON-объектом такого вида:
{"lanes":["Менеджер","Склад"],"steps":[{"id":"a","t":"task","name":"Проверить заявку","lane":"Менеджер","sub":"user","dur":10,"obj":"Документ.ЗаказКлиента","doc":"короткое пояснение"}],"links":[["a","b"],["g","c","Да"]],"data":[]}
Типы элементов (поле "t"): ${T}.
Правила: id — короткие латинские строки; названия шагов — глагол совершенного вида в неопределённой форме + объект («Проверить заявку»); события — состояние («Заявка получена»); развилки — вопрос («Товар в наличии?»), подписи веток «Да» / «Нет»; "dur" — минуты работы, только если названы; "obj" — объект 1С вида «Документ.ИмяБезПробелов» / «Справочник.…», только если он явно следует из описания; "doc" — необязательное пояснение к шагу. Не выдумывай шагов, которых нет в описании, но расставь очевидные развилки и события. Всё по-русски.
Описание пользователя:
"""${String(text).slice(0,6000)}"""`}
function prMagicSanitize(o,nt){
  if(!o||typeof o!=="object"||!Array.isArray(o.steps))throw new Error("Claude вернул не схему");
  const ok=new Set(nt==="bpmn"?["start","task","sub","xor","and","or","evt","inter","end"]:PR_NT[nt].pal.filter(t=>t!=="|"&&t!=="note"&&!PR_SUPPORT.has(t))),okD=new Set(["data","store","epc_org","epc_doc","epc_sys"]);
  const str=(s,n)=>String(s==null?"":s).replace(/\s+/g," ").trim().slice(0,n||120);
  const steps=o.steps.slice(0,80).filter(s=>s&&ok.has(s.t)).map(s=>{const r={id:str(s.id,40),t:s.t,name:str(s.name)};
    if(s.lane)r.lane=str(s.lane,60);if(s.sub&&PR_TASKSUB[s.sub]!=null&&(s.t==="task"))r.sub=s.sub;if(s.sub&&PR_EVSUB[s.sub]!=null&&/^(start|inter|end)$/.test(s.t)&&PR_EVOK[s.t].includes(s.sub))r.sub=s.sub;
    if(+s.dur>0)r.dur=Math.min(100000,Math.round(+s.dur));if(+s.wait>0)r.wait=Math.min(500000,Math.round(+s.wait));if(s.obj)r.obj=str(s.obj,80);if(s.doc)r.doc=String(s.doc).slice(0,600);
    if(s.icom&&typeof s.icom==="object"&&s.t==="i0_fn"){r.icom={};["i","c","o","m"].forEach(k=>{if(s.icom[k])r.icom[k]=String(s.icom[k]).slice(0,300)})}return r}).filter(s=>s.id);
  const ids=new Set(steps.map(s=>s.id));const links=(Array.isArray(o.links)?o.links:[]).filter(l=>Array.isArray(l)&&ids.has(String(l[0]))&&ids.has(String(l[1]))).slice(0,160).map(l=>[String(l[0]),String(l[1]),str(l[2],60)]);
  const lanes=nt==="bpmn"&&Array.isArray(o.lanes)?[...new Set(o.lanes.map(x=>str(x,60)).filter(Boolean))].slice(0,12):[];
  if(nt==="bpmn"){steps.forEach(s=>{if(s.lane&&!lanes.includes(s.lane))lanes.push(s.lane)});if(lanes.length)steps.forEach(s=>{if(!s.lane)s.lane=lanes[0]})}
  const data=(Array.isArray(o.data)?o.data:[]).filter(d=>d&&okD.has(d.t)&&Array.isArray(d.link)&&ids.has(String(d.link[0]))).slice(0,60).map(d=>({t:d.t,name:str(d.name,80),link:[String(d.link[0]),d.link[1]==="in"?"in":"out"]}));
  if(!steps.length)throw new Error("в ответе нет шагов");
  const spec={nt,steps,links,data};if(lanes.length)spec.lanes=lanes;
  const outs=new Set(links.map(l=>l[0]));spec.open=steps.filter(s=>!outs.has(s.id)&&s.t!=="end"&&!(s.t==="epc_ev"&&links.some(l=>l[1]===s.id)&&nt==="epc"&&0)).map(s=>s.id);
  spec.stats={steps:steps.filter(s=>prIsAct(s.t)).length,gw:steps.filter(s=>prIsGw(s.t)).length,par:steps.filter(s=>prIsAnd(s.t)).length/2|0,ev:0,roles:lanes.length?lanes:[...new Set(data.filter(d=>d.t==="epc_org").map(d=>d.name))],obj:steps.filter(s=>s.obj).length,ai:true};
  return spec}
async function prMagicAi(){
  const ta=$("#prMagicT"),text=ta.value.trim(),btn=$("#prMagicAi");if(!PR.m||PR.ro)return;
  if(PR_MG.busy){PR_MG.ctl&&PR_MG.ctl.abort();return}
  if(!text){toast("Опишите процесс словами — Claude нарисует схему");ta.focus();return}
  if(!PR_MG.sample)return;const nt=prNt(PR.m),replace=prMagicEmptyish(PR.m);
  PR_MG.busy=true;PR_MG.ctl=new AbortController();btn.classList.add("busy");btn.innerHTML="■ Стоп";prMagicInfo("<span class='prm-dots'>Claude думает над схемой</span>");
  try{const o=await PR_MG.sample.json(prMagicPrompt(text,nt,replace),{signal:PR_MG.ctl.signal,onText:({text})=>{prMagicInfo(`<span class='prm-dots'>Claude рисует схему</span> · ${Math.round(text.length/40)} строк`)}});
    if($("#prMagicT").value.trim()!==text){prMagicPreview();return}
    const spec=prMagicSanitize(o,nt);prMagicShow(spec,"ai")}
  catch(e){const c=e&&e.code;if(c==="not_granted"||c==="sampling_disabled"||c==="not_declared"||c==="capability_disabled"||c==="capability_removed"){btn.hidden=true;PR_MG.sample=null;prMagicInfo("Claude недоступен на этой странице — схема строится по тексту на месте");prMagicPreview()}
    else if(c==="cancelled")prMagicPreview();else prMagicInfo(c==="rate_limited"?"Claude сейчас занят — попробуйте чуть позже. Пока схема построена по тексту на месте.":c==="invalid_json"?"Claude ответил не схемой — попробуйте переформулировать":"Не получилось у Claude: "+esc((e&&e.message)||String(e)))}
  finally{PR_MG.busy=false;btn.classList.remove("busy");btn.innerHTML=PR_MG_AIB}}
const PR_MG_AIB='<svg viewBox="0 0 16 16"><path d="M8 1.5l1.4 3.6L13 6.5 9.4 7.9 8 11.5 6.6 7.9 3 6.5l3.6-1.4z" fill="currentColor"/><path d="M12.5 10.5l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6z" fill="currentColor"/></svg>Claude';

/* ---------- предпросмотр и применение ---------- */
function prMagicInfo(h){const i=$("#prMagicI");if(i){i.innerHTML=h;i.hidden=!h}}
function prMagicShow(spec,src){
  if(!PR.m)return;const r=prMagicMerge(PR.m,spec);PR.preview={m:r.m,base:PR.m,newIds:new Set(r.newIds),spec,src,replace:r.replace};
  const st=spec.stats||{},w=(n,a,b,c)=>n%10===1&&n%100!==11?a:n%10>=2&&n%10<=4&&(n%100<10||n%100>=20)?b:c;
  const parts=[`${st.steps} ${w(st.steps,"шаг","шага","шагов")}`];if(st.gw)parts.push(`${st.gw} ${w(st.gw,"развилка","развилки","развилок")}`);if(st.par)parts.push("параллельно");if(st.roles&&st.roles.length)parts.push("исполнители: "+st.roles.slice(0,5).map(esc).join(", "));if(st.obj)parts.push(`связей с 1С: ${st.obj}`);
  const A=r.replace?null:prMagicAnchor(PR.m).a;
  prMagicInfo(`${src==="ai"?'<b class="prm-ai">Claude</b> ':""}${parts.join(" · ")} — ${r.replace?"новая схема":A?`продолжит «${esc(prCut(A.name||PR_T[A.t],28))}»`:"рядом со схемой"}. <kbd>Enter</kbd> — добавить`);
  prDraw();prMagicFocusView()}
const prCut=(s,n)=>s.length>n?s.slice(0,n-1)+"…":s;
function prMagicFocusView(){const P=PR.preview;if(!P)return;const els=P.m.els.filter(e=>P.newIds.has(e.id));if(!els.length)return;
  const st=$("#prStage").getBoundingClientRect(),V=PR.V,b=prBBox({els,flows:[]}),x1=V.x+b.x*V.k,x2=V.x+(b.x+b.w)*V.k,y1=V.y+b.y*V.k,y2=V.y+(b.y+b.h)*V.k;
  if(x1<80||y1<20||x2>st.width-40||y2>st.height-110){const all=prBBox(P.m),k=Math.min(V.k,Math.max(.3,Math.min((st.width-160)/Math.max(all.w,1),(st.height-200)/Math.max(all.h,1))));
    V.k=k;V.x=Math.round((st.width-all.w*k)/2-all.x*k);V.y=Math.round(Math.max(60,(st.height-110-all.h*k)/2)-all.y*k);prDraw()}}
function prMagicPreview(){
  const ta=$("#prMagicT");if(!ta||!PR.m)return;const text=ta.value.trim();
  if(!text){if(PR.preview){PR.preview=null;prDraw()}prMagicInfo("");return}
  let spec;try{spec=prMagicSpec(text,prNt(PR.m),{replace:prMagicEmptyish(PR.m)})}catch(e){console.warn(e);prMagicInfo("Не понял описание — попробуйте проще: «Кто делает что»");return}
  if(!spec.steps.length){if(PR.preview){PR.preview=null;prDraw()}prMagicInfo("Пока нечего рисовать — опишите, кто что делает");return}
  prMagicShow(spec,"text")}
function prMagicCommit(){
  const P=PR.preview;if(!P||PR.ro)return false;if(P.base!==PR.m){PR.preview=null;prMagicPreview();return false}
  PR.m=P.m;PR.preview=null;const ids=[...P.newIds];PR.sel=ids.filter(id=>{const e=prEl(id);return e&&prIsNode(e.t)&&!PR_SUPPORT.has(e.t)}).slice(-1);PR.selFlow=null;
  $("#prMagicT").value="";prMagicSize();prMagicInfo("");prCommit();if(P.replace)prFit();
  toast(P.replace?"Схема нарисована по описанию — проверьте и поправьте":"Добавлено в схему — можно продолжать писать");
  PR.flash={ids:new Set(ids),t:Date.now()};setTimeout(()=>{PR.flash=null;prDraw()},1400);prDraw();return true}
function prMagicSize(){const ta=$("#prMagicT");if(!ta)return;ta.style.height="auto";ta.style.height=Math.min(140,ta.scrollHeight)+"px"}
/* рисование: во время предпросмотра на холсте — схема с будущими шагами */
function prDraw(){
  const mg=$("#prMagic");if(mg)mg.hidden=!PR.m||PR.ro||!!PR.play||$("#prc").hidden;
  const P=PR.preview;if(P&&P.base!==PR.m){PR.preview=null}
  if(!PR.preview){prDraw0();prMagicOver(PR.flash&&PR.flash.ids,"flash");return}
  const real=PR.m,sel=PR.sel,sf=PR.selFlow;PR.m=PR.preview.m;PR.sel=[];PR.selFlow=null;
  try{prDraw0()}finally{PR.m=real;PR.sel=sel;PR.selFlow=sf}
  $("#prPad").hidden=true;prMagicOver(PR.preview.newIds,"ghost")}
function prMagicOver(ids,cls){if(!ids||!PR.m)return;const M=PR.preview?PR.preview.m:PR.m,k=PR.V.k;let o="";
  M.els.forEach(e=>{if(!ids.has(e.id)||e.t==="pool")return;o+=`<rect class="prm-${cls}" x="${e.x-5}" y="${e.y-5}" width="${e.w+10}" height="${e.h+10}" rx="${10}" fill="none" stroke-width="${2.2/k}"/>`});
  $("#prOver").insertAdjacentHTML("beforeend",o)}
/* ---------- шаблон «Кто — что делает — если — конец» ---------- */
const PR_TPLROW={step:"Шаг",if:"Если…",else:"Иначе",wait:"Ждём",end:"Конец"};
const PR_TB={rows:[],on:false,manual:""};
function prTbRoles(){const s=new Set();(PR.m?PR.m.els:[]).forEach(e=>{if(e.t==="pool")e.lanes.forEach(l=>{if(l.name)s.add(l.name)})});PR_TB.rows.forEach(r=>{if(r.who)s.add(r.who)});return[...s]}
function prTbText(){const R=PR_TB.rows,out=[];let open=null;   /* open — предложение ветки, к которому дописываются «↳» шаги */
  const act=r=>{const w=(r.who||"").trim(),a=(r.what||"").trim();if(!a)return"";return(w?w+": ":"")+a+(+r.min>0?` (${+r.min} мин)`:"")};
  R.forEach(r=>{
    if(r.t==="step"){const a=act(r);if(!a)return;if(r.sub&&open){open.push(a);return}open=null;out.push([a])}
    else if(r.t==="if"){const c=(r.cond||"").trim();if(!c)return;const a=act(r);const s=["Если "+c+" — "+(a||"…")];out.push(s);open=s;if(!a)s[0]=s[0].replace(/ — …$/,"")}
    else if(r.t==="else"){const a=act(r);const s=["Иначе "+(a||"")];out.push(s);open=s}
    else if(r.t==="wait"){const x=[(r.what||"").trim(),(r.when||"").trim()].filter(Boolean).join(" ");if(!x)return;const t="ждём "+x;if(r.sub&&open){open.push(t);return}open=null;out.push(["Ждём "+x])}
    else if(r.t==="end"){const t=(r.what||"").trim();if(r.sub&&open){open.push(t?"конец: "+t:"конец");return}open=null;out.push([t?"Конец: "+t:"Конец"])}});
  return out.map(s=>s[0]+(s.length>1?", затем "+s.slice(1).join(", затем "):"")).map(x=>x.replace(/\s+$/,"")+".").join(" ")}
function prTbRender(){const P=$("#prTb");if(!P)return;const roles=prTbRoles(),R=PR_TB.rows;
  const inp=(i,k,ph,cls,list)=>`<input data-tb="${i}" data-k="${k}" class="${cls||""}" value="${esc(R[i][k]||"")}" placeholder="${ph}"${list?' list="prTbRoles"':""}>`;
  const canSub=i=>{for(let j=i-1;j>=0;j--){const t=R[j].t;if(t==="if"||t==="else")return true;if(!R[j].sub)return false}return false};
  P.innerHTML=`<div class="tb-h"><b>Шаблон процесса</b><span>Кто → что делает → если … → конец. Текст в поле собирается сам.</span><button type="button" class="prm-b" data-tbx title="Закрыть шаблон">✕</button></div>
    <datalist id="prTbRoles">${roles.map(r=>`<option value="${esc(r)}">`).join("")}</datalist>
    <div class="tb-rows">${R.map((r,i)=>`<div class="tb-r t-${r.t}${r.sub?" sub":""}">
      <select data-tb="${i}" data-k="t">${Object.entries(PR_TPLROW).map(([k,v])=>`<option value="${k}"${r.t===k?" selected":""}>${v}</option>`).join("")}</select>
      ${r.t==="if"?inp(i,"cond","условие: товара нет","c-cond"):""}
      ${r.t==="step"||r.t==="if"||r.t==="else"?inp(i,"who","кто: Склад","c-who",1)+inp(i,"what",r.t==="if"?"что делает: заказывает у поставщика":"что делает: собирает заказ","c-what")+(r.t==="step"?inp(i,"min","мин","c-min"):""):""}
      ${r.t==="wait"?inp(i,"what","чего: оплату","c-what")+inp(i,"when","срок: 2 дня","c-min2"):""}
      ${r.t==="end"?inp(i,"what","результат: заказ выполнен (можно пусто)","c-what"):""}
      ${(r.t==="step"||r.t==="wait"||r.t==="end")&&canSub(i)?`<button type="button" class="tb-sub${r.sub?" on":""}" data-tbsub="${i}" title="Шаг в ветке «если / иначе» выше — а не после развилки">↳ в ветке</button>`:""}
      <button type="button" class="tb-del" data-tbdel="${i}" title="Убрать строку">×</button></div>`).join("")}</div>
    <div class="tb-add">${Object.entries(PR_TPLROW).map(([k,v])=>`<button type="button" data-tbadd="${k}">+ ${v}</button>`).join("")}</div>`}
function prTbSync(){const ta=$("#prMagicT");ta.value=prTbText();prMagicSize();clearTimeout(PR_TB.tm);PR_TB.tm=setTimeout(prMagicPreview,220)}
function prTbOpen(){const P=$("#prTb");if(PR_TB.on){P.hidden=true;PR_TB.on=false;return}
  if(!PR_TB.rows.length){const r0=prTbRoles()[0]||"";PR_TB.rows=[{t:"step",who:r0,what:""},{t:"if",cond:"",who:"",what:""},{t:"end",what:""}]}
  PR_TB.on=true;P.hidden=false;$("#prMagicH").hidden=true;prTbRender();const f=P.querySelector('[data-k="what"],[data-k="who"]');f&&f.focus()}

/* ---------- голосовой ввод ---------- */
const PR_VOICE={rec:null,on:false,base:"",fin:""};
function prVoiceNorm(t){t=" "+String(t||"").trim()+" ";
  t=t.replace(/\s(точка с запятой)\s/gi,"; ").replace(/\s(точка)\s/gi,". ").replace(/\s(запятая)\s/gi,", ").replace(/\s(тире|дефис)\s/gi," — ").replace(/\s(двоеточие)\s/gi,": ").replace(/\s(вопросительный знак|знак вопроса)\s/gi,"? ").replace(/\s(новая строка|новый абзац|с новой строки)\s/gi,". ");
  t=t.replace(/\s+([.,:;?])/g,"$1").replace(/\s+/g," ").trim();if(!t)return"";t=prCap(t);if(!/[.?!:;]$/.test(t))t+=".";return t}
function prVoiceBtn(){const b=$("#prMagicMic");if(!b)return;b.classList.toggle("rec",PR_VOICE.on);b.title=PR_VOICE.on?"Остановить запись":"Сказать голосом"}
function prVoiceStop(){PR_VOICE.on=false;try{PR_VOICE.rec&&PR_VOICE.rec.stop()}catch(e){}prVoiceBtn();prMagicPreview()}
async function prVoice(){
  const ta=$("#prMagicT");if(PR_VOICE.on){prVoiceStop();return}
  /* программа для Windows: голосовой ввод самой Windows (Win+H) — работает без браузерных сервисов */
  if(window.KSU_DESKTOP&&KSU_DESKTOP.dictate){ta.focus();let ok=false;try{ok=await KSU_DESKTOP.dictate()}catch(e){}
    prMagicInfo(ok?"Говорите — Windows напечатает текст в поле. Пауза — новая фраза; скажите «точка», чтобы закончить предложение. Остановить — ещё раз Win+H или щелчок вне панели.":"Голосовой ввод Windows не запустился. Включите его: Параметры → Время и язык → Речь, затем нажмите Win+H в поле.");return}
  const SR=window.SpeechRecognition||window.webkitSpeechRecognition;
  const fail=why=>{PR_VOICE.on=false;prVoiceBtn();prMagicInfo(why+(/Win/i.test(navigator.userAgent)?" На Windows можно диктовать в любое поле: щёлкните в поле и нажмите <kbd>Win</kbd>+<kbd>H</kbd>.":""))};
  if(!SR){fail("Этот браузер не умеет распознавать речь (подходят Chrome, Edge, Яндекс Браузер).");return}
  const rec=new SR();rec.lang="ru-RU";rec.continuous=true;rec.interimResults=true;PR_VOICE.rec=rec;
  PR_VOICE.base=ta.value.trim();if(PR_VOICE.base&&!/[.?!]$/.test(PR_VOICE.base))PR_VOICE.base+=".";PR_VOICE.fin="";PR_VOICE.on=true;prVoiceBtn();
  prMagicInfo("<span class='prm-dots'>Слушаю</span> Говорите по фразам: «Менеджер принимает заявку… Если товара нет — склад заказывает у поставщика… Конец». Пауза — новая фраза.");
  rec.onresult=e=>{let interim="";for(let i=e.resultIndex;i<e.results.length;i++){const r=e.results[i];if(r.isFinal)PR_VOICE.fin+=(PR_VOICE.fin?" ":"")+prVoiceNorm(r[0].transcript);else interim+=r[0].transcript}
    ta.value=[PR_VOICE.base,PR_VOICE.fin,interim.trim()].filter(Boolean).join(" ");prMagicSize();clearTimeout(PR_VOICE.tm);PR_VOICE.tm=setTimeout(prMagicPreview,350)};
  rec.onerror=e=>{const c=e.error;if(c==="no-speech"||c==="aborted")return;
    fail(c==="not-allowed"||c==="service-not-allowed"?"Нет доступа к микрофону: браузер или страница его не разрешили (на сервере по http без https браузер микрофон не даёт).":c==="audio-capture"?"Микрофон не найден.":c==="network"?"Распознавание речи недоступно: нужен интернет или браузер его не поддерживает.":"Не удалось распознать речь ("+c+").")};
  rec.onend=()=>{if(PR_VOICE.on){try{rec.start()}catch(e){prVoiceStop()}}};
  try{rec.start()}catch(e){fail("Не удалось включить микрофон.")}}

/* поле на холсте */
(function prMagicWire(){
  const stg=$("#prStage");if(!stg)return;
  const ex=[["Менеджер принимает заявку от клиента в 1С (10 мин). Если товара нет — менеджер заказывает его у поставщика. Склад собирает заказ, одновременно бухгалтерия выставляет счёт. Ждём оплату 2 дня. Склад отгружает товар. Конец: заказ выполнен.","Продажа целиком"],
    ["Руководитель согласует заявку. Согласовано? Да — закупщик оформляет заказ поставщику документом «Заказ поставщику». Нет — инициатор исправляет заявку.","Вопрос и ветки «Да / Нет»"],
    ["Бухгалтер: сверить акт с поставщиком; затем отправить акт на подпись","Исполнитель через двоеточие, «затем»"]];
  const chips=[["Кто: что делает. ","Шаг"],["Если … — кто: что делает. ","Если"],["Иначе кто: что делает. ","Иначе"],["Ждём … ","Ждём"],["Конец: … ","Конец"]];
  const d=document.createElement("div");d.className="prm";d.id="prMagic";d.hidden=true;
  d.innerHTML=`<div class="prm-help" id="prMagicH" hidden><b>Пишите, как рассказали бы коллеге</b>
    <ul><li><i>Менеджер</i> принимает заявку → шаг в дорожке «Менеджер»</li><li><i>Склад:</i> собрать заказ — исполнитель через двоеточие</li><li><i>если</i> товара нет — …, <i>иначе</i> … → развилка</li><li><i>Проверено?</i> Да — … Нет — … → вопрос с ветками</li><li><i>одновременно</i> бухгалтерия … → параллельно</li><li><i>ждём</i> оплату 2 дня, <i>через</i> 3 дня … → событие</li><li>(15 мин), в 1С, документ «Заказ клиента» → время и связь с 1С</li><li><i>конец:</i> заказ выполнен</li></ul>
    <div class="prm-ex">${ex.map((x,i)=>`<button type="button" data-prmex="${i}">${esc(x[1])}</button>`).join("")}</div>
    <p>Не хочется писать — нажмите <b>«Шаблон»</b> и заполните «кто — что делает», или <b>микрофон</b> и скажите. Выделите шаг — текст продолжит схему от него. <a href="#" data-prhelp="pr-magic">Подробно в инструкции →</a></p></div>
    <div class="prm-tb" id="prTb" hidden></div>
    <div class="prm-row"><span class="prm-ico" aria-hidden="true"><svg viewBox="0 0 20 20"><path d="M3 17L13.5 6.5M12 3.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7zM16.5 8l.5 1.2 1.2.5-1.2.5-.5 1.2-.5-1.2-1.2-.5 1.2-.5zM6 2.5l.4 1 1 .4-1 .4-.4 1-.4-1-1-.4 1-.4z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg></span>
    <textarea id="prMagicT" rows="1" spellcheck="true" placeholder="Кто — что делает. Если … — кто что делает. Конец: результат"></textarea>
    <button type="button" class="prm-b" id="prMagicTpl" title="Шаблон: кто — что делает — если — конец"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M2.5 4h2M6.5 4h7M2.5 8h2M6.5 8h7M2.5 12h2M6.5 12h4"/></svg><span class="prm-bt">Шаблон</span></button>
    <button type="button" class="prm-b prm-mic" id="prMagicMic" title="Сказать голосом"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="5.5" y="1.5" width="5" height="8" rx="2.5"/><path d="M3 7.5a5 5 0 0010 0M8 12.5v2"/></svg></button>
    <button type="button" class="prm-b" id="prMagicHB" title="Как писать">?</button><button type="button" class="prm-b prm-aib" id="prMagicAi" hidden title="Нарисовать с помощью Claude — поймёт любой текст">${PR_MG_AIB}</button><button type="button" class="prm-go" id="prMagicGo" title="Добавить в схему — Enter">Добавить</button></div>
    <div class="prm-chips" id="prMagicC">${chips.map((c,i)=>`<button type="button" data-prchip="${i}" title="Вставить «${esc(c[0].trim())}»">${esc(c[1])}</button>`).join("")}<span>— или скажите голосом 🎙</span></div>
    <div class="prm-info" id="prMagicI" hidden></div>`;
  stg.appendChild(d);if(PR_MG.sample)$("#prMagicAi").hidden=false;
  const ta=$("#prMagicT");let tm;
  ta.addEventListener("input",()=>{prMagicSize();clearTimeout(tm);if(PR_MG.busy&&PR_MG.ctl)PR_MG.ctl.abort();tm=setTimeout(prMagicPreview,260)});
  ta.addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();clearTimeout(tm);if(PR_VOICE.on)prVoiceStop();if(!PR.preview||PR.preview.src==="text")prMagicPreview();if(prMagicCommit()){PR_TB.rows=[];$("#prTb").hidden=true;PR_TB.on=false}else if(!ta.value.trim())toast("Опишите процесс словами — схема нарисуется сама")}
    else if(e.key==="Escape"){e.preventDefault();if(PR_VOICE.on)prVoiceStop();if(PR_MG.busy&&PR_MG.ctl)PR_MG.ctl.abort();ta.value="";prMagicSize();PR.preview=null;prMagicInfo("");$("#prMagicH").hidden=true;$("#prTb").hidden=true;PR_TB.on=false;prDraw();$("#prSvg").focus({preventScroll:true})}});
  ta.addEventListener("focus",()=>{d.classList.add("on")});
  d.addEventListener("focusout",()=>{setTimeout(()=>{if(!d.contains(document.activeElement))d.classList.remove("on")},150)});
  d.addEventListener("focusin",()=>d.classList.add("on"));
  d.addEventListener("mousedown",e=>{if(e.target.closest("button"))e.preventDefault()});
  /* шаблон: правка строк */
  d.addEventListener("input",e=>{const t=e.target;if(t.dataset.tb==null||t.dataset.k==="t")return;PR_TB.rows[+t.dataset.tb][t.dataset.k]=t.value;prTbSync()});
  d.addEventListener("change",e=>{const t=e.target;if(t.dataset.k!=="t")return;const r=PR_TB.rows[+t.dataset.tb];r.t=t.value;prTbRender();prTbSync()});
  d.addEventListener("keydown",e=>{const t=e.target;if(t.dataset.tb==null||e.key!=="Enter")return;e.preventDefault();const i=+t.dataset.tb;
    if(i===PR_TB.rows.length-1||PR_TB.rows[i+1].t==="end"){PR_TB.rows.splice(i+1,0,{t:"step",who:PR_TB.rows[i].who||"",what:"",sub:false});prTbRender();prTbSync();const n=$(`#prTb [data-tb="${i+1}"][data-k="what"]`);n&&n.focus()}
    else{const n=$(`#prTb [data-tb="${i+1}"]:not(select)`);n&&n.focus()}});
  d.addEventListener("click",e=>{const b=e.target.closest("button");if(!b)return;
    if(b.id==="prMagicGo"){clearTimeout(tm);if(PR_VOICE.on)prVoiceStop();if(!PR.preview)prMagicPreview();if(prMagicCommit()){PR_TB.rows=[];$("#prTb").hidden=true;PR_TB.on=false}else ta.focus()}
    if(b.id==="prMagicAi")prMagicAi();
    if(b.id==="prMagicMic")prVoice();
    if(b.id==="prMagicTpl")prTbOpen();
    if(b.dataset.tbx!=null){$("#prTb").hidden=true;PR_TB.on=false}
    if(b.id==="prMagicHB"){$("#prMagicH").hidden=!$("#prMagicH").hidden;if(!$("#prMagicH").hidden){$("#prTb").hidden=true;PR_TB.on=false}}
    if(b.dataset.tbadd){const last=[...PR_TB.rows].reverse().find(r=>r.who);const r={t:b.dataset.tbadd,who:b.dataset.tbadd==="if"?"":(last&&last.who)||"",what:"",cond:"",when:""};
      const ei=PR_TB.rows.findIndex(x=>x.t==="end");if(b.dataset.tbadd!=="end"&&ei>=0&&ei===PR_TB.rows.length-1)PR_TB.rows.splice(ei,0,r);else PR_TB.rows.push(r);prTbRender();prTbSync();
      const idx=PR_TB.rows.indexOf(r),n=$(`#prTb [data-tb="${idx}"]:not(select)`);n&&n.focus()}
    if(b.dataset.tbdel!=null){PR_TB.rows.splice(+b.dataset.tbdel,1);prTbRender();prTbSync()}
    if(b.dataset.tbsub!=null){const r=PR_TB.rows[+b.dataset.tbsub];r.sub=!r.sub;prTbRender();prTbSync()}
    if(b.dataset.prchip!=null){const s=chips[+b.dataset.prchip][0];const p=ta.selectionStart??ta.value.length,v=ta.value,pre=v.slice(0,p),gap=pre&&!/\s$/.test(pre)?" ":"";ta.value=pre+gap+s+v.slice(ta.selectionEnd??p);
      const st=(pre+gap).length,dots=s.indexOf("…");ta.focus();if(dots>=0)ta.setSelectionRange(st+dots,st+dots+1);else{const c=s.indexOf("Кто");ta.setSelectionRange(st+(c>=0?c:s.length),st+(c>=0?3:s.length))}prMagicSize()}
    if(b.dataset.prmex!=null){ta.value=ex[+b.dataset.prmex][0];$("#prMagicH").hidden=true;prMagicSize();ta.focus();prMagicPreview()}});
  document.addEventListener("keydown",e=>{if(e.key!=="/"||$("#prc").hidden||!PR.m||PR.ro||$(".modal"))return;const t=e.target;if(t.matches&&t.matches("input,textarea,select,[contenteditable]")&&t!==$("#prSvg"))return;e.preventDefault();ta.focus()});
})();

const PR_HELP_HTML="<h1 id=\"pr-top\">Процессы 1С-КСУ — руководство по проектированию бизнес-процессов<\/h1>\n<p class=\"hv\">Редакция от 29.10.2026 · для версии программы 1.5.1 и веб-версии 1С-КСУ Сервисы<\/p>\n\n<h2 id=\"pr-what\">Что это и для чего<\/h2>\n<p>«Процессы» — сервис 1С-КСУ для проектирования бизнес-процессов заказчика: обследование «как есть», проект «как будет», согласование с заказчиком и переход к техническому заданию на доработку 1С. Схемы рисуются прямо в браузере или в программе для ПК, хранятся вместе с проектами, формами, задачами и документами команды.<\/p>\n<p>Чем сервис отличается от обычного редактора схем:<\/p>\n<ul>\n<li><b>Быстрый ввод.<\/b> Tab добавляет следующий шаг и сразу ставит курсор для названия, а в волшебное поле можно просто написать процесс словами — схема нарисуется сама.<\/li>\n<li><b>Пять нотаций.<\/b> BPMN 2.0, eEPC (ARIS), IDEF0, цепочка ценности (VAD) и блок-схема — у каждой своя палитра, проверка и раскладка.<\/li>\n<li><b>Проверка на лету.<\/b> Ошибки и замечания по правилам нотации видны сразу на схеме.<\/li>\n<li><b>Цифры.<\/b> Время цикла, трудозатраты, стоимость и доля автоматизации считаются по схеме.<\/li>\n<li><b>Связь с 1С.<\/b> Шаги привязываются к объектам 1С и к формам из Конструктора форм, а из схемы собирается каркас ТЗ.<\/li>\n<li><b>Работа с заказчиком.<\/b> Пошаговое проигрывание процесса на встрече, сравнение «как есть / как будет», регламент на согласование в «Документации».<\/li>\n<\/ul>\n<table><thead><tr><th>Где работает<\/th><th>Где хранятся схемы<\/th><\/tr><\/thead><tbody>\n<tr><td>Веб-версия (claude.ai)<\/td><td>В общем хранилище команды; видят все участники, у которых есть доступ<\/td><\/tr>\n<tr><td>Сервер 1С-КСУ во внутренней сети<\/td><td>На сервере команды (папка данных сервера)<\/td><\/tr>\n<tr><td>Программа для ПК, режим «На этом компьютере»<\/td><td>В папке %APPDATA%\\1С-КСУ\\data на этом компьютере<\/td><\/tr>\n<\/tbody><\/table>\n\n<h2 id=\"pr-quick\">Быстрый старт за пять минут<\/h2>\n<ol>\n<li>На странице сервисов откройте плитку <b>«Процессы»<\/b> и нажмите <b>«+ Процесс»<\/b>.<\/li>\n<li>Введите название (например, «Продажа со склада»), при желании — раздел (проект или клиент).<\/li>\n<li>Выберите нотацию — для начала <b>BPMN 2.0<\/b> — и карточку <b>«Пустой процесс»<\/b> или готовый шаблон.<\/li>\n<li>Опишите процесс словами в поле внизу холста: «Менеджер принимает заявку в 1С. Если товара нет — менеджер заказывает у поставщика. Склад отгружает товар. Конец: заказ выполнен». Схема с дорожками исполнителей появится, пока вы печатаете. Нажмите <b>Enter<\/b>.<\/li>\n<li>Поправьте детали: двойной щелчок по шагу — переименовать, перетащить — переместить, выделить шаг и нажать <b>Tab<\/b> — добавить следующий.<\/li>\n<li>Посмотрите на кнопку проверки в шапке: «Схема в порядке» или число ошибок и замечаний. Щёлкните — справа откроется список, щелчок по пункту покажет место на схеме.<\/li>\n<li>Покажите процесс заказчику кнопкой <b>«▶ Проиграть»<\/b>, а когда он согласован — сделайте регламент: <b>«Анализ» → «Регламент в «Документацию»»<\/b>.<\/li>\n<\/ol>\n<p>Всё сохраняется автоматически — отметка «сохранено» видна рядом с названием процесса.<\/p>\n\n<h2 id=\"pr-screen\">Экран редактора<\/h2>\n<table><thead><tr><th>Область<\/th><th>Что там<\/th><\/tr><\/thead><tbody>\n<tr><td>Слева — список процессов<\/td><td>Поиск, группировка по разделам, копия процесса (⧉), удаление (×). Щелчок открывает процесс.<\/td><\/tr>\n<tr><td>Шапка<\/td><td>Название процесса, кнопка проверки, «▶ Проиграть», меню «Анализ», нумерация шагов «№», «Выровнять», меню «Файл», кнопка с книжкой — эта инструкция (её же можно открыть через Ctrl+K → «Инструкция по процессам»).<\/td><\/tr>\n<tr><td>Палитра на холсте (слева)<\/td><td>Элементы текущей нотации. Щелчок по элементу и затем по холсту — поставить; можно перетащить элемент на холст.<\/td><\/tr>\n<tr><td>Контекстная панель у выделенного шага<\/td><td>Следующий шаг, развилка, событие, конец, комментарий, связь, смена типа, удаление. Набор кнопок зависит от нотации.<\/td><\/tr>\n<tr><td>Волшебное поле (внизу)<\/td><td>Ввод процесса текстом — см. раздел «Волшебное поле».<\/td><\/tr>\n<tr><td>Масштаб (справа внизу)<\/td><td>−, +, «вписать схему в экран».<\/td><\/tr>\n<tr><td>Справа — панель<\/td><td>Вкладки «Свойства» (выделенного элемента или процесса), «Показатели», «Проверка».<\/td><\/tr>\n<\/tbody><\/table>\n\n<h2 id=\"pr-create\">Создание процесса: нотации и шаблоны<\/h2>\n<p>При создании сначала выбирается нотация, затем пустая схема или шаблон. Нотация сохраняется в процессе — палитра, проверка и раскладка подстраиваются под неё.<\/p>\n<table><thead><tr><th>Нотация<\/th><th>Когда выбирать<\/th><th>Шаблоны<\/th><\/tr><\/thead><tbody>\n<tr><td>BPMN 2.0<\/td><td>Основная для обследования и проектирования: кто что делает, развилки, ожидания, взаимодействие участников. Понятна и заказчику, и разработчику.<\/td><td>Продажа: заказ → отгрузка → оплата; Закупка у поставщика; Согласование договора и другие<\/td><\/tr>\n<tr><td>eEPC (ARIS)<\/td><td>Если заказчик привык к ARIS: цепочка «событие → функция → событие» с оргединицами, документами и системами у функций.<\/td><td>Обработка заказа (eEPC)<\/td><\/tr>\n<tr><td>IDEF0<\/td><td>Функциональная модель: что на входе и выходе, чем управляется, кто и чем выполняет. Хорошо для верхнего уровня проекта внедрения.<\/td><td>Внедрение 1С (IDEF0)<\/td><\/tr>\n<tr><td>Цепочка ценности (VAD)<\/td><td>Самый верхний уровень — процессы компании одной цепочкой; каждое звено детализируется отдельным процессом.<\/td><td>Цепочка ценности торговой компании<\/td><\/tr>\n<tr><td>Блок-схема<\/td><td>Алгоритм (ГОСТ 19.701): проверки и действия — например, алгоритм проведения документа для разработчика.<\/td><td>Алгоритм проведения документа<\/td><\/tr>\n<\/tbody><\/table>\n<p>Импорт готовой схемы: <b>«Файл» → «Загрузить .bpmn»<\/b> — подходят файлы BPMN 2.0 XML из Camunda, Bizagi, Visio (BPMN), ELMA и других редакторов.<\/p>\n\n<h2 id=\"pr-edit\">Рисование схемы<\/h2>\n<h3>Добавление шагов<\/h3>\n<ul>\n<li><b>Tab<\/b> — следующий шаг за выделенным, сразу с полем для названия. Печатайте название и снова Tab — так процесс набирается почти без мыши.<\/li>\n<li><b>Shift+Tab<\/b> — развилка (шлюз) за выделенным шагом.<\/li>\n<li>В eEPC Tab сам чередует событие и функцию, в блок-схеме ставит действие, в IDEF0 и VAD — следующий блок.<\/li>\n<li>Кнопки контекстной панели — следующий шаг, развилка «или — или», параллельно «и — и», промежуточное событие, конец.<\/li>\n<li>Двойной щелчок по пустому месту — новый шаг в этой точке.<\/li>\n<li>Палитра — любой элемент нотации: щелчок по элементу, затем по месту на холсте.<\/li>\n<\/ul>\n<h3>Связи<\/h3>\n<ul>\n<li>Кнопка «Связать» в контекстной панели — потяните от неё к другому элементу.<\/li>\n<li>Тип связи выбирается автоматически: обычный поток внутри пула, поток сообщений между пулами, ассоциация к документу, хранилищу или комментарию.<\/li>\n<li>Выделите связь, чтобы подписать её (Enter), сменить тип или задать вероятность ветки.<\/li>\n<\/ul>\n<h3>Исполнители: пулы и дорожки (BPMN)<\/h3>\n<ul>\n<li>Элемент «Пул» в палитре; первый пул сразу охватывает уже нарисованные шаги.<\/li>\n<li>Дорожка — исполнитель (роль, отдел). Добавить дорожку — кнопка в контекстной панели пула или «+ Дорожка» в свойствах пула. Название дорожки — двойной щелчок по её заголовку.<\/li>\n<li>У дорожки в свойствах пула указывается ставка, ₽ в час — для расчёта стоимости процесса.<\/li>\n<li>Шаг принадлежит той дорожке, в которой он стоит: перетащите шаг — сменится исполнитель.<\/li>\n<\/ul>\n<h3>Правка и порядок<\/h3>\n<ul>\n<li>Enter или F2 — переименовать выделенный элемент; Esc — отменить ввод.<\/li>\n<li>Рамка мышью по пустому месту — выделить несколько элементов; Shift или Ctrl + щелчок — добавить к выделению.<\/li>\n<li>Ctrl+C / Ctrl+V — копировать и вставить, Ctrl+D — копия рядом, Delete — удалить.<\/li>\n<li>Ctrl+Z / Ctrl+Y — отменить и вернуть.<\/li>\n<li>«Сменить тип» — например, задача становится пользовательской (в 1С) или сервисной (автоматически), событие — таймером или сообщением.<\/li>\n<li>«Выровнять» — автоматически разложить схему по правилам нотации: BPMN слева направо по дорожкам, eEPC и блок-схема сверху вниз, IDEF0 лесенкой, VAD в строку.<\/li>\n<li>«№» — включить нумерацию шагов; номера попадают в регламент, ТЗ и выгрузку картинкой.<\/li>\n<\/ul>\n\n<h2 id=\"pr-notations\">Нотации подробно<\/h2>\n<h3>BPMN 2.0<\/h3>\n<table><thead><tr><th>Элемент<\/th><th>Значение<\/th><\/tr><\/thead><tbody>\n<tr><td>Начальное событие (тонкий круг)<\/td><td>С чего начинается процесс: заявка клиента, наступление даты, сигнал.<\/td><\/tr>\n<tr><td>Промежуточное событие (двойной круг)<\/td><td>Ожидание внутри процесса: оплата получена, прошло 2 дня.<\/td><\/tr>\n<tr><td>Конечное событие (жирный круг)<\/td><td>Чем заканчивается процесс; может быть несколько.<\/td><\/tr>\n<tr><td>Задача<\/td><td>Действие исполнителя. Вид: пользовательская (в 1С), сервисная (автоматически), ручная, отправка/получение сообщения, скрипт, бизнес-правило.<\/td><\/tr>\n<tr><td>Подпроцесс<\/td><td>Свёрнутый процесс нижнего уровня; можно связать с отдельной схемой (детализация).<\/td><\/tr>\n<tr><td>Шлюз «или — или» (×)<\/td><td>Развилка по условию. Название — вопрос («Товар в наличии?»), подписи веток — ответы.<\/td><\/tr>\n<tr><td>Шлюз «и — и» (+)<\/td><td>Параллельные ветки и их сбор.<\/td><\/tr>\n<tr><td>Шлюз «включающее или» (○)<\/td><td>Одна или несколько веток одновременно.<\/td><\/tr>\n<tr><td>Документ, хранилище<\/td><td>Данные, которые шаг создаёт или читает.<\/td><\/tr>\n<tr><td>Комментарий<\/td><td>Пояснение на схеме.<\/td><\/tr>\n<\/tbody><\/table>\n<h3>eEPC<\/h3>\n<p>Событие (шестиугольник) → функция (скруглённый прямоугольник) → событие. Операторы «исключающее ИЛИ», «И», «ИЛИ» — кружки без подписи; условие записывается в событиях после оператора. У функции кнопками контекстной панели добавляются оргединица (кто выполняет), документ и система 1С. Ссылка на процесс — переход к другой схеме.<\/p>\n<h3>IDEF0<\/h3>\n<p>Функциональный блок с номером A1, A2… У блока в свойствах четыре списка стрелок, по одной на строку: входы (слева — что преобразуется), управление (сверху — регламенты, договор, нормы), выходы (справа — результат), механизмы (снизу — кто и чем выполняет). Связь между блоками по умолчанию идёт «выход → вход»; выделите её, чтобы направить в управление или механизм следующего блока.<\/p>\n<h3>Цепочка ценности (VAD)<\/h3>\n<p>Процессы верхнего уровня шевронами слева направо, владельцы — оргединицами под звеньями. Каждое звено связывается с детальным процессом (см. «Детализация»), и проверка напоминает, если связей нет.<\/p>\n<h3>Блок-схема<\/h3>\n<p>Начало и конец (скруглённые), действие, условие (ромб с ветками «Да» / «Нет»), ввод-вывод (параллелограмм), подпрограмма, документ, соединитель. Подходит для алгоритмов проведения, расчётов и проверок.<\/p>\n\n<h2 id=\"pr-magic\">Волшебное поле: процесс из текста<\/h2>\n<p>Строка внизу холста. Перейти в неё — щелчком или клавишей <b>«/»<\/b>. Пишите так, как рассказали бы коллеге; схема рисуется прямо во время набора, будущие шаги обведены пунктиром, над строкой — что получится («5 шагов · 1 развилка · исполнители: …»).<\/p>\n<ul>\n<li><b>Enter<\/b> — добавить в схему, <b>Shift+Enter<\/b> — новая строка, <b>Esc<\/b> — отменить.<\/li>\n<li>В <b>пустой схеме<\/b> рисуется весь процесс: с началом, концом и дорожками.<\/li>\n<li>Если <b>выделен шаг<\/b> — текст продолжит схему от него. Если за шагом уже что-то есть, новые шаги вставятся между ними, а остальная схема сдвинется.<\/li>\n<li>Без выделения — продолжение от последнего шага перед концом процесса.<\/li>\n<li>Кнопка «?» в поле — подсказка и примеры, которые можно подставить одним щелчком.<\/li>\n<\/ul>\n<table><thead><tr><th>Как написать<\/th><th>Что получится<\/th><\/tr><\/thead><tbody>\n<tr><td>Менеджер принимает заявку<\/td><td>Шаг «Принять заявку» в дорожке «Менеджер»<\/td><\/tr>\n<tr><td>Склад: собрать заказ · Собрать заказ (Склад)<\/td><td>Исполнитель указан явно<\/td><\/tr>\n<tr><td>Заявку принимает менеджер<\/td><td>Порядок слов не важен — «Принять заявку», «Менеджер»<\/td><\/tr>\n<tr><td>…, затем … · потом · после этого · далее · →<\/td><td>Следующий шаг<\/td><\/tr>\n<tr><td>Менеджер принимает заявку и проверяет оплату<\/td><td>Два шага подряд<\/td><\/tr>\n<tr><td>Если товара нет — менеджер заказывает у поставщика, иначе склад резервирует товар<\/td><td>Развилка «Товара нет?» с ветками «Да» и «Нет»<\/td><\/tr>\n<tr><td>Дима покупает шашлык, если шашлыка нет, тогда идёт в другой магазин<\/td><td>Шаг, затем развилка — условие может стоять и в середине фразы<\/td><\/tr>\n<tr><td>Если шашлык есть — конец. Если его нет — …<\/td><td>Одна развилка с двумя ветками, а не две подряд<\/td><\/tr>\n<tr><td>…, чтобы самому пожарить<\/td><td>Цель уходит в описание шага, название остаётся коротким<\/td><\/tr>\n<tr><td>Согласовано? Да — … Нет — …<\/td><td>Развилка-вопрос с ветками<\/td><\/tr>\n<tr><td>Нет — инициатор дорабатывает заявку и снова отправляет на согласование руководителю<\/td><td>Возврат на доработку: стрелка назад к шагу «Рассмотреть заявку»<\/td><\/tr>\n<tr><td>Да — если сумма больше 100 тысяч, директор утверждает. Иначе сразу закупщик размещает заказ<\/td><td>Развилка внутри ветки; «иначе сразу» — шаг, к которому сходятся обе ветки<\/td><\/tr>\n<tr><td>Если вопрос простой — … Если сложный — передаёт специалисту. Специалист решает …<\/td><td>Одна развилка; следующая фраза про специалиста продолжает его ветку<\/td><\/tr>\n<tr><td>Когда приходит обращение клиента, …<\/td><td>Начальное событие «Приходит обращение клиента»<\/td><\/tr>\n<tr><td>Склад собирает заказ, одновременно бухгалтерия выставляет счёт<\/td><td>Параллельные ветки «и — и»<\/td><\/tr>\n<tr><td>Ждём оплату 2 дня<\/td><td>Промежуточное событие «Оплата получена», ожидание 2 дня<\/td><\/tr>\n<tr><td>Через 3 дня система отменяет резерв<\/td><td>Таймер, затем шаг<\/td><\/tr>\n<tr><td>(15 мин) · за 2 часа · в течение дня<\/td><td>Время выполнения шага<\/td><\/tr>\n<tr><td>в 1С · документом «Заказ клиента» · справочник «Номенклатура»<\/td><td>Пользовательская задача и связь с объектом 1С «Документ.ЗаказКлиента»<\/td><\/tr>\n<tr><td>автоматически · вручную<\/td><td>Сервисная или ручная задача<\/td><\/tr>\n<tr><td>Поступает заявка от клиента (в начале)<\/td><td>Начальное событие<\/td><\/tr>\n<tr><td>Конец: заказ выполнен · Процесс завершён · отказ<\/td><td>Конечное событие<\/td><\/tr>\n<\/tbody><\/table>\n<h3>Шаблон: кто — что делает — если — конец<\/h3>\n<p>Если не хочется сочинять текст, нажмите в поле кнопку <b>«Шаблон»<\/b>. Откроется таблица строк:<\/p>\n<table><thead><tr><th>Строка<\/th><th>Что заполнить<\/th><\/tr><\/thead><tbody>\n<tr><td>Шаг<\/td><td>Кто (подсказываются дорожки схемы) · что делает («принимает заявку») · минуты — по желанию<\/td><\/tr>\n<tr><td>Если…<\/td><td>Условие («товара нет») · кто · что делает в этом случае<\/td><\/tr>\n<tr><td>Иначе<\/td><td>Кто и что делает, если условие не выполнено<\/td><\/tr>\n<tr><td>Ждём<\/td><td>Чего ждём («оплату») · срок («2 дня»)<\/td><\/tr>\n<tr><td>Конец<\/td><td>Результат процесса («заказ выполнен») — можно оставить пустым<\/td><\/tr>\n<\/tbody><\/table>\n<p>Шаг после «Если» или «Иначе» можно отметить кнопкой <b>«↳ в ветке»<\/b> — он попадёт в эту ветку, а не после развилки. Enter в последнем поле добавляет новый шаг. Текст в поле собирается сам, схема рисуется сразу; «Добавить» — в схему.<\/p>\n<p>Когда поле в фокусе, над ним есть быстрые заготовки: «Шаг», «Если», «Иначе», «Ждём», «Конец» — щелчок вставляет фразу-образец и выделяет место, которое нужно заменить.<\/p>\n<h3>Голосом<\/h3>\n<p>Кнопка с микрофоном в поле. Говорите по фразам — каждая пауза становится новым предложением: «Менеджер принимает заявку… Если товара нет — склад заказывает у поставщика… Иначе склад отгружает товар… Конец». Можно говорить «точка», «запятая», «тире». Текст появляется в поле, схема рисуется сразу; ещё одно нажатие на микрофон — остановить, Enter — добавить.<\/p>\n<ul>\n<li><b>Веб-версия и сервер команды<\/b> — распознавание речи браузера (Chrome, Edge, Яндекс Браузер). Нужны интернет и доступ к микрофону; на сервере, открытом по http без https, браузер микрофон не даёт.<\/li>\n<li><b>Программа для ПК<\/b> — встроенный голосовой ввод Windows: кнопка открывает панель диктовки Windows (то же, что Win+H), текст печатается прямо в поле. Если панель не открылась — включите голосовой ввод в «Параметры → Время и язык → Речь» и проверьте, что установлен русский язык.<\/li>\n<li>На любом компьютере с Windows можно диктовать и без кнопки: щёлкните в поле и нажмите Win+H.<\/li>\n<\/ul>\n<p>В других нотациях текст раскладывается по их правилам: в eEPC появляются события между функциями и оргединицы, в блок-схеме — условия и блоки ввода-вывода, в IDEF0 и VAD — цепочка блоков (исполнители уходят в механизмы или владельцев).<\/p>\n<p><b>Кнопка «Claude» (только веб-версия).<\/b> Отдаёт описание Claude — он поймёт и свободный рассказ, и стенограмму встречи, учтёт уже нарисованную схему и её дорожки. Результат тоже сначала показывается пунктиром, добавляется по Enter. При первом использовании браузер спросит разрешение; запросы расходуют лимит вашей учётной записи Claude. В программе для ПК и на сервере команды поле работает без интернета — разбором текста на месте.<\/p>\n<p>Совет: волшебное поле даёт черновик. Названия шагов стоит пробежать глазами — иногда получается «Заказать его у поставщика» — и поправить двойным щелчком.<\/p>\n\n<h2 id=\"pr-props\">Свойства шагов<\/h2>\n<p>Выделите элемент — на вкладке «Свойства» справа:<\/p>\n<table><thead><tr><th>Поле<\/th><th>Для чего<\/th><\/tr><\/thead><tbody>\n<tr><td>Название, вид<\/td><td>Глагол + объект: «Проверить заявку». Вид задачи или события.<\/td><\/tr>\n<tr><td>Выполнение, мин<\/td><td>Сколько работы занимает шаг — для трудозатрат и стоимости.<\/td><\/tr>\n<tr><td>Ожидание, мин<\/td><td>Сколько шаг ждёт в очереди до начала — для времени цикла.<\/td><\/tr>\n<tr><td>Описание шага<\/td><td>Что делается, какие документы 1С, сроки — попадает в регламент и ТЗ.<\/td><\/tr>\n<tr><td>Объект 1С<\/td><td>Документ, справочник, регистр — например «Документ.ЗаказКлиента». На шаге появляется красный значок «1С».<\/td><\/tr>\n<tr><td>Форма из конструктора<\/td><td>Форма, спроектированная в Конструкторе форм; кнопка «Открыть форму →» переходит в конструктор.<\/td><\/tr>\n<tr><td>Процесс нижнего уровня<\/td><td>Детализация шага отдельной схемой; на шаге появляется синий значок — щелчок открывает детальный процесс.<\/td><\/tr>\n<tr><td>Вероятность ветки, % (у стрелки после развилки)<\/td><td>Как часто процесс идёт этой веткой — для расчёта показателей.<\/td><\/tr>\n<\/tbody><\/table>\n<p>Без выделения на вкладке — свойства процесса: раздел, описание (цель, границы, владелец), сколько шагов и развилок, кто и когда менял.<\/p>\n\n<h2 id=\"pr-check\">Проверка схемы<\/h2>\n<p>Кнопка в шапке показывает итог проверки; вкладка «Проверка» — список. Красные пункты — ошибки, оранжевые — замечания, серые — подсказки. Щелчок по пункту выделяет элемент на схеме, маркер ошибки есть и на самом элементе.<\/p>\n<p>Шаг, вытащенный за край пула, но связанный стрелками с его шагами, считается частью этого пула: проверка не ругается на «нет начала / конца» и «разные пулы», а пишет одно замечание «стоит за пределами пула» с кнопкой <b>«Поставить в пул»<\/b> — шаг встанет в дорожку соседнего шага, сразу после предыдущего, остальная схема раздвинется. Если из обычного шага выходит несколько стрелок, проверка подскажет: по BPMN это параллельный запуск веток; для выбора «или — или» нужна развилка.<\/p>\n<p>Что проверяется (BPMN): есть ли начало и конец; нет ли шагов без входа или выхода (процесс обрывается); названы ли шаги; подписаны ли условия на выходах развилок; нет ли лишних шлюзов; стоят ли шаги в дорожках; правильный ли тип связи между пулами и внутри пула. Для eEPC, IDEF0, VAD и блок-схемы — свои правила: чередование событий и функций, оргединицы у функций, начало и конец алгоритма, связи с детальными процессами.<\/p>\n\n<h2 id=\"pr-kpi\">Показатели процесса<\/h2>\n<p>Вкладка «Показатели» считает по схеме:<\/p>\n<ul>\n<li><b>Время цикла<\/b> — от начала до конца в среднем, с учётом ожиданий и вероятностей веток;<\/li>\n<li><b>Трудозатраты<\/b> — суммарное время работы на один экземпляр процесса;<\/li>\n<li><b>Стоимость<\/b> — по ставкам исполнителей (₽ в час у дорожек пула);<\/li>\n<li><b>Передачи<\/b> — сколько раз работа переходит между исполнителями;<\/li>\n<li>доля автоматических шагов, разбивка времени и стоимости по исполнителям;<\/li>\n<li><b>в месяц<\/b> — укажите, сколько раз в месяц проходит процесс, и получите трудозатраты и стоимость за месяц.<\/li>\n<\/ul>\n<p>Возвраты на доработку (стрелка назад) учитываются как повторы шагов. Если время задано не у всех шагов, сервис об этом предупреждает.<\/p>\n\n<h2 id=\"pr-analysis\">Анализ и документы<\/h2>\n<h3>Матрица ответственности (RACI)<\/h3>\n<p>«Анализ» → «Матрица ответственности». Строки — шаги, столбцы — исполнители. Щелчком по ячейке выбирается роль: R — исполняет, A — отвечает за результат, C — консультирует, I — информируется. Исполнитель по дорожке проставляется автоматически.<\/p>\n<h3>Регламент в «Документацию»<\/h3>\n<p>«Анализ» → «Регламент в «Документацию»» создаёт документ: общие положения (цель, границы, владелец), схема картинкой, описание шагов с исполнителями и временем, развилки и условия, матрица ответственности, показатели. Документ уходит на согласование в сервисе «Документация» — с замечаниями, исправлениями и статусами.<\/p>\n<h3>Как есть → как будет<\/h3>\n<ol>\n<li>Нарисуйте процесс «как есть».<\/li>\n<li>«Анализ» → «Создать вариант «как будет»» — появится копия, связанная с исходным процессом.<\/li>\n<li>Измените копию: автоматизируйте шаги, уберите лишние согласования.<\/li>\n<li>«Анализ» → «Как есть → как будет» — сравнение: добавленные, удалённые и изменённые шаги, разница во времени цикла, трудозатратах и деньгах в месяц. Отличия подсвечиваются на схеме.<\/li>\n<\/ol>\n<h3>Объекты 1С и каркас ТЗ<\/h3>\n<p>«Анализ» → «Объекты 1С» — таблица: какие объекты 1С и формы конструктора участвуют в каких процессах и шагах. Это ответ на вопрос «что затронет доработка». Кнопка «Каркас ТЗ по этому процессу» создаёт в «Документации» заготовку технического задания: общие сведения, схема, таблица шагов с исполнителями, объектами и формами, разделы требований по каждому объекту, приёмка.<\/p>\n<h3>Детализация и навигация<\/h3>\n<p>Шаг или звено цепочки связывается с процессом нижнего уровня (свойство «Процесс нижнего уровня»). Синий значок на шаге открывает детальную схему; вернуться — в списке процессов слева. Так строится иерархия: цепочка ценности → процессы BPMN → алгоритмы блок-схемами.<\/p>\n\n<h2 id=\"pr-play\">Проигрывание процесса на встрече<\/h2>\n<p>«▶ Проиграть» — пошаговый проход по схеме: текущий шаг подсвечен, внизу — кто выполняет, сколько прошло времени по шагам. Пробел или → — следующий шаг, ← — назад, Esc — закончить. На развилке выбирается ветка — так с заказчиком удобно пройти разные сценарии. «Авто» — проигрывание само, «⛶» — во весь экран.<\/p>\n\n<h2 id=\"pr-files\">Файлы: выгрузка и загрузка<\/h2>\n<table><thead><tr><th>Меню «Файл»<\/th><th>Что получится<\/th><\/tr><\/thead><tbody>\n<tr><td>Загрузить .bpmn<\/td><td>Новый процесс из файла BPMN 2.0 XML другого редактора<\/td><\/tr>\n<tr><td>Выгрузить BPMN 2.0<\/td><td>Файл для Camunda, Bizagi, ELMA и других систем (только для схем BPMN)<\/td><\/tr>\n<tr><td>Картинка SVG<\/td><td>Векторная картинка — для Word, Visio, презентаций<\/td><\/tr>\n<tr><td>Картинка PNG<\/td><td>Картинка в двойном разрешении<\/td><\/tr>\n<\/tbody><\/table>\n<p>Схемы eEPC, IDEF0, VAD и блок-схемы выгружаются картинкой SVG или PNG.<\/p>\n\n<h2 id=\"pr-team\">Совместная работа и доступ<\/h2>\n<ul>\n<li>Процессы общие для команды: в веб-версии — для всех, у кого есть доступ к 1С-КСУ Сервисы, на сервере — для всех пользователей сервера.<\/li>\n<li>Заказчик видит процессы только для просмотра: может открыть, проиграть и посмотреть показатели, но не менять схему.<\/li>\n<li>Если схему одновременно меняют двое, сохраняется последняя правка; список процессов обновляется сам.<\/li>\n<li>Если программа подключена к серверу старой версии, процессы сохраняются на этом компьютере (над списком будет пометка) и сами переносятся на сервер после его обновления.<\/li>\n<\/ul>\n\n<h2 id=\"pr-keys\">Клавиши<\/h2>\n<table><thead><tr><th>Клавиша<\/th><th>Действие<\/th><\/tr><\/thead><tbody>\n<tr><td>Tab / Shift+Tab<\/td><td>Следующий шаг / развилка за выделенным<\/td><\/tr>\n<tr><td>Enter, F2<\/td><td>Подписать выделенный элемент или связь<\/td><\/tr>\n<tr><td>/<\/td><td>Перейти в волшебное поле<\/td><\/tr>\n<tr><td>Delete, Backspace<\/td><td>Удалить<\/td><\/tr>\n<tr><td>Ctrl+Z / Ctrl+Y<\/td><td>Отменить / вернуть<\/td><\/tr>\n<tr><td>Ctrl+C / Ctrl+V / Ctrl+D<\/td><td>Копировать / вставить / копия рядом<\/td><\/tr>\n<tr><td>Ctrl+A<\/td><td>Выделить всё<\/td><\/tr>\n<tr><td>Esc<\/td><td>Снять выделение, отменить инструмент<\/td><\/tr>\n<tr><td>+ / − / 0<\/td><td>Крупнее / мельче / вписать схему<\/td><\/tr>\n<tr><td>Пробел + мышь, средняя кнопка<\/td><td>Сдвинуть холст<\/td><\/tr>\n<tr><td>Ctrl + колесо<\/td><td>Масштаб<\/td><\/tr>\n<tr><td>Пробел, →, ← (при проигрывании)<\/td><td>Следующий шаг, назад<\/td><\/tr>\n<\/tbody><\/table>\n\n<h2 id=\"pr-tips\">Как рисовать понятные процессы<\/h2>\n<ul>\n<li>Один процесс — один результат для клиента или компании. Если шагов больше 20–25, вынесите часть в подпроцесс.<\/li>\n<li>Шаг — глагол + объект: «Проверить заявку», а не «Проверка» или «Заявка».<\/li>\n<li>Развилка — вопрос, ветки — ответы. Каждая ветка куда-то ведёт.<\/li>\n<li>Сначала «как есть» — со всеми ожиданиями и ручной работой, иначе не увидеть, что даст автоматизация.<\/li>\n<li>Время шагов хотя бы примерное: без него показатели и сравнение вариантов не работают.<\/li>\n<li>Объекты 1С привязывайте сразу при обследовании — потом из них собирается ТЗ.<\/li>\n<\/ul>\n\n<h2 id=\"pr-faq\">Частые вопросы<\/h2>\n<p><b>Не создаётся процесс в программе для ПК.<\/b> Программа подключена к серверу старой версии. Начиная с версии 1.3 процессы в этом случае сохраняются на компьютере и переносятся на сервер после его обновления. Обновите сервер из комплекта (папка «сервер»).<\/p>\n<p><b>Кнопки «Claude» нет.<\/b> Она есть только в веб-версии и только если вы разрешили странице обращаться к Claude. В программе для ПК волшебное поле работает без неё.<\/p>\n<p><b>Волшебное поле нарисовало не то.<\/b> Нажмите Esc и переформулируйте короче: «Кто — что делает», одно действие в предложении, условия — через «если … — …, иначе …». Уже добавленное отменяется Ctrl+Z.<\/p>\n<p><b>Как перенести процесс в Visio или Camunda.<\/b> «Файл» → «Выгрузить BPMN 2.0» (для схем BPMN) или SVG — картинкой.<\/p>\n<p><b>Как показать процесс заказчику без доступа к редактированию.<\/b> Дайте ему учётную запись с ролью «Заказчик» — процессы откроются только для просмотра и проигрывания.<\/p>\n<p>Вопросы и предложения: m.akinfov@1c-ksu.ru<\/p>\n";
function prHelpOpen(){modal("Руководство по моделированию",PR_HELP_HTML,[["Закрыть",null]]);}
