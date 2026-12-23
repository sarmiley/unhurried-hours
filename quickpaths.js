// Quick path switcher: per-kind pinned and recent library roots.
// Stored in localStorage (player-paths-v1); opening goes through the native 'open-path' action,
// which answers 'native-path-missing' when the folder is gone so we can offer to remove it.
const QUICK_KEYS=['comic','video','novel'],QUICK_RECENT_MAX=8,QUICK_PINNED_MAX=24;
const quickPaths={comic:{pinned:[],recent:[]},video:{pinned:[],recent:[]},novel:{pinned:[],recent:[]}};
try{const stored=JSON.parse(localStorage.getItem('player-paths-v1')||'{}');for(const k of QUICK_KEYS)if(stored[k])for(const list of['pinned','recent'])if(Array.isArray(stored[k][list]))quickPaths[k][list]=stored[k][list].filter(e=>e&&typeof e.path==='string'&&e.path).map(e=>({path:e.path,name:String(e.name||'')}))}catch{}
let quickPending=null;
function saveQuickPaths(){try{localStorage.setItem('player-paths-v1',JSON.stringify(quickPaths))}catch{announce('路徑清單暫時無法儲存。')}}
function quickSame(a,b){return a.toLowerCase().replace(/[\\/]+$/,'')===b.toLowerCase().replace(/[\\/]+$/,'')}
function quickFind(kind,path){for(const list of['pinned','recent']){const entry=quickPaths[kind][list].find(e=>quickSame(e.path,path));if(entry)return{list,entry}}return null}
function quickName(path){const parts=path.replace(/[\\/]+$/,'').split(/[\\/]/);return parts[parts.length-1]||path}
function noteRootPath(kind,path,name){
  if(!QUICK_KEYS.includes(kind)||!path)return;
  const store=quickPaths[kind];
  store.pinned.forEach(e=>{if(quickSame(e.path,path)&&name)e.name=name});
  if(!store.pinned.some(e=>quickSame(e.path,path))){
    store.recent=store.recent.filter(e=>!quickSame(e.path,path));
    store.recent.unshift({path,name:name||quickName(path)});store.recent.length=Math.min(store.recent.length,QUICK_RECENT_MAX);
  }
  saveQuickPaths();if(!$('quickMenu').hidden)renderQuickMenu();
}
function pinQuickPath(kind,path){
  const store=quickPaths[kind],found=quickFind(kind,path),name=found?.entry.name||quickName(path);
  if(found?.list==='pinned')return;
  if(store.pinned.length>=QUICK_PINNED_MAX){announce('最多釘選 '+QUICK_PINNED_MAX+' 個路徑，請先取消一個。');return}
  store.recent=store.recent.filter(e=>!quickSame(e.path,path));store.pinned.push({path,name});saveQuickPaths();
}
function unpinQuickPath(kind,path){
  const store=quickPaths[kind],found=quickFind(kind,path);if(found?.list!=='pinned')return;
  store.pinned=store.pinned.filter(e=>!quickSame(e.path,path));
  store.recent.unshift(found.entry);store.recent.length=Math.min(store.recent.length,QUICK_RECENT_MAX);saveQuickPaths();
}
function removeQuickPath(kind,path){const store=quickPaths[kind];store.pinned=store.pinned.filter(e=>!quickSame(e.path,path));store.recent=store.recent.filter(e=>!quickSame(e.path,path));saveQuickPaths()}
function openQuickPath(kind,path){
  closeQuickMenu();
  if(!window.chrome?.webview){announce('直接路徑請使用 EXE；HTML 版本請選擇資料夾。');return}
  quickPending={kind,path};chrome.webview.postMessage({action:'open-path',kind,path});
}
function quickRow(entry,pinned,current){
  const row=document.createElement('div');row.className='quick-row'+(current?' current':'');row.setAttribute('role','none');
  const open=document.createElement('button');open.type='button';open.className='quick-open';open.dataset.path=entry.path;open.setAttribute('role','menuitem');
  if(current)open.setAttribute('aria-current','true');
  const name=document.createElement('span');name.className='quick-name';name.textContent=entry.name||quickName(entry.path);
  const path=document.createElement('span');path.className='quick-path';path.textContent=entry.path;open.title=entry.path;open.append(name,path);
  const pin=document.createElement('button');pin.type='button';pin.className='icon quiet quick-act';pin.dataset.act=pinned?'unpin':'pin';pin.dataset.path=entry.path;
  pin.setAttribute('aria-label',pinned?'取消釘選 '+entry.name:'釘選 '+entry.name);pin.title=pinned?'取消釘選':'釘選';pin.setAttribute('aria-pressed',String(pinned));
  pin.innerHTML='<svg class="i" viewBox="0 0 24 24" fill="'+(pinned?'currentColor':'none')+'" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 3h6l-1 6 3 3v2H7v-2l3-3-1-6zM12 14v7"/></svg>';
  const del=document.createElement('button');del.type='button';del.className='icon quiet quick-act';del.dataset.act='remove';del.dataset.path=entry.path;
  del.setAttribute('aria-label','從清單移除 '+entry.name);del.title='從清單移除';
  del.innerHTML='<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  row.append(open,pin,del);return row;
}
function renderQuickMenu(){
  const kind=state.kind,store=quickPaths[kind],current=activeCatalogue().rootPath||'',menu=$('quickMenu');menu.replaceChildren();
  const label={comic:'漫畫',video:'影片',novel:'小說'}[kind];
  const head=document.createElement('div');head.className='quick-head';head.textContent=label+'路徑';menu.append(head);
  const section=(title,list,pinned,empty)=>{
    const h=document.createElement('div');h.className='quick-section';h.textContent=title;menu.append(h);
    if(!list.length){const e=document.createElement('div');e.className='quick-empty';e.textContent=empty;menu.append(e);return}
    list.forEach(entry=>menu.append(quickRow(entry,pinned,current&&quickSame(entry.path,current))));
  };
  section('已釘選',store.pinned,true,'尚無釘選。開啟資料夾後可在此釘選常用路徑。');
  section('最近使用',store.recent,false,'尚無紀錄。');
  if(current&&!store.pinned.some(e=>quickSame(e.path,current))){
    const foot=document.createElement('button');foot.type='button';foot.className='quick-foot';foot.dataset.act='pin-current';foot.textContent='釘選目前資料夾';menu.append(foot);
  }
  const typed=document.createElement('button');typed.type='button';typed.className='quick-foot';typed.dataset.act='type-path';typed.textContent='輸入資料夾路徑…';menu.append(typed);
}
function positionQuickMenu(){const b=$(window.flowOn?.()?'flowPaths':'quickPaths').getBoundingClientRect(),m=$('quickMenu');m.style.top=Math.round(b.bottom+8)+'px';m.style.left=Math.max(8,Math.min(Math.round(b.left),innerWidth-m.offsetWidth-8))+'px'}
function openQuickMenu(){renderQuickMenu();$('quickMenu').hidden=false;$('quickPaths').setAttribute('aria-expanded','true');positionQuickMenu();$('quickMenu').querySelector('.quick-open')?.focus({preventScroll:true})}
function closeQuickMenu(){if($('quickMenu').hidden)return false;$('quickMenu').hidden=true;$('quickPaths').setAttribute('aria-expanded','false');return true}
function handlePathMissing(kind,path){
  quickPending=null;
  const found=QUICK_KEYS.includes(kind)&&path?quickFind(kind,path):null;
  if(!found){announce('找不到這個資料夾，未載入：'+path);return}
  $('pathMissingText').textContent=path;$('pathMissing').dataset.kind=kind;$('pathMissing').dataset.path=path;$('pathMissing').showModal();$('pathMissingKeep').focus();
}
$('quickPaths').onclick=e=>{e.stopPropagation();$('quickMenu').hidden?openQuickMenu():closeQuickMenu()};
$('quickMenu').addEventListener('click',e=>{
  const open=e.target.closest('.quick-open'),act=e.target.closest('[data-act]');
  if(open){openQuickPath(state.kind,open.dataset.path);return}
  if(!act)return;
  if(act.dataset.act==='type-path'){closeQuickMenu();$('pathDialog').showModal();$('pathInput').value=activeCatalogue().rootPath||'';$('pathInput').focus();return}
  const kind=state.kind,path=act.dataset.path||activeCatalogue().rootPath;
  if(act.dataset.act==='pin'||act.dataset.act==='pin-current')pinQuickPath(kind,path);
  else if(act.dataset.act==='unpin')unpinQuickPath(kind,path);
  else if(act.dataset.act==='remove')removeQuickPath(kind,path);
  renderQuickMenu();
});
document.addEventListener('pointerdown',e=>{if(!$('quickMenu').hidden&&!e.target.closest('#quickMenu,#quickPaths,#flowPaths'))closeQuickMenu()});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('quickMenu').hidden){e.preventDefault();e.stopImmediatePropagation();closeQuickMenu();$(window.flowOn?.()?'flowPaths':'quickPaths').focus()}},true);
addEventListener('resize',()=>{if(!$('quickMenu').hidden)positionQuickMenu()});
$('pathMissingRemove').onclick=()=>{const d=$('pathMissing');removeQuickPath(d.dataset.kind,d.dataset.path);d.close();announce('已從清單移除。')};
$('pathMissingKeep').onclick=()=>$('pathMissing').close();
window.noteRootPath=noteRootPath;window.handlePathMissing=handlePathMissing;window.__quickPathsReady=true;
