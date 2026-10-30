const $=(s,r=document)=>r.querySelector(s), $$=(s,r=document)=>[...r.querySelectorAll(s)];
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid=()=>crypto.randomUUID().replaceAll('-','');const now=()=>new Date().toISOString();
let AUTH=null,canAdmin=false;const CLIENT=uid(),S={forms:[],projects:[]};let DB=null;const DC={};
const lsGet=(_key,fallback)=>fallback,lsSet=()=>{};
const anPl=(n,a,b,c)=>n%10===1&&n%100!==11?a:n%10>=2&&n%10<=4&&(n%100<12||n%100>14)?b:c;
const dcTime=t=>new Date(t).toLocaleString('ru-RU');const dcExec=()=>false;
const dcMe=()=>AUTH?.name||'';const dcSetStatus=()=>{},dcRender=()=>{};
function toast(text){let t=$('.toast');if(!t){t=document.createElement('div');t.className='toast';document.body.append(t);}t.textContent=text;setTimeout(()=>t.remove(),5000);}
function closeModal(){$('.modal')?.remove();}
function modal(title,body,buttons){closeModal();const m=document.createElement('div');m.className='modal';m.innerHTML=`<div class="dlg" role="dialog" aria-modal="true"><header><h3>${esc(title)}</h3><button data-x class="btn">×</button></header><div class="body">${body}</div><footer>${buttons.map((b,i)=>`<button class="btn ${b[2]?'primary':''}" data-b="${i}">${esc(b[0])}</button>`).join('')}</footer></div>`;m.onclick=e=>{if(e.target===m||e.target.closest('[data-x]'))return closeModal();const b=e.target.closest('[data-b]');if(b){const result=buttons[+b.dataset.b][1]?.();if(result!==false)closeModal();}};document.body.append(m);}
function saveFile(name,blob){const u=URL.createObjectURL(blob),a=document.createElement('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),30000);}
function openApps(){document.querySelector('#prc').hidden=false;toast('Вы находитесь в отдельном модуле моделирования Граффлоу ССП');}
const setApp=()=>{};const openDocs=()=>toast('Документация исходного приложения не подключена');const openForm=()=>toast('Конструктор форм исходного приложения не подключён');
const appCol=()=>{},appPut=()=>Promise.reject(new Error('Этот сервис исходного приложения не подключён')),appDel=()=>Promise.reject(new Error('Сервис не подключён'));
let editGeneration=0;
const pending=new Map();let subscription=null,documents=[];
function emit(){if(subscription)subscription({docs:documents.map(d=>({id:d.id,data:()=>{const v={...d};delete v.id;return v;}}))});}
function request(action,id,value){const requestId=uid();parent.postMessage({channel:'graphflow-ksu',type:'write',requestId,action,id,value,generation:editGeneration},'*');return new Promise((resolve,reject)=>{pending.set(requestId,{resolve,reject});});}
window.addEventListener('message',event=>{
 if(event.source!==parent||event.data?.channel!=='graphflow-ksu')return;const msg=event.data;
 if(msg.type==='init'){AUTH=msg.user;canAdmin=!msg.readOnly;documents=msg.documents;DB={collection:()=>({onSnapshot:fn=>{subscription=fn;emit();}}),doc:path=>({set:value=>request('save',path.split('/')[1],value),delete:()=>request('delete',path.split('/')[1])})};openProcs();}
 if(msg.type==='result'){const p=pending.get(msg.requestId);if(!p)return;pending.delete(msg.requestId);if(msg.error)p.reject(new Error(msg.error));else{documents=msg.documents;emit();p.resolve();}}
});
window.addEventListener('error',e=>parent.postMessage({channel:'graphflow-ksu',type:'error',message:e.message},'*'));
