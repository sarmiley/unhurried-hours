// The new layout ("流覽"). It sits on the same catalogue, reader, player and stored data as the
// original one: body.flow switches it on, and nothing here runs a second copy of anything.
const flowPrefs={on:false,panel:true,titles:true,kind:'comic'};
try{Object.assign(flowPrefs,JSON.parse(localStorage.getItem('slowread-flow-v1')||'{}'))}catch{}
const flowKinds=['comic','video','novel'];
function flowStore(key,value){try{localStorage.setItem(key,JSON.stringify(value));return true}catch{announce('目前無法儲存設定');return false}}
function flowLoad(key,fallback){try{return JSON.parse(localStorage.getItem(key)||'null')||fallback}catch{return fallback}}
window.flowOn=()=>flowPrefs.on;

document.body.insertAdjacentHTML('afterbegin','<div id="flowTint" aria-hidden="true"></div>');
$('libraryView').insertAdjacentHTML('afterbegin',`
<header id="flowTop">
 <div class="flow-kinds" role="group" aria-label="類型">${flowKinds.map(k=>`<button data-kind="${k}">${KIND_TEXT[k].noun}</button>`).join('')}</div>
 <label class="flow-search">${icon('search')}<input id="flowSearch" type="search" autocomplete="off" spellcheck="false" placeholder="直接打字找作品" aria-label="搜尋作品"></label>
 <div class="flow-tools">
  <select id="flowSort" aria-label="排序"></select>
  <input id="flowSize" type="range" min="140" max="640" aria-label="封面大小" title="封面大小（Ctrl＋滾輪）">
  <button id="flowList" class="icon quiet" title="清單" aria-label="清單">${icon('list')}</button>
  <button id="flowSelect" class="quiet">多選</button>
  <button id="flowPaths" class="quiet" title="切換或開啟資料夾">${icon('folder')}<span id="flowRoot"></span></button>
  <button class="icon quiet" data-action="folder" title="開啟資料夾" aria-label="開啟資料夾">${icon('plus')}</button>
  <button class="icon quiet" data-action="settings" title="設定" aria-label="設定">${icon('settings')}</button>
  <button id="leaveFlow" class="quiet" title="換回原本的介面">原介面</button>
 </div>
</header>
<nav id="flowSide" aria-label="書架"></nav>`);
document.querySelector('#libraryView .content').insertAdjacentHTML('afterbegin','<section id="flowResume" aria-label="接著看"><h2>接著看</h2><div id="flowResumeRow"></div></section><div id="flowHere"><h1></h1><span></span></div>');
$('selectionBar').querySelector('#cancelSelection').insertAdjacentHTML('beforebegin','<button id="markSelected" class="flow-only">標記封存</button>');
$('comicDock').insertAdjacentHTML('afterbegin','<input id="flowTrack" class="flow-only" type="range" min="1" max="1" value="1" step="1" aria-label="頁數位置">');
$('modeButton').insertAdjacentHTML('afterend','<button id="flowSpread" class="quiet flow-only" title="一次看幾頁（D）"></button><button id="flowRtl" class="quiet flow-only" title="從右至左（R）" aria-pressed="false">右至左</button>');
$('viewer').insertAdjacentHTML('beforeend',`<aside id="flowPanel" aria-label="整理"></aside><div id="flowPeek" hidden><img alt=""><span></span></div>`);
$('manageCurrent').insertAdjacentHTML('afterend','<button id="flowPanelToggle" class="quiet flow-only" title="顯示或收起整理面板（P）" aria-pressed="false">整理</button>');
document.body.insertAdjacentHTML('beforeend',`
<dialog id="flowPending"><div class="dialog-head"><h2>待處理</h2><button class="icon quiet" data-close aria-label="關閉">${icon('close')}</button></div><p class="muted">到這裡為止都還沒動到檔案。按下套用才會搬移；刪除的會進資源回收筒。</p><div id="pendingList"></div><p id="pendingStatus" role="status"></p><div class="flow-dialog-actions"><button id="pendingClear" class="quiet">全部取消標記</button><button id="pendingApply" class="primary">套用</button></div></dialog>
<dialog id="flowBackup"><div class="dialog-head"><h2>還原備份</h2><button class="icon quiet" data-close aria-label="關閉">${icon('close')}</button></div><p class="muted">還原會換回當時的閱讀進度、收藏、群組與設定，不影響任何檔案。現在的內容會先另存一份「還原前」。</p><div id="backupList"></div><p id="backupStatus" role="status"></p></dialog>
<dialog id="flowCurtain" aria-label="遮幕"><span id="curtainClock"></span></dialog>`);

/* ---- which works, in which order ---- */
let flowRecent={comic:[],video:[],novel:[]};flowRecent={...flowRecent,...flowLoad('slowread-recent-v1',{})};
let flowRecentDirty=false,flowQueueIds=null,flowWall=[],flowNavCache=null;
window.recentVersion=0;
let flowRanks={};
window.recentRank=item=>{
 const list=flowRecent[item.type]||[];
 if(flowRanks.version!==recentVersion||flowRanks.kind!==item.type)flowRanks={version:recentVersion,kind:item.type,map:new Map(list.map((id,n)=>[id,list.length-n]))};
 return flowRanks.map.get(item.id)||0;
};
const flowPlain=()=>state.filter==='all'&&!state.query&&!collectionId;
window.flowQueue=kind=>{
 if(!flowPrefs.on)return null;
 const cat=libraries[kind],key=[kind,cat.version,state.sortMode,favoriteVersion,recentVersion,pendingVersion,collectionRevision,collectionId,state.current?.id].join('|');
 if(flowNavCache?.key===key&&flowNavCache.ids===flowQueueIds)return flowNavCache.list;
 const base=flowQueueIds?.kind===kind?flowQueueIds.list.map(id=>findItemById(cat,id)).filter(Boolean):getSortedCatalogueItems(cat,state.sortMode);
 const list=base.filter(i=>i.id===state.current?.id||!pendingOf(i));
 flowNavCache={key,ids:flowQueueIds,list};
 return list;
};
const flowWords={'沒看過':i=>!state.progress[i.id],'未看':i=>!state.progress[i.id],'看一半':i=>Boolean(state.progress[i.id]),'收藏':i=>isFavorite(i)};
let flowParsed={key:null,tests:[]};
window.flowQueryKey=()=>flowPrefs.on&&state.query?[favoriteVersion,progressVersion,collectionRevision].join('.'):'';
window.flowMatch=item=>{
 if(!flowPrefs.on)return undefined;
 const key=state.query+'|'+collectionRevision+'|'+state.kind;
 if(flowParsed.key!==key){
  const text=(i,term)=>(i._search||(i.title+' '+i.folder).toLocaleLowerCase()).includes(term);
  flowParsed={key,tests:state.query.split(/\s+/).filter(Boolean).map(term=>{
   if(term[0]==='#'&&term.length>1){
    const members=new Set();for(const c of collections)if(c.name.toLocaleLowerCase().includes(term.slice(1)))for(const k of c.keys)members.add(k);
    return i=>members.has(collectionItemKey(i))||text(i,term);
   }
   const word=flowWords[term];
   return word?i=>word(i)||text(i,term):i=>text(i,term);
  })};
 }
 return flowParsed.tests.every(test=>test(item));
};
function flowFraction(item){
 const p=state.progress[item.id];if(!p)return 0;
 if(item.type==='comic')return Math.min(1,(p.page+1)/(item.pages.length||1));
 if(item.type==='novel')return Math.min(1,p.percent||0);
 return p.ended?1:Math.min(1,p.time/(p.duration||1));
}
function flowPlace(item){
 const p=state.progress[item.id];if(!p)return '';
 if(item.type==='comic')return `第 ${p.page+1} / ${item.pages.length} 頁`;
 if(item.type==='novel')return `第 ${(p.chapter||0)+1} 章`;
 return clock(p.time)+(p.duration?' / '+clock(p.duration):'');
}

