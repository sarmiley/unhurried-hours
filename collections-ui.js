// Split legacy memberships by their existing media prefix. Keep the old
// storage entry intact. The first successful edit saves all three libraries.
const collectionKey='slowread-collections-v2';
const collectionKinds=['comic','video','novel'];
function loadCollectionStore(){
 const saved=localStorage.getItem(collectionKey);
 const store={comic:[],video:[],novel:[],unassigned:[]};
 if(saved!==null){
  const parsed=JSON.parse(saved);
  for(const kind of Object.keys(store)){
   store[kind]=parsed[kind].map(c=>({...c,keys:new Set(c.keys)}));
  }
  return store;
 }
 const old=JSON.parse(localStorage.getItem('slowread-collections-v1')||'[]');
 for(const c of old){
  if(!c.keys.length){
   store.unassigned.push({...c,keys:new Set()});
   continue;
  }
  const parts=new Map();
  for(const key of c.keys){
   const kind=key.split('|',1)[0];
   if(!collectionKinds.includes(kind))throw Error('無法辨識分類的作品類型');
   if(!parts.has(kind))parts.set(kind,new Set());
   parts.get(kind).add(key);
  }
  for(const [kind,keys] of parts)store[kind].push({...c,keys});
 }
 return store;
}
let collectionStore,collectionLoadFailed=false;
try{collectionStore=loadCollectionStore()}
catch{
 collectionLoadFailed=true;
 collectionStore={comic:[],video:[],novel:[],unassigned:[]};
 console.warn('無法載入群組資料，已停止寫入');
}
let collections=collectionStore.comic,collectionId='',collectionTargets=[],collectionRevision=0;
function switchCollectionLibrary(kind){
 if(collections===collectionStore[kind])return;
 if($('collectionDialog').open)$('collectionDialog').close();
 collectionTargets=[];batchTargets.clear();
 endSelection();resetCollections();folderScroll=0;
 collections=collectionStore[kind];
 collectionRevision++;
}
function collectionItemKey(item){return item.type+'|'+favoriteKey(item)}
function filterCollections(list,includeFolders=false){
 if(inFolderOverview()&&!includeFolders){
  const index=groupIndex();
  return list.filter(i=>!index.has(collectionItemKey(i)));
 }
 const c=collections.find(c=>c.id===collectionId);
 return c?list.filter(i=>c.keys.has(collectionItemKey(i))):list;
}
function resetCollections(){collectionId='';filteredCache=null}
function syncCollectionFilter(){
 $('collectionManager').setAttribute('aria-pressed',String(!!collectionId));
}
function commitCollections(next,kind=state.kind,unassigned=collectionStore.unassigned){
 if(collectionLoadFailed){announce('無法載入群組資料，已保留原始分類');return false}
 const updated={...collectionStore,[kind]:next,unassigned};
 try{
  const json=JSON.stringify(updated,(_,value)=>value instanceof Set?[...value]:value);
  localStorage.setItem(collectionKey,json);
 }catch{
  const msg='儲存空間不足，變更未保存';
  $('collectionMsg').textContent=msg;announce(msg);return false;
 }
 collectionStore=updated;
 if(kind===state.kind){
  collections=next;
  if(!next.some(c=>c.id===collectionId))collectionId='';
  collectionRevision++;filteredCache=null;syncCollectionFilter();
 }
 return true;
}
function relocateCollections(kind,source,destination){
 const records=collectionStore[kind];
 if(!source||!destination||!records?.length)return;
 const from=kind+'|'+normalizeFavoritePath(source),to=kind+'|'+normalizeFavoritePath(destination);
 const next=records.map(c=>({...c,keys:new Set([...c.keys].map(k=>k===from||k.startsWith(from+'\\')?to+k.slice(from.length):k))}));
 commitCollections(next,kind);
}
// Empty legacy groups and tags have no media prefix. Let the user assign
// them once, without adding placeholders to every shelf.
function drawUnassigned(browse){
 const panel=$('oldEmptyCollections'),select=$('oldEmptyName');
 panel.hidden=!browse||!collectionStore.unassigned.length;
 if(panel.hidden){panel.open=false;return}
 select.replaceChildren();
 for(const c of collectionStore.unassigned){
  select.append(new Option((c.type==='tag'?'標籤 · ':'群組 · ')+c.name,c.id));
 }
 $('assignOldEmpty').textContent='歸入'+KIND_TEXT[state.kind].noun;
}
function assignOldEmpty(){
 const c=collectionStore.unassigned.find(x=>x.id===$('oldEmptyName').value);
 if(!c||!validCollectionName(c.name,c.type))return;
 const remaining=collectionStore.unassigned.filter(x=>x!==c);
 if(commitCollections([...collections,c],state.kind,remaining)){
  $('findCollection').value='';
  drawCollectionList();
 }
}
function editCollection(c,patch){
 const next=patch?collections.map(x=>x===c?{...c,...patch}:x):collections.filter(x=>x!==c);
 if(commitCollections(next))drawCollectionList();
}
function validCollectionName(name,type,except){
 if(!name||collections.some(c=>c!==except&&c.type===type&&c.name.toLowerCase()===name.toLowerCase())){
  $('collectionMsg').textContent='請輸入未使用的名稱';return false
 }
 return true
}
function confirmCollection(message,action){
 $('collectionConfirm').hidden=false;
 $('collectionConfirm').querySelector('span').textContent=message;
 $('collectionYes').onclick=()=>{$('collectionConfirm').hidden=true;action()};
}
let collectionMode='browse';
const batchTargets=new Set();
function isBatch(){return collectionMode==='add'||collectionMode==='remove'}
function syncBatchSummary(){
 const chosen=collections.filter(c=>batchTargets.has(c.id)).map(c=>(c.type==='tag'?'# ':'')+c.name);
 $('collectionApply').disabled=!chosen.length;
 $('collectionMsg').textContent=chosen.length?'已選 '+chosen.length+' 個分類　'+chosen.join('、'):'請勾選要變更的群組或標籤。';
}
function drawCollectionList(){
 const list=$('collectionList'),top=list.scrollTop;
 list.replaceChildren();
 $('collectionMsg').textContent='只變更分類，原始檔案與位置不變。';
 $('collectionConfirm').hidden=true;
 const single=collectionMode==='single',browse=collectionMode==='browse',adding=collectionMode==='add';
 const search=$('findCollection').value.trim().toLocaleLowerCase();
 $('collectionApply').hidden=!isBatch();
 if(isBatch())syncBatchSummary();
 $('collectionApply').textContent=adding?'確認加入':'確認移出';
 $('collectionCreate').hidden=collectionMode==='remove';
 $('collectionKind').hidden=isBatch();
 $('collectionName').placeholder=adding?'輸入新群組名稱':'輸入新名稱';
 $('collectionDone').textContent=isBatch()?'取消':'完成';
 drawUnassigned(browse);
 $('showAllCollections').hidden=!browse;
 $('showAllCollections').textContent=showFolders?'群組總覽':'所有作品';
 $('showAllCollections').setAttribute('aria-pressed',String(!collectionId));
 for(const type of ['group','tag']){
  const matches=collections.filter(c=>c.type===type&&c.name.toLocaleLowerCase().includes(search)).sort((a,b)=>nat.compare(a.name,b.name));
  let heading=false,anchor=null;
  const choices=[];
  for(const c of matches){
   let inCount=0;
   for(const k of collectionTargets)if(c.keys.has(k))inCount++;
   const all=collectionTargets.length>0&&inCount===collectionTargets.length;
   if(isBatch()&&(adding?all:!inCount))continue;
   if(!heading){
    const h=document.createElement('h3');h.textContent=type==='group'?'群組':'標籤';list.append(h);heading=true;
   }
   const row=document.createElement('div');row.className='collection-row';list.append(row);
   function button(text,fn){
    const b=document.createElement('button');b.type='button';b.textContent=text;b.onclick=fn;row.append(b);return b;
   }
   if(isBatch()){
    const label=document.createElement('label'),check=document.createElement('input'),name=document.createElement('strong'),count=document.createElement('span');
    check.type='checkbox';check.checked=batchTargets.has(c.id);
    choices.push({id:c.id,check});
    check.onclick=e=>{
     if(e.shiftKey&&anchor!==null){
      // A range of group checkboxes must not change hidden choices or tags.
      selectSpan(choices,batchTargets,anchor,c.id,true);
      for(const choice of choices)choice.check.checked=batchTargets.has(choice.id);
     }else{
      anchor=c.id;
      if(check.checked)batchTargets.add(c.id);else batchTargets.delete(c.id);
     }
     syncBatchSummary();
    };
    name.textContent=c.name;name.title=c.name;
    count.textContent=(adding?'加入 '+(collectionTargets.length-inCount):'移出 '+inCount)+' 項';
    label.append(check,name,count);row.append(label);
    continue;
   }
   const b=button('',()=>{
    if(browse){enterCollection(c.id);return}
    const keys=new Set(c.keys),key=collectionTargets[0];
    if(all)keys.delete(key);else keys.add(key);
    editCollection(c,{keys});
   });
   b.innerHTML=(type==='group'?icon('folder'):'<span>#</span>')+'<strong></strong><span></span>';
   b.querySelector('strong').textContent=c.name;
   b.lastChild.textContent=c.keys.size.toLocaleString();
   b.setAttribute('aria-pressed',String(single?all:c.id===collectionId));b.title=c.name;
   button('改名',()=>{
    $('collectionConfirm').hidden=true;row.replaceChildren();
    const field=document.createElement('input');field.value=c.name;field.maxLength=70;row.append(field);field.focus();field.select();
    function rename(){const name=field.value.trim();if(validCollectionName(name,c.type,c))editCollection(c,{name})}
    field.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)rename()};
    button('儲存',rename);button('取消',drawCollectionList);
   });
   button('刪除',()=>confirmCollection('刪除「'+c.name+'」？作品會保留。',()=>editCollection(c,null)));
  }
 }
 if(!list.children.length)list.textContent=search?'沒有符合的分類。':isBatch()?(adding?'沒有可再加入的分類，可直接建立新群組。':'選取的作品未加入任何分類。'):'尚無分類，可在上方建立群組或標籤。';
 list.scrollTop=top;
}
function openCollections(item,mode=item?'single':'browse'){
 if(collectionLoadFailed){announce('無法載入群組資料，已保留原始分類');return}
 if(item&&item.type!==state.kind)return;
 $('oldEmptyCollections').open=false;
 collectionMode=mode;batchTargets.clear();
 collectionTargets=item?[collectionItemKey(item)]:isBatch()?shelfItems.filter(i=>selectedWorks.has(i.id)).map(collectionItemKey):[];
 if(mode==='remove'&&collections.some(c=>c.id===collectionId))batchTargets.add(collectionId);
 $('collectionName').value=$('findCollection').value='';
 $('collectionKind').value='group';
 $('collectionTitle').textContent=KIND_TEXT[state.kind].noun+' · '+(isBatch()?(mode==='add'?'加入群組':'移出群組'):'群組與標籤');
 $('collectionHint').textContent=item?'點選分類即可加入或移出「'+folderDisplay(item).title+'」':isBatch()?'已選 '+collectionTargets.length+' 項作品，可勾選多個群組或標籤。':'點名稱篩選作品，或在這裡管理分類。';
 drawCollectionList();$('collectionList').scrollTop=0;$('collectionDialog').showModal();
 if(typeof syncNativeSurface==='function')syncNativeSurface();
}
function applyBatch(){
 if(!isBatch()||!batchTargets.size||!collectionTargets.length)return;
 const next=collections.map(c=>{
  if(!batchTargets.has(c.id))return c;
  const keys=new Set(c.keys);
  for(const key of collectionTargets){
   if(collectionMode==='add')keys.add(key);else keys.delete(key);
  }
  return {...c,keys};
 });
 if(!commitCollections(next))return;
 announce('已'+(collectionMode==='add'?'加入':'移出')+' '+batchTargets.size+' 個分類');
 endSelection();$('collectionDialog').close();
}
document.addEventListener('DOMContentLoaded',()=>{
 $('assignOldEmpty').onclick=assignOldEmpty;
 $('findCollection').oninput=drawCollectionList;
 $('showAllCollections').onclick=()=>{enterCollection('')};
 $('collectionApply').onclick=applyBatch;
 $('collectionManager').onclick=()=>openCollections(null);
 $('groupCurrent').onclick=()=>{if(state.current)openCollections(state.current)};
 $('grid').addEventListener('click',e=>{
  const card=e.target.closest('.group-edit')?.closest('[data-card-key]');
  if(!card)return;
  const item=findItemById(activeCatalogue(),card.dataset.cardKey);
  if(item)openCollections(item);
 });
 $('collectionNo').onclick=()=>{$('collectionConfirm').hidden=true};
 $('collectionCreate').onsubmit=e=>{
  e.preventDefault();
  const type=isBatch()?'group':$('collectionKind').value,name=$('collectionName').value.trim();
  if(!validCollectionName(name,type))return;
  const id=crypto.randomUUID();
  if(commitCollections([...collections,{type,name,id,keys:new Set(collectionMode==='single'?collectionTargets:[])}])){
   if(collectionMode==='add')batchTargets.add(id);
   $('collectionName').value=$('findCollection').value='';drawCollectionList();
   const row=[...$('collectionList').querySelectorAll('strong')].find(n=>n.textContent===name);
   row?.scrollIntoView({block:'nearest'});
  }
 };
 $('collectionDone').onclick=()=>$('collectionDialog').close();
 $('collectionDialog').addEventListener('close',()=>{
  collectionTargets=[];batchTargets.clear();filteredCache=null;
  if(!state.current)render();else shelfDirty=true;
  if(typeof syncNativeSurface==='function')syncNativeSurface();
 });
});