/* ---- undo ---- */
const flowUndo=[];
function rememberUndo(label,undo){flowUndo.push({label,undo});if(flowUndo.length>200)flowUndo.shift()}
function undoLast(){const last=flowUndo.pop();if(!last){announce('沒有可以復原的動作');return}last.undo();announce('已復原：'+last.label)}

/* ---- marks: nothing on disk moves until they are applied ---- */
let flowPending=flowLoad('slowread-pending-v1',[]),pendingVersion=0,pendingRunning=false;
if(!Array.isArray(flowPending))flowPending=[];
let pendingIndex=null;
function pendingOf(item){
 if(!pendingIndex)pendingIndex=new Map(flowPending.map(p=>[p.kind+'|'+p.key,p]));
 return pendingIndex.size?pendingIndex.get(collectionItemKey(item)):undefined;
}
function setPending(next){
 if(!flowStore('slowread-pending-v1',next))return false;
 flowPending=next;pendingIndex=null;pendingVersion++;
 flowCards($('grid'));drawSide();drawPanel();if($('flowPending').open)drawPending();
 return true;
}
const pendingWord={'archive-item':'封存','delete-item':'刪除'};
function markItems(items,action){
 // A dropped file carries no path, so there is nothing safe to move later.
 if(items.length&&items.every(i=>!i.sourcePath&&!libraries[i.type].rootKey)){announce('拖入的作品無法確認原檔位置。請用「開啟資料夾」開啟後再標記。');return false}
 items=items.filter(i=>!i.demo&&pendingOf(i)?.action!==action);
 if(!items.length){announce('已經標記過了');return false}
 const before=flowPending,keys=new Set(items.map(i=>i.type+'|'+favoriteKey(i)));
 const next=[...before.filter(p=>!keys.has(p.kind+'|'+p.key)),...items.map(i=>({kind:i.type,id:i.id,key:favoriteKey(i),title:folderDisplay(i).title,action,...(i.size!=null&&i.mtime!=null?{size:i.size,mtime:i.mtime}:{})}))];
 if(!setPending(next))return false;
 const back=state.current?.id,kind=state.kind,root=activeCatalogue().rootPath,label=items.length>1?items.length+' 件標記'+pendingWord[action]:'標記'+pendingWord[action]+'「'+folderDisplay(items[0]).title+'」';
 rememberUndo(label,()=>{
  setPending([...flowPending.filter(p=>!keys.has(p.kind+'|'+p.key)),...before.filter(p=>keys.has(p.kind+'|'+p.key))]);
  if(back&&state.current&&state.kind===kind&&libraries[kind].rootPath===root&&state.current.id!==back&&findItemById(libraries[kind],back))openItem(back);
 });
 return label;
}
function markCurrent(action){
 const item=state.current;if(!item)return;
 if(pendingOf(item)?.action===action){unmark(pendingOf(item));announce('已取消標記');return}
 const label=markItems([item],action);if(!label)return;
 const list=viewingList(item.type),at=list.findIndex(i=>i.id===item.id),next=list[at+1]||list[at-1];
 if(next)openItem(next.id);
 announce('已'+label+'。按 Z 復原');
}
function unmark(entry){
 const before=flowPending;
 if(setPending(before.filter(p=>p!==entry)))rememberUndo('取消標記「'+entry.title+'」',()=>setPending([...flowPending,entry]));
}
// A comic folder may hold other comics; moving it takes them along, so the list says how many.
function nestedCounts(){
 const cat=libraries.comic,out=new Map(),marked=new Map();
 for(const entry of flowPending)if(entry.kind==='comic'){const item=findItemById(cat,entry.id);if(item)marked.set(item.folder,entry)}
 if(marked.size)for(const item of cat.items){const parts=item.folder.split('/');while(parts.length>1){parts.pop();const entry=marked.get(parts.join('/'));if(entry)out.set(entry,(out.get(entry)||0)+1)}}
 return out;
}
function drawPending(){
 const box=$('pendingList');box.replaceChildren();
 const nested=nestedCounts();
 for(const entry of flowPending){
  const row=document.createElement('div'),name=document.createElement('strong'),what=document.createElement('span'),undo=document.createElement('button');
  row.className='pending-row'+(entry.problem?' problem':'');name.textContent=entry.title;name.title=entry.id;
  what.textContent=entry.problem||KIND_TEXT[entry.kind].noun+' · '+pendingWord[entry.action]+(nested.get(entry)?'，連同裡面的 '+nested.get(entry)+' 本':'');
  undo.textContent='取消';undo.className='quiet';undo.disabled=pendingRunning;undo.onclick=()=>unmark(entry);
  row.append(name,what,undo);box.append(row);
 }
 if(!flowPending.length)box.textContent='沒有待處理的作品。看的時候按 X 標記封存，按 Delete 標記刪除。';
 const n=a=>flowPending.filter(p=>p.action===a).length,a=n('archive-item'),d=n('delete-item');
 $('pendingApply').textContent=pendingRunning?'停止':[a&&'封存 '+a+' 件',d&&'把 '+d+' 件移到資源回收筒'].filter(Boolean).join('、')||'套用';
 $('flowPending').querySelector('[data-close]').disabled=pendingRunning;$('pendingApply').disabled=!flowPending.length;$('pendingClear').disabled=!flowPending.length||pendingRunning;
}
function openPending(){$('pendingStatus').textContent='';drawPending();$('flowPending').showModal()}
async function applyPending(){
 if(pendingRunning){pendingRunning=false;$('pendingApply').disabled=true;return}
 if(mediaActionBusy)return;
 if(!$('viewer').hidden)closeViewer();
 pendingRunning=true;drawPending();
 // Inner folders first, so a work marked inside another marked folder still gets its own action.
 const jobs=[...flowPending].sort((a,b)=>b.key.split('\\').length-a.key.split('\\').length),done=new Set(),touched=new Set(),problems=new Map();let waiting=0,count=0;const keptEntries=[];
 window.mediaBatch=true;
 try{
  for(const entry of jobs){
   if(!pendingRunning)break;
   if(!flowPending.includes(entry))continue;
   const cat=libraries[entry.kind],item=findItemById(cat,entry.id);
   // Only the library that is really open may be changed; the path must still be the one that was marked.
   if(!item||cat.demo||favoriteKey(item)!==entry.key){if(cat.loaded&&!cat.loading&&cat.rootPath&&entry.key.startsWith(normalizeFavoritePath(cat.rootPath)+'\\'))problems.set(entry,'找不到這件作品，可能已經移走');else waiting++;continue}
   if(entry.size!=null&&item.size!=null&&(entry.size!==item.size||Math.abs(entry.mtime-item.mtime)>2000)){problems.set(entry,'標記之後檔案換過內容，沒有動它。請取消後重新標記');continue}
   // A folder takes everything inside along: wait until the works marked inside it are finished.
   const inside=[...flowPending,...keptEntries].find(p=>p!==entry&&p.key.startsWith(entry.key+'\\'));
   if(inside){problems.set(entry,'裡面的「'+inside.title+'」還沒處理完，先不動這個資料夾');continue}
   $('pendingStatus').textContent=`正在處理 ${++count} / ${jobs.length}：${entry.title}`;
   managedMedia=item;$('mediaActionStatus').textContent='';
   await performMediaAction(entry.action);
   // Copied but the original could not be removed: asking again would only make a second copy.
   if(findItemById(cat,entry.id)&&cat.status?.startsWith('已複製到封存')&&$('mediaActionStatus').textContent.startsWith('正在')){keptEntries.push(entry);done.add(entry)}
   else if(findItemById(cat,entry.id)){problems.set(entry,$('mediaActionStatus').textContent||'原檔仍保留');if(entry.action==='archive-item'&&!archiveSettings.path)break}
   else{done.add(entry);touched.add(cat)}
   // Keep the list true even if the program is closed half-way.
   if(done.has(entry)){flowPending=flowPending.filter(p=>p!==entry);pendingIndex=null;flowStore('slowread-pending-v1',flowPending);drawPending()}
  }
 }finally{
  window.mediaBatch=false;pendingRunning=false;managedMedia=null;
  for(const cat of touched)if(cat.rootKey)await cachePut('indexes',cat.kind,{rootKey:cat.rootKey,rootName:cat.rootName,time:Date.now(),items:cat.items.map(cacheItem)});
  setPending(flowPending.map(p=>{const {problem,...rest}=p;return problems.has(p)?{...rest,problem:problems.get(p)}:rest}));
  if(done.size)flowUndo.length=0;
  if(state.kind&&$('viewer').hidden)render();
 }
 const kept=keptEntries.length;
 $('pendingStatus').textContent=`完成 ${done.size-kept} 件`+(kept?`，${kept} 件已複製到封存但原檔仍保留`:'')+(problems.size?`，${problems.size} 件沒有成功，原因列在上面`:'')+(waiting?`，${waiting} 件不在目前開啟的資料夾，切換過去後再套用`:'')+'。';
 announce($('pendingStatus').textContent);
}

/* ---- groups ---- */
function toggleMembership(collection,items){
 if(!collection||!items.length)return;
 const keys=items.map(collectionItemKey),inside=keys.every(k=>collection.keys.has(k)),id=collection.id,kind=state.kind;
 const before=new Set(keys.filter(k=>collection.keys.has(k)));
 const change=fn=>commitCollections(collectionStore[kind].map(c=>{if(c.id!==id)return c;const next=new Set(c.keys);fn(next);return {...c,keys:next}}),kind);
 if(!change(next=>keys.forEach(k=>inside?next.delete(k):next.add(k))))return;
 const label=(inside?'移出「':'放進「')+collection.name+'」'+(items.length>1?' '+items.length+' 件':'');
 rememberUndo(label,()=>{change(next=>keys.forEach(k=>before.has(k)?next.add(k):next.delete(k)));afterGrouping()});
 afterGrouping();announce('已'+label);
}
function afterGrouping(){if($('viewer').hidden)render();else{shelfDirty=true;drawSide()}drawPanel()}
// Undo works on the stored key, so it still means the same work after another folder is opened.
function flowFavorite(item){const kind=item.type,key=favoriteKey(item),had=isFavorite(item);setFavorite(kind,key,!had);drawPanel();rememberUndo(had?'取消收藏':'加入收藏',()=>{setFavorite(kind,key,had);drawPanel()})}

/* ---- left: shelves ---- */
let sideSignature='';
function drawSide(){
 if(!flowPrefs.on)return;
 const cat=activeCatalogue(),items=state.items;
 const signature=[state.kind,cat.version,progressVersion,favoriteVersion,collectionRevision,state.filter,collectionId,pendingVersion,items.length].join('|');
 if(signature===sideSignature)return;sideSignature=signature;
 let reading=0,favorites=0;for(const i of items){if(state.progress[i.id])reading++;if(isFavorite(i))favorites++}
 const nav=$('flowSide'),top=nav.scrollTop;nav.replaceChildren();
 const row=(label,count,on,extra={})=>{
  const b=document.createElement('button'),name=document.createElement('span'),n=document.createElement('em');
  b.type='button';name.textContent=label;name.title=label;n.textContent=count.toLocaleString();b.append(name,n);if(on)b.setAttribute('aria-current','true');Object.assign(b.dataset,extra);nav.append(b);return b;
 };
 const head=text=>{const h=document.createElement('h2');h.textContent=text;nav.append(h);return h};
 const go=filter=>()=>{resetCollections();endSelection();state.filter=filter;state.offset=0;render();window.scrollTo(0,0)};
 for(const [filter,label,count] of [['all','全部',items.length],['reading','看過、看到一半',reading],['new','沒看過',items.length-reading],['favorites','收藏',favorites]])row(label,count,!collectionId&&state.filter===filter).onclick=go(filter);
 const sorted=type=>collections.filter(c=>c.type===type);
 for(const [type,label] of [['group','群組'],['tag','標籤']]){
  const list=sorted(type);if(!list.length&&type==='tag')continue;
  head(label);
  for(const c of list)row(c.name,c.keys.size,collectionId===c.id,{collection:c.id}).onclick=()=>{state.filter='all';enterCollection(c.id)};
  if(!list.length){const p=document.createElement('p');p.textContent='把封面拖到群組上，或在觀看時按數字鍵歸類。';nav.append(p)}
 }
 const edit=document.createElement('button');edit.className='side-edit';edit.textContent='新增或管理群組';edit.onclick=()=>openCollections(null);nav.append(edit);
 const mine=flowPending.length;
 if(mine){const b=row('待處理',mine,false);b.classList.add('side-pending');b.onclick=openPending}
 nav.scrollTop=top;
}
{
 let dragged=null,hover=null;
 const mark=next=>{if(hover===next)return;hover?.classList.remove('drop-target');hover=next;hover?.classList.add('drop-target')};
 $('grid').addEventListener('dragstart',e=>{
  const card=e.target.closest?.('[data-open]');if(!flowPrefs.on||!card||e.defaultPrevented||!e.dataTransfer)return;
  const id=card.dataset.open;dragged=shelfItems.filter(i=>selectedWorks.has(id)?selectedWorks.has(i.id):i.id===id);
  e.dataTransfer.effectAllowed='copy';e.dataTransfer.setData('application/x-slowread-flow','1');
 });
 $('flowSide').addEventListener('dragover',e=>{const target=e.target.closest('[data-collection]');if(!dragged)return;mark(target);if(!target)return;e.preventDefault();e.stopPropagation();e.dataTransfer.dropEffect='copy'});
 $('flowSide').addEventListener('dragleave',e=>{if(!hover?.contains(e.relatedTarget))mark(null)});
 $('flowSide').addEventListener('drop',e=>{
  const c=collections.find(c=>c.id===e.target.closest('[data-collection]')?.dataset.collection);if(!c||!dragged)return;
  e.preventDefault();const items=dragged.filter(i=>!c.keys.has(collectionItemKey(i)));dragged=null;mark(null);
  if(items.length){toggleMembership(c,items);if(selecting){endSelection();render()}}else announce('已經在「'+c.name+'」裡');
 });
 document.addEventListener('dragend',()=>{dragged=null;mark(null)});
}

/* ---- the wall ---- */
window.flowRender=list=>{
 if(!flowPrefs.on)return;
 flowWall=list;
 document.querySelectorAll('.flow-kinds [data-kind]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.kind===state.kind)));
 const search=$('flowSearch');if(search.value.trim().toLocaleLowerCase()!==state.query)search.value=$('search').value;
 const sort=$('flowSort');
 if(sort.dataset.kind!==state.kind){sort.dataset.kind=state.kind;sort.replaceChildren(...[...$('shelfSort').options].filter(o=>!o.disabled).map(o=>new Option(o.text,o.value)))}
 sort.value=state.sortMode;$('flowSize').value=state.cover;$('flowSize').hidden=listLayout;
 $('flowList').setAttribute('aria-pressed',String(listLayout));$('flowSelect').setAttribute('aria-pressed',String(selecting));
 document.body.classList.toggle('flow-scanning',activeCatalogue().loading||Boolean(activeCatalogue().error));
 $('flowRoot').textContent=activeCatalogue().rootName;$('flowPaths').title=activeCatalogue().rootPath||activeCatalogue().rootName;
 const c=collections.find(c=>c.id===collectionId),place=$('flowHere');
 place.firstElementChild.textContent=c?(c.type==='tag'?'#':'')+c.name:state.query?'搜尋「'+$('search').value.trim()+'」':{all:'全部'+KIND_TEXT[state.kind].noun,reading:'看過、看到一半',new:'沒看過',favorites:'收藏'}[state.filter];
 place.lastElementChild.textContent=list.length.toLocaleString()+' '+KIND_TEXT[state.kind].unit;
 drawSide();drawResume();
};
let resumeSignature='';
function drawResume(){
 const section=$('flowResume'),show=flowPlain()&&!selecting&&!listLayout;
 if(!show){section.hidden=true;return}
 const cat=activeCatalogue(),signature=[state.kind,cat.version,progressVersion,recentVersion].join('|');
 if(signature!==resumeSignature){
  resumeSignature=signature;
  const picks=[],seen=new Set(),take=item=>{if(!item||seen.has(item.id)||picks.length>=16)return;const f=flowFraction(item);if(!f||f>=.985)return;seen.add(item.id);picks.push(item)};
  for(const id of flowRecent[state.kind]||[])take(findItemById(cat,id));
  if(picks.length<16)for(const item of state.items){if(picks.length>=16)break;if(state.progress[item.id])take(item)}
  syncShelfCards($('flowResumeRow'),picks.map(i=>`<button class="flow-resume" data-open="${escapeHTML(i.id)}" title="${escapeHTML(folderDisplay(i).title)}"><span class="resume-art ${i.type}">${cover(i)}</span><span class="resume-copy"><strong>${escapeHTML(folderDisplay(i).title)}</strong><span class="meta">${escapeHTML(flowPlace(i))}</span></span><span class="progress"><span style="width:${flowFraction(i)*100}%"></span></span></button>`).join(''));
  hydrateMedia($('flowResumeRow'));
 }
 section.hidden=!$('flowResumeRow').children.length;
}
window.flowCards=grid=>{
 if(!flowPrefs.on)return;
 const cat=activeCatalogue();
 for(const node of grid.children){
  const item=findItemById(cat,node.dataset.cardKey);if(!item)continue;
  const f=flowFraction(item).toFixed(3);if(node.dataset.seen!==f){node.dataset.seen=f;node.style.setProperty('--seen',f)}
  const mark=pendingOf(item)?.action||'';if((node.dataset.mark||'')!==mark){if(mark)node.dataset.mark=mark;else delete node.dataset.mark}
 }
};
// The page takes its colour from the cover under the pointer. The picture is already decoded, so
// this reads nothing; only one fixed layer changes.
let tintTimer=0;const tintCanvas=document.createElement('canvas');tintCanvas.width=tintCanvas.height=10;
function tintFrom(img){
 clearTimeout(tintTimer);
 tintTimer=setTimeout(()=>{
  if(!img.isConnected||!img.complete||!img.naturalWidth||img.src===placeholder)return;
  try{
   const g=tintCanvas.getContext('2d',{willReadFrequently:true});g.drawImage(img,0,0,10,10);
   const d=g.getImageData(0,0,10,10).data;let r=0,gr=0,b=0,w=0;
   for(let i=0;i<d.length;i+=4){const hi=Math.max(d[i],d[i+1],d[i+2]),lo=Math.min(d[i],d[i+1],d[i+2]),k=(hi-lo)/255+.02;r+=d[i]*k;gr+=d[i+1]*k;b+=d[i+2]*k;w+=k}
   r/=w;gr/=w;b/=w;const top=Math.max(r,gr,b,1),scale=92/top; // one fixed brightness, so text contrast never changes
   $('flowTint').style.backgroundColor=`rgb(${Math.round(r*scale)} ${Math.round(gr*scale)} ${Math.round(b*scale)})`;
  }catch{}
 },140);
}
for(const type of ['pointerover','focusin'])$('libraryView').addEventListener(type,e=>{if(!flowPrefs.on)return;const img=e.target.closest?.('[data-open]')?.querySelector('img');if(img)tintFrom(img)},{passive:true});
$('libraryView').addEventListener('wheel',e=>{
 if(!flowPrefs.on||!e.ctrlKey)return;
 e.preventDefault();if(listLayout)return;
 const card=document.elementFromPoint(e.clientX,e.clientY)?.closest('#grid [data-card-key]'),id=card?.dataset.cardKey,y=card?.getBoundingClientRect().top;
 const next=Math.round(Math.max(140,Math.min(640,state.cover*(e.deltaY<0?1.09:1/1.09))));if(next===state.cover)return;
 $('coverSize').value=next;$('coverSize').dispatchEvent(new Event('input'));$('flowSize').value=next;
 // Keep the cover under the pointer where it was.
 if(id)requestAnimationFrame(()=>requestAnimationFrame(()=>{
  const index=shelfItems.findIndex(i=>i.id===id);if(index<0||!shelfGeometry)return;
  const top=$('grid').getBoundingClientRect().top+Math.floor(index/shelfGeometry.columns)*shelfGeometry.pitch;window.scrollBy(0,top-y);
 }));
},{passive:false});
$('flowSize').oninput=e=>{$('coverSize').value=e.target.value;$('coverSize').dispatchEvent(new Event('input'))};
$('flowSize').onchange=()=>persist();
$('flowSort').onchange=e=>{$('shelfSort').value=e.target.value;$('shelfSort').dispatchEvent(new Event('change'))};
$('flowList').onclick=()=>{listLayout=!listLayout;shelfMetricsCache=null;saveShelfView()};
$('flowSelect').onclick=()=>{if(selecting)endSelection();else selecting=true;render()};
$('flowPaths').onclick=e=>{e.stopPropagation();$('quickMenu').hidden?openQuickMenu():closeQuickMenu()};
$('markSelected').onclick=()=>{const items=shelfItems.filter(i=>selectedWorks.has(i.id));if(!items.length)return;const label=markItems(items,'archive-item');if(label){endSelection();render();announce('已把 '+label+'，套用前不會動到檔案')}};
{
 const field=$('flowSearch');let composing=false;
 const push=()=>{$('search').value=field.value;$('search').oninput({target:$('search')})};
 field.addEventListener('compositionstart',()=>composing=true);
 field.addEventListener('compositionend',()=>{composing=false;push()});
 field.oninput=()=>{if(!composing)push()};
 field.addEventListener('keydown',e=>{
  if(e.isComposing)return;
  if(e.key==='Escape'){e.preventDefault();e.stopPropagation();if(field.value){field.value='';push()}field.blur()}
  else if((e.key==='Enter'||e.key==='ArrowDown')&&flowWall.length){e.preventDefault();e.stopPropagation();if(e.key==='Enter'&&flowWall.length===1)openItem(flowWall[0].id);else focusShelfItem(flowWall[0].id)}
 });
}

/* ---- right: sorting while watching ---- */
let panelFilter='',panelToken=0;
const coverMemory=new Map();
// Covers here come from memory or the thumbnail cache only. The media disk is never read for them.
async function cachedCover(item){
 const page=item.type==='comic'?item.pages[0]:item,ready=item.type==='comic'?page?.coverThumbURL||!page?.coverBroken&&page?.url:page?.thumbURL;
 if(ready)return ready;
 if(!page||item.type==='novel')return null;
 const key=thumbKeyOf(item,page,libraries[item.type]);if(!key)return null;
 if(coverMemory.has(key))return coverMemory.get(key);
 const cached=await cacheGet('thumbs',key);if(!cached?.blob)return null;
 const url=URL.createObjectURL(cached.blob);coverMemory.set(key,url);
 while(coverMemory.size>120){const [old,oldURL]=coverMemory.entries().next().value;coverMemory.delete(old);setTimeout(()=>URL.revokeObjectURL(oldURL),5000)}
 return url;
}
function button(text,className,action,key){
 const b=document.createElement('button');b.type='button';b.className=className;b.append(text);
 if(key){const k=document.createElement('kbd');k.textContent=key;b.append(k)}
 b.onclick=action;return b;
}
function drawPanel(){
 const panel=$('flowPanel'),item=state.current;
 const open=flowPrefs.on&&flowPrefs.panel&&item;
 $('viewer').classList.toggle('flow-panel-open',Boolean(open));$('flowPanelToggle').setAttribute('aria-pressed',String(Boolean(open)));
 if(!open){if(!item)panel.replaceChildren();return}
 const token=++panelToken,info=folderDisplay(item),pending=pendingOf(item),scroll=panel.querySelector('.panel-groups')?.scrollTop||0,typing=document.activeElement===panel.querySelector('input');
 const head=document.createElement('div'),title=document.createElement('h2'),detail=document.createElement('p');
 head.className='panel-head';title.textContent=info.title;title.title=info.title;detail.textContent=item.type==='comic'?item.pages.length+' 頁 · '+info.detail:info.detail;detail.title=info.detail;
 const acts=document.createElement('div');acts.className='panel-acts';
 const fav=button(isFavorite(item)?'已收藏':'收藏','',()=>flowFavorite(item),'F');fav.setAttribute('aria-pressed',String(isFavorite(item)));
 const arch=button(pending?.action==='archive-item'?'取消封存':'封存','',()=>markCurrent('archive-item'),'X');arch.setAttribute('aria-pressed',String(pending?.action==='archive-item'));
 const del=button(pending?.action==='delete-item'?'取消刪除':'刪除','',()=>markCurrent('delete-item'),'Del');del.setAttribute('aria-pressed',String(pending?.action==='delete-item'));
 if(item.demo)arch.disabled=del.disabled=true;
 acts.append(fav,arch,del);head.append(title,detail,acts);
 const find=document.createElement('input');find.id='panelFind';find.type='search';find.placeholder='找群組，或輸入新名稱';find.setAttribute('aria-label','找群組或新增');find.value=panelFilter;
 const groups=document.createElement('div');groups.className='panel-groups';
 const fill=()=>{
  groups.replaceChildren();const text=panelFilter.trim().toLocaleLowerCase(),key=collectionItemKey(item);let exact=false,shown=0;
  collections.forEach((c,n)=>{
   if(c.name.toLocaleLowerCase()===text)exact=true;
   if(text&&!c.name.toLocaleLowerCase().includes(text))return;
   shown++;const b=button((c.type==='tag'?'#':'')+c.name,'panel-group',()=>toggleMembership(collections.find(x=>x.id===c.id),[item]),n<9?String(n+1):'');b.title=c.name;
   b.setAttribute('aria-pressed',String(c.keys.has(key)));
   b.oncontextmenu=e=>{e.preventDefault();commitCollections([collections.find(x=>x.id===c.id),...collections.filter(x=>x.id!==c.id)]);drawPanel();drawSide();announce('「'+c.name+'」排到最前面，數字鍵 1')};
   groups.append(b);
  });
  if(text&&!exact)groups.append(button('新增群組「'+panelFilter.trim()+'」並放進去','panel-group add',()=>createGroup(panelFilter.trim(),item)));
  else if(!shown){const p=document.createElement('p');p.textContent='還沒有群組。在上面輸入名稱就能新增。';groups.append(p)}
 };
 find.oninput=()=>{panelFilter=find.value;fill()};
 find.onkeydown=e=>{e.stopPropagation();if(e.isComposing)return;if(e.key==='Enter'){e.preventDefault();groups.querySelector('button')?.click();panelFilter='';drawPanel();$('stage').focus()}else if(e.key==='Escape'){e.preventDefault();panelFilter='';drawPanel();$('stage').focus()}};
 fill();
 const next=document.createElement('div');next.className='panel-next';
 const list=viewingList(item.type),at=list.findIndex(i=>i.id===item.id),h=document.createElement('h3');h.textContent=at<0?'接下來':`接下來 · ${(at+1).toLocaleString()} / ${list.length.toLocaleString()}`;next.append(h);
 for(const other of at<0?[]:list.slice(at+1,at+9)){
  const b=document.createElement('button'),art=document.createElement('span'),name=document.createElement('strong');b.type='button';b.dataset.open=other.id;b.className='next-item '+other.type;
  name.textContent=folderDisplay(other).title;b.title=name.textContent;art.textContent=[...name.textContent][0]||'';
b.append(art,name);next.append(b);
  cachedCover(other).then(url=>{if(url&&token===panelToken){art.style.backgroundImage=`url("${url}")`;art.textContent=''}});
 }
 const foot=document.createElement('div');foot.className='panel-foot';
 foot.append(button('待處理 '+flowPending.length,'quiet',openPending),button('復原','quiet',undoLast,'Z'));foot.firstChild.disabled=!flowPending.length;foot.lastChild.disabled=!flowUndo.length;
 panel.replaceChildren(head,find,groups,next,foot);groups.scrollTop=scroll;
 if(typing){find.focus();find.setSelectionRange(find.value.length,find.value.length)}
}
function createGroup(name,item){
 if(!validCollectionName(name,'group')){announce('這個名稱已經用過');return}
 const id=crypto.randomUUID(),kind=state.kind;
 if(!commitCollections([...collections,{type:'group',name,id,keys:new Set([collectionItemKey(item)])}]))return;
 rememberUndo('新增群組「'+name+'」',()=>{commitCollections(collectionStore[kind].filter(c=>c.id!==id),kind);afterGrouping()});
 panelFilter='';afterGrouping();announce('已新增「'+name+'」並放進去');
}
function togglePanel(value=!flowPrefs.panel){flowPrefs.panel=value;flowStore('slowread-flow-v1',flowPrefs);drawPanel();showChrome()}
$('flowPanelToggle').onclick=()=>togglePanel();

/* ---- viewer hooks ---- */
window.flowOverlay=()=>flowPrefs.on&&state.hideControls;
window.flowOpened=item=>{
 try{sessionStorage.setItem('slowread-open',JSON.stringify({kind:item.type,id:item.id}))}catch{}
 const list=flowRecent[item.type]||(flowRecent[item.type]=[]),old=list.indexOf(item.id);
 if(!item.demo&&old!==0){if(old>0)list.splice(old,1);list.unshift(item.id);list.length=Math.min(list.length,60);flowRecentDirty=true}
 if(!flowPrefs.on)return;
 if(!flowQueueIds)flowQueueIds=flowPlain()?{kind:'all'}:{kind:item.type,list:flowWall.map(i=>i.id)};
 if(flowQueueIds.list&&!flowQueueIds.list.includes(item.id))flowQueueIds={kind:'all'};
 $('viewer').classList.toggle('flow-float',Boolean(state.hideControls));
 hidePeek();peekMemoryFor(item);syncSpread();drawPanel();window.syncNativeSurface?.();
};
window.flowClosed=()=>{
 try{sessionStorage.removeItem('slowread-open')}catch{}
 flowQueueIds=null;flowNavCache=null;hidePeek();peekMemoryFor(null);
 if(flowRecentDirty){flowRecentDirty=false;window.recentVersion++;flowStore('slowread-recent-v1',flowRecent)}
 drawPanel();
};
window.addEventListener('pagehide',()=>{if(flowRecentDirty)flowStore('slowread-recent-v1',flowRecent)});
window.flowPage=()=>{
 if(!flowPrefs.on||state.current?.type!=='comic')return;
 const track=$('flowTrack');track.max=state.current.pages.length;track.value=state.page+1;track.disabled=state.current.pages.length<2;
 $('modeButton').textContent=state.single?'翻頁':'連續捲動';
};
function syncSpread(){
 const size=state.spread||1;$('flowSpread').textContent=size===1?'單頁':size===2?'雙頁':'三頁';$('flowSpread').hidden=$('flowRtl').hidden=!state.single;
 $('flowRtl').setAttribute('aria-pressed',String(Boolean(state.rtl)));$('flowTrack').style.direction=state.rtl&&state.single?'rtl':'ltr';
}
function setSpread(size,rtl=state.rtl){if(state.current?.type!=='comic')return;state.spread=size;state.rtl=Boolean(rtl);if(!state.single){state.single=true;stopAuto()}renderPages();syncSpread();persist();announce((size===1?'單頁':size===2?'雙頁':'三頁')+(state.rtl?'，從右至左':''))}
$('flowSpread').onclick=()=>setSpread((state.spread||1)%3+1);
$('flowRtl').onclick=()=>setSpread(state.spread||1,!state.rtl);
$('modeButton').addEventListener('click',()=>setTimeout(syncSpread,0));
$('hideControls').addEventListener('change',()=>{$('viewer').classList.toggle('flow-float',Boolean(state.hideControls));window.syncNativeSurface?.()});

/* ---- a look ahead on the seek bar: one picture, only where the pointer rests ---- */
let peekTimer=0,peekToken=0,peekKey=null,peekShow=null,peekBusy=false,peekWant=null;const peekMemory=new Map(),flowReplies=new Map();
function flowAsk(message,ms=15000){return new Promise((resolve,reject)=>{
 const requestId='flow-'+Date.now()+'-'+Math.random().toString(36).slice(2),timer=setTimeout(()=>{flowReplies.delete(requestId);reject(Error('沒有回應'))},ms);
 flowReplies.set(requestId,data=>{clearTimeout(timer);resolve(data)});chrome.webview.postMessage({...message,requestId});
})}
window.flowReply=data=>{const resolve=flowReplies.get(data.requestId);if(resolve){flowReplies.delete(data.requestId);resolve(data)}};
let peekItem=null;
function peekMemoryFor(item){if(peekItem===item?.id)return;peekItem=item?.id||null;peekToken++;peekWant=null;for(const url of peekMemory.values())URL.revokeObjectURL(url);peekMemory.clear()}
function hidePeek(){clearTimeout(peekTimer);peekToken++;peekWant=null;peekKey=null;peekShow=null;if($('flowPeek').hidden)return;$('flowPeek').hidden=true;window.syncNativeSurface?.()}
function showPeek(track,value,label,key,load){
 const box=$('flowPeek'),img=box.firstElementChild,dock=track.closest('.dock').getBoundingClientRect(),bar=track.getBoundingClientRect(),span=(track.max-track.min)||1;
 let part=(value-track.min)/span;if(track.style.direction==='rtl')part=1-part;
 const ready=peekMemory.get(key);box.lastElementChild.textContent=label;
 img.hidden=!ready;if(ready&&img.src!==ready)img.src=ready;
 box.hidden=false;
 const place=()=>{const w=box.offsetWidth;box.style.left=Math.max(8,Math.min(innerWidth-w-8,bar.left+8+part*(bar.width-16)-w/2))+'px';box.style.top=Math.max(8,dock.top-box.offsetHeight-10)+'px';window.syncNativeSurface?.()};
 place();peekShow=()=>showPeek(track,value,label,key,load);
 // Anything asked for at the previous spot is stale as soon as the pointer is somewhere else.
 if(peekKey!==key){peekKey=key;clearTimeout(peekTimer);peekTimer=0;peekToken++;peekWant=null}
 if(ready){img.decode?.().then(()=>{if(!box.hidden)place()}).catch(()=>{});return}
 if(peekTimer)return;const token=peekToken;
 peekTimer=setTimeout(()=>{peekWant={key,load,done:()=>{if(token===peekToken&&!box.hidden)peekShow?.()}};runPeek()},160);
}
async function runPeek(){
 if(peekBusy)return;peekBusy=true;
 try{while(peekWant){
  const {key,load,done}=peekWant,owner=peekItem;peekWant=null;
  let blob=null;try{blob=await load()}catch{}
  if(!blob||owner!==peekItem)continue;
  peekMemory.set(key,URL.createObjectURL(blob));
  while(peekMemory.size>80){const [old,url]=peekMemory.entries().next().value;peekMemory.delete(old);URL.revokeObjectURL(url)}
  done();
 }}finally{peekBusy=false}
}
async function smallPage(page){
 const file=await resolveFile(page),bitmap=await createImageBitmap(file,{resizeWidth:320,resizeQuality:'medium'});
 try{const canvas=new OffscreenCanvas(bitmap.width,bitmap.height);canvas.getContext('2d').drawImage(bitmap,0,0);return await canvas.convertToBlob({type:'image/webp',quality:.8})}finally{bitmap.close()}
}
function trackValue(track,e){const box=track.getBoundingClientRect();let part=Math.max(0,Math.min(1,(e.clientX-box.left-8)/Math.max(1,box.width-16)));if(track.style.direction==='rtl')part=1-part;return Number(track.min)+part*(track.max-track.min)}
$('flowTrack').addEventListener('pointermove',e=>{
 const item=state.current;if(!flowPrefs.on||item?.type!=='comic')return;
 const n=e.buttons?Number(e.target.value):Math.round(trackValue(e.target,e)),page=item.pages[n-1];if(!page)return;
 showPeek(e.target,n,'第 '+n+' 頁','p'+n,()=>page.url&&page.url.startsWith('data:')?null:smallPage(page));
});
$('flowTrack').onchange=e=>{changePage(0,Number(e.target.value)-1);$('stage').focus({preventScroll:true})};
$('videoSeek').addEventListener('pointermove',e=>{
 const item=state.current,length=Number(e.target.max);if(!flowPrefs.on||item?.type!=='video'||!window.chrome?.webview||!(length>1))return;
 const at=trackValue(e.target,e),step=Math.max(1,length/150),bucket=Math.round(at/step);
 showPeek(e.target,at,clock(at),'v'+bucket,async()=>{
  const reply=await flowAsk({action:'video-peek',kind:'video',path:item.path||item.name,rootKey:item.rootKey||libraries.video.rootKey||'',time:Math.min(length-.5,bucket*step)});
  return reply.data?new Blob([Uint8Array.from(atob(reply.data),c=>c.charCodeAt(0))],{type:'image/jpeg'}):null;
 });
});
for(const id of ['flowTrack','videoSeek'])for(const type of ['pointerleave','pointercancel'])$(id).addEventListener(type,()=>{hidePeek();if(id==='videoSeek'&&window.chrome?.webview)chrome.webview.postMessage({action:'cancel-video-peek'})});
// HTML cannot be drawn over the native picture, so the host leaves an opening for these.
window.flowHole=()=>{
 if(!flowPrefs.on)return null;
 const box=!$('flowPeek').hidden?$('flowPeek'):$('toast').classList.contains('show')?$('toast'):null;if(!box)return null;
 const r=box.getBoundingClientRect();return box===$('toast')?{left:r.left,top:box.offsetTop,width:r.width,height:r.height}:{left:r.left,top:r.top,width:r.width,height:r.height};
};
new MutationObserver(()=>{if(flowPrefs.on&&state.current?.type==='video')window.syncNativeSurface?.()}).observe($('toast'),{attributes:true,attributeFilter:['class'],childList:true});

/* ---- turning pages with the pointer ---- */
let wheelSum=0,wheelAt=0;
$('stage').addEventListener('wheel',e=>{
 if(!flowPrefs.on||state.current?.type!=='comic')return;
 if(e.ctrlKey){e.preventDefault();zoom(e.deltaY<0?1:-1);return}
 if(!state.single)return;
 const stage=$('stage'),down=e.deltaY>0;
 if(stage.scrollHeight>stage.clientHeight+2&&(down?stage.scrollTop+stage.clientHeight<stage.scrollHeight-2:stage.scrollTop>1))return;
 e.preventDefault();const now=performance.now();if(now-wheelAt>250)wheelSum=0;wheelAt=now;wheelSum+=e.deltaMode?e.deltaY*40:e.deltaY;
 if(Math.abs(wheelSum)<60)return;wheelSum=0;changePage(down?1:-1,undefined,false);
},{passive:false});
function pageSide(e){if(!flowPrefs.on||state.current?.type!=='comic'||!state.single||e.target.closest('button,input,a'))return 0;const box=$('stage').getBoundingClientRect(),x=(e.clientX-box.left)/box.width;return x<.3?-1:x>.7?1:0}
$('stage').addEventListener('click',e=>{const side=pageSide(e);if(!side)return;e.stopImmediatePropagation();$('stage').focus({preventScroll:true});changePage(readsLeft()?-side:side,undefined,false)},true);
$('stage').addEventListener('dblclick',e=>{if(pageSide(e))e.stopImmediatePropagation()},true);

/* ---- curtain ---- */
let curtainTimer=0,curtainGuard=0;
// A video that is still starting ignores a pause, so it is asked again until it reports being paused.
function holdVideo(){if(state.current?.type!=='video'||isPaused())return;if(nativeSession())nativeCommand('pause');else video?.pause()}
// The host holds every decoder too, including one that has not connected yet.
function setCurtain(down){try{down?sessionStorage.setItem('slowread-curtain','1'):sessionStorage.removeItem('slowread-curtain')}catch{}if(window.chrome?.webview)chrome.webview.postMessage({action:'curtain',value:down})}
document.addEventListener('play',e=>{if($('flowCurtain').open)e.target.pause()},true);
function dropCurtain(){
 if($('flowCurtain').open){$('flowCurtain').close();return}
 stopAuto();if(typeof stopNovelAuto==='function'&&state.current?.type==='novel')stopNovelAuto();
 setCurtain(true);holdVideo();clearInterval(curtainGuard);curtainGuard=setInterval(holdVideo,150);
 const tick=()=>{$('curtainClock').textContent=new Date().toLocaleTimeString('zh-Hant',{hour:'2-digit',minute:'2-digit',hour12:false})};tick();curtainTimer=setInterval(tick,10000);
 $('flowCurtain').showModal();window.syncNativeSurface?.();
}
$('flowCurtain').addEventListener('close',()=>{setCurtain(false);clearInterval(curtainTimer);clearInterval(curtainGuard)});
$('flowCurtain').onclick=()=>$('flowCurtain').close();

/* ---- keys ---- */
document.addEventListener('keydown',e=>{
 if(!flowPrefs.on||e.isComposing||e.defaultPrevented)return;
 const stop=()=>{e.preventDefault();e.stopImmediatePropagation()};
 if(e.code==='F9'){stop();if(!e.repeat)dropCurtain();return}
 if(document.querySelector('dialog[open]')||!$('quickMenu').hidden)return;
 const typing=e.target.matches?.('input:not([type=range]):not([type=checkbox]),select,textarea,[contenteditable=true]');
 if(typing)return;
 if((e.ctrlKey||e.metaKey)&&!e.altKey){
  if(e.code==='KeyZ'){stop();undoLast()}
  else if(e.code==='KeyF'&&$('viewer').hidden){stop();$('flowSearch').focus();$('flowSearch').select()}
  return;
 }
 if(e.altKey)return;
 if(!$('viewer').hidden){
  const item=state.current;if(!item||typeof novelPanelOpen==='function'&&novelPanelOpen())return;
  const digit=/^(?:Digit|Numpad)([1-9])$/.exec(e.code)?.[1];
  if(digit&&!e.shiftKey){if(e.repeat)return;stop();const c=collections[digit-1];if(c)toggleMembership(c,[item]);else announce('第 '+digit+' 個群組還沒建立');return}
  const act={KeyF:()=>flowFavorite(item),KeyX:()=>markCurrent('archive-item'),Delete:()=>markCurrent('delete-item'),KeyZ:undoLast,KeyP:()=>togglePanel(),
   KeyG:()=>{if(hostFullscreen_()){openCollections(item);$('findCollection').focus()}else{if(!flowPrefs.panel)togglePanel(true);$('panelFind')?.focus()}},
   ...(item.type==='comic'?{KeyD:()=>$('flowSpread').onclick(),KeyR:()=>$('flowRtl').onclick(),KeyO:()=>{if(state.single)changePage(0,state.page+(state.page+1<item.pages.length?1:-1),false)}}:{})}[e.code];
  if(act&&!e.repeat){stop();act()}
  return;
 }
 // On the wall: arrows walk the covers, any letter starts a search.
 const arrows={ArrowLeft:-1,ArrowRight:1,ArrowUp:-(shelfGeometry?.columns||1),ArrowDown:shelfGeometry?.columns||1};
 if(e.code in arrows&&!e.shiftKey&&!e.target.closest?.('#flowSide,#flowTop')&&shelfItems.length){
  const id=e.target.closest?.('#grid [data-open]')?.dataset.open,at=id?shelfItems.findIndex(i=>i.id===id):-1;
  if(at<0&&scrollY>200&&!id)return;
  stop();const next=at<0?0:at+arrows[e.code];if(shelfItems[next])focusShelfItem(shelfItems[next].id);return;
 }
 if(e.code==='Delete'){const id=e.target.closest?.('#grid [data-open]')?.dataset.open,items=selecting?shelfItems.filter(i=>selectedWorks.has(i.id)):shelfItems.filter(i=>i.id===id);if(items.length){stop();const label=markItems(items,'delete-item');if(label){if(selecting){endSelection();render()}announce('已'+label+'，套用前不會動到檔案')}}return}
 if(e.key==='/'){stop();$('flowSearch').focus();return}
 if(e.key==='Process'||e.key.length===1&&e.key!==' '){$('flowSearch').focus();if(!$('flowSearch').value)return;$('flowSearch').setSelectionRange($('flowSearch').value.length,$('flowSearch').value.length)}
},true);
function hostFullscreen_(){return typeof hostFullscreen!=='undefined'&&hostFullscreen||Boolean(document.fullscreenElement)}

/* ---- daily backup of what exists nowhere else ---- */
const backupKeys=['player-progress-v1','player-favorites-v1','slowread-collections-v1','slowread-collections-v2','player-settings-v2','player-design-settings','player-paths-v1','slowread-shelf-view-v1','slowread-flow-v1','slowread-recent-v1']; // marks are left out: an old one could hit a new file
function backupData(){const keys={};for(const key of backupKeys){const value=localStorage.getItem(key);if(value!==null)keys[key]=value}return JSON.stringify({version:1,saved:new Date().toISOString(),keys})}
function backupHash(){let h=5381;for(const key of backupKeys){const text=localStorage.getItem(key)||'';for(let i=0;i<text.length;i++)h=(h*33^text.charCodeAt(i))|0}return h}
async function dailyBackup(){
 if(!window.chrome?.webview)return;
 try{
  flushProgress();
  const last=flowLoad('slowread-backup-v1',null),day=new Date().toLocaleDateString('sv'),hash=backupHash();
  if(last?.day===day||last?.hash===hash)return;
  if(!last){
   // No marker but backups exist: this profile was emptied. Never write over the good copies.
   const found=await flowAsk({action:'read-backups'});
   if(found.backups?.length&&!Object.keys(state.progress).length){announce('找不到先前的閱讀進度。可到「設定 → 還原」換回備份。');return}
  }
  const reply=await flowAsk({action:'save-backup',data:backupData()});
  if(reply.success)flowStore('slowread-backup-v1',{day,hash});
 }catch{}
}
setTimeout(dailyBackup,window.flowBackupDelay||60000);setInterval(dailyBackup,3600000);
$('backupRow').hidden=!window.chrome?.webview;
$('openBackups').onclick=async()=>{
 $('settings').close();const box=$('backupList');box.textContent='正在讀取…';$('backupStatus').textContent='';$('flowBackup').showModal();
 try{
  const reply=await flowAsk({action:'read-backups'});box.replaceChildren();
  for(const b of reply.backups||[]){
   const row=document.createElement('div'),name=document.createElement('strong'),size=document.createElement('span');row.className='pending-row';name.textContent=b.time+(b.name.includes('還原前')?'（還原前）':'');size.textContent=Math.max(1,Math.round(b.size/1024))+' KB';
   const go=button('還原','',()=>{if(!go.dataset.sure){go.dataset.sure='1';go.textContent='確定還原';go.classList.add('primary');return}restoreBackup(b.name)});row.append(name,size,go);box.append(row);
  }
  if(!box.children.length)box.textContent='還沒有備份。使用一分鐘後會自動產生第一份。';
 }catch(error){box.textContent='讀不到備份：'+error.message}
};
async function restoreBackup(name){
 try{
  const reply=await flowAsk({action:'read-backups',name});if(!reply.success)throw Error(reply.message);
  const data=JSON.parse(reply.data);if(data.version!==1||!data.keys)throw Error('內容不完整');
  // The player belongs to this page: end it before the page goes away.
  if(!$('viewer').hidden)closeViewer();
  saveProgress(true);persist();
  const kept=await flowAsk({action:'save-backup',before:true,data:backupData()});if(!kept.success)throw Error('無法先保留現況：'+kept.message);
  // From here on the page must not write its old state back while it unloads.
  const write=Storage.prototype.setItem,before=new Map(backupKeys.map(key=>[key,localStorage.getItem(key)]));
  // Clear first: both sets together might not fit, but either one alone does.
  const put=values=>{for(const key of backupKeys)localStorage.removeItem(key);for(const [key,value] of values)if(typeof value==='string')write.call(localStorage,key,value)};
  try{put(backupKeys.map(key=>[key,data.keys[key]]))}catch(error){put(before);throw error}
  Storage.prototype.setItem=()=>{};location.reload();
 }catch(error){$('backupStatus').textContent='沒有還原：'+error.message}
}
document.querySelectorAll('dialog [data-close]').forEach(b=>b.onclick=()=>b.closest('dialog').close());
for(const id of ['flowPending','flowBackup','flowCurtain'])$(id).addEventListener('close',()=>{showChrome();window.syncNativeSurface?.()});
$('flowPending').addEventListener('cancel',e=>{if(pendingRunning)e.preventDefault()});
$('pendingApply').onclick=applyPending;
$('pendingClear').onclick=()=>{const before=flowPending;if(setPending([]))rememberUndo('取消全部標記',()=>setPending(before))};

/* ---- switching layouts ---- */
function setFlow(on,save=true){
 flowPrefs.on=on;document.body.classList.toggle('flow',on);
 if(save){flowPrefs.kind=state.kind;flowStore('slowread-flow-v1',flowPrefs)}
 sideSignature=resumeSignature='';filteredCache=null;flowQueueIds=null;flowNavCache=null;shelfMetricsCache=null;shelfRange='';
 if(!on&&state.query)state.query=$('search').value.trim().toLocaleLowerCase();
 if($('viewer').hidden){render();window.scrollTo(0,0)}else{shelfDirty=true;if(state.current?.type==='comic')renderPages()}
 drawPanel();
}
$('useFlow').onclick=()=>setFlow(true);
$('leaveFlow').onclick=()=>setFlow(false);
document.addEventListener('click',e=>{const kind=e.target.closest?.('button[data-kind]')?.dataset.kind;if(flowPrefs.on&&kind&&flowPrefs.kind!==kind){flowPrefs.kind=kind;flowStore('slowread-flow-v1',flowPrefs)}});
if(flowPrefs.on)setFlow(true,false);
{let down=false;try{down=sessionStorage.getItem('slowread-curtain')==='1'}catch{}if(down)dropCurtain();else setCurtain(false)}
// After the page had to be loaded again, go back to what was open.
{
 let open=null;try{open=JSON.parse(sessionStorage.getItem('slowread-open')||'null')}catch{}
 const kind=flowKinds.includes(open?.kind)?open.kind:flowPrefs.on&&flowKinds.includes(flowPrefs.kind)?flowPrefs.kind:'comic';
 if(window.chrome?.webview&&kind!=='comic')window.restoreAsked='comic';
 document.addEventListener('DOMContentLoaded',()=>{
  if(kind!=='comic'){
   // The start page is only a sample; the real comic library has not been asked for yet.
   libraries.comic.loaded=false;activateKind(kind);
  }
  if(!open?.id||!window.chrome?.webview)return;
  const started=performance.now(),timer=setInterval(()=>{
   if(state.kind!==kind||!$('viewer').hidden||performance.now()-started>30000){clearInterval(timer);return}
   const cat=libraries[kind],item=cat.demo?null:findItemById(cat,open.id);if(!item)return;
   // Opening a book whose pages are still being listed would cut its saved position short.
   if(item.type==='comic'&&cat.loading&&(state.progress[item.id]?.page||0)>=item.pages.length)return;
   clearInterval(timer);openItem(open.id);announce('已回到剛才看的地方');
  },100);
 });
}
