// The shelf keeps its layout independently of the active collection filter.
const shelfPrefsKey='slowread-shelf-view-v1';
let showFolders=false,listLayout=false,folderScroll=0;
try{
 const prefs=JSON.parse(localStorage.getItem(shelfPrefsKey)||'{}');
 showFolders=!!prefs.folders;listLayout=!!prefs.list;
}catch{}
function saveShelfView(){
 try{localStorage.setItem(shelfPrefsKey,JSON.stringify({folders:showFolders,list:listLayout}))}
 catch{announce('無法儲存顯示偏好')}
 render();
}
let membershipRevision=-1,byGroupKey=new Map();
function groupIndex(){
 if(membershipRevision!==collectionRevision){
  byGroupKey=new Map();
  for(const c of collections){
   if(c.type!=='group')continue;
   for(const key of c.keys){
    if(!byGroupKey.has(key))byGroupKey.set(key,[]);
    byGroupKey.get(key).push(c);
   }
  }
  membershipRevision=collectionRevision;
 }
 return byGroupKey;
}
function inFolderOverview(){return showFolders&&!collectionId&&!window.flowOn?.()}
function enterCollection(id){
 if(!collectionId)folderScroll=scrollY;
 collectionId=id;filteredCache=null;state.offset=0;
 endSelection();
 if($('collectionDialog').open)$('collectionDialog').close();
 render();window.scrollTo(0,0);
}
function upOneLevel(){
 if(!collectionId)return;
 const previous=collectionId;
 resetCollections();endSelection();render();
 window.scrollTo(0,folderScroll);
 const spot=[...$('folderGrid').children].find(b=>b.dataset.folder===previous);
 (spot||$('collectionManager')).focus({preventScroll:true});
}
function drawFolders(list){
 const counts=new Map(),index=groupIndex();
 const loose=[];
 // Include newly created, empty groups as drop destinations.
 if(!state.query&&state.filter==='all'){
  for(const c of collections)if(c.type==='group'&&!c.keys.size)counts.set(c,0);
 }
 for(const item of list){
  const groups=index.get(collectionItemKey(item));
  if(!groups){loose.push(item);continue}
  for(const c of groups)counts.set(c,(counts.get(c)||0)+1);
 }
 const folders=[...counts.keys()].sort((a,b)=>nat.compare(a.name,b.name)*(state.sortMode==='name-desc'?-1:1));
 const frag=document.createDocumentFragment();
 function appendFolder(id,name,count){
  const btn=document.createElement('button');
  btn.type='button';btn.className='shelf-folder';btn.dataset.folder=id;
  btn.title=name;
  btn.innerHTML=icon('folder')+'<strong></strong><span></span>'+icon('next');
  btn.querySelector('strong').textContent=name;
  btn.querySelector('span').textContent=count.toLocaleString()+' '+KIND_TEXT[state.kind].unit;
  frag.append(btn);
 }
 for(const c of folders)appendFolder(c.id,c.name,counts.get(c));
 $('folderGrid').replaceChildren(frag);
 $('folderGrid').hidden=!folders.length;
 if(folders.length)$('itemCount').textContent=folders.length.toLocaleString()+' 個群組 · '+loose.length.toLocaleString()+' '+KIND_TEXT[state.kind].unit+'未分組';
 return loose;
}
const selectedWorks=new Set();
let selecting=false,selectionContext='';
// Work IDs stay stable while virtual rows are recycled or sorted.
let rangeAnchor=null;
function selectSpan(items,chosen,anchor,id,extend){
 const first=items.findIndex(item=>item.id===anchor);
 const last=items.findIndex(item=>item.id===id);
 if(first<0||last<0)return false;
 if(!extend)chosen.clear();
 for(let n=Math.min(first,last);n<=Math.max(first,last);n++)chosen.add(items[n].id);
 return true;
}
function selectWork(e,id){
 const extend=e.ctrlKey||e.metaKey;
 if(e.shiftKey&&selectSpan(shelfItems,selectedWorks,rangeAnchor,id,extend))return;
 rangeAnchor=id;
 if(!selectedWorks.delete(id))selectedWorks.add(id);
}
function selectAllWorks(clear){
 rangeAnchor=null;
 if(clear)selectedWorks.clear();
 else for(const item of shelfItems)selectedWorks.add(item.id);
 refreshSelection();
}
function shelfKeydown(e){
 if(e.defaultPrevented||e.isComposing||!$('viewer').hidden||document.querySelector('dialog[open]')||
    e.target.closest?.('input,select,textarea,[contenteditable=true]'))return;
 if(e.code==='KeyA'&&(e.ctrlKey||e.metaKey)&&!e.altKey&&shelfItems.length){
  e.preventDefault();
  if(!selecting){selecting=true;render()}
  selectAllWorks(false);
 }else if(e.key==='Escape'&&selecting){
  e.preventDefault();endSelection();render();
 }
}
// Keep local file drags separate. Only an internal marker enters DataTransfer.
function enableFolderDrop(){
 const folders=$('folderGrid');
 let keys=null,hover=null;
 function highlight(next){
  if(hover===next)return;
  hover?.classList.remove('drop-target');
  hover=next;hover?.classList.add('drop-target');
 }
 function clear(){keys=null;highlight(null)}
 $('grid').addEventListener('dragstart',e=>{
  const btn=e.target.closest('[data-open]');
  if(!btn||!inFolderOverview()||e.defaultPrevented||!e.dataTransfer)return;
  const id=btn.dataset.open,grouped=selectedWorks.has(id);
  keys=shelfItems.filter(item=>grouped?selectedWorks.has(item.id):item.id===id).map(collectionItemKey);
  e.dataTransfer.effectAllowed='copy';
  e.dataTransfer.setData('application/x-slowread-selection','1');
 });
 folders.addEventListener('dragover',e=>{
  const folder=e.target.closest('[data-folder]');
  if(!keys||!folder||!e.dataTransfer.types.includes('application/x-slowread-selection'))return;
  e.stopPropagation();e.preventDefault();e.dataTransfer.dropEffect='copy';
  highlight(folder);
 });
 folders.addEventListener('dragleave',e=>{if(!hover?.contains(e.relatedTarget))highlight(null)});
 folders.addEventListener('drop',e=>{
  const id=e.target.closest('[data-folder]')?.dataset.folder;
  const target=collections.find(c=>c.type==='group'&&c.id===id);
  if(!target||!keys?.length||!e.dataTransfer.types.includes('application/x-slowread-selection'))return;
  e.preventDefault();
  const members=new Set(target.keys);
  for(const key of keys)members.add(key);
  const added=members.size-target.keys.size;
  clear();
  if(commitCollections(collections.map(c=>c===target?{...c,keys:members}:c))){
   endSelection();render();announce('已將 '+added+' 項加入「'+target.name+'」');
  }
 });
 document.addEventListener('dragend',clear);
 document.addEventListener('drop',clear);
}

function endSelection(){
 rangeAnchor=null;
 selecting=false;selectedWorks.clear();
}
function refreshSelection(){
 const count=selectedWorks.size;
 $('selectionBar').hidden=!selecting;
 $('selectionCount').textContent='已選 '+count.toLocaleString()+' 項';
 $('selectAllWorks').textContent=count&&count===shelfItems.length?'取消全選':'全選';
 $('addWorks').disabled=$('removeWorks').disabled=!count;
 $('multiSelect').hidden=selecting||!shelfItems.length;
 $('multiSelect').disabled=!shelfItems.length;
 $('grid').classList.toggle('selecting',selecting);
 syncVisibleSelection($('grid'));
}
function syncVisibleSelection(grid){
 for(const btn of grid.querySelectorAll('[data-open]')){
  const title=btn.querySelector('.book-title').textContent;
  btn.title=title;
  btn.draggable=Boolean(window.flowOn?.())||inFolderOverview()&&!$('folderGrid').hidden;
  if(selecting)btn.setAttribute('aria-pressed',String(selectedWorks.has(btn.dataset.open)));
  else btn.removeAttribute('aria-pressed');
  btn.setAttribute('aria-label',(selecting?'選取 ':'開啟 ')+title);
 }
}
function renderLibraryView(list){
 const overview=inFolderOverview(),grid=$('grid'),folders=$('folderGrid');
 const context=JSON.stringify([state.kind,activeCatalogue().token,state.query,state.filter,collectionId]);
 if(selecting&&selectionContext!==context)endSelection();
 selectionContext=context;
 const visible=overview?drawFolders(list):list;
 if(selecting&&!visible.length)endSelection();
 if(selecting&&(selectedWorks.size||rangeAnchor!==null)){
  const valid=new Set(visible.map(i=>i.id));
  if(!valid.has(rangeAnchor))rangeAnchor=null;
  for(const id of selectedWorks)if(!valid.has(id))selectedWorks.delete(id);
 }
 $('showFolders').setAttribute('aria-pressed',String(showFolders));
 $('listLayout').setAttribute('aria-pressed',String(listLayout));
 $('coverLayout').setAttribute('aria-pressed',String(!listLayout));
 $('coverSize').closest('label').hidden=listLayout||!visible.length;
 $('collectionPath').hidden=!collectionId;
 const c=collections.find(c=>c.id===collectionId);
 $('collectionPathName').textContent=c?(c.type==='tag'?'# ':'')+c.name:'';
 $('upCollection').title=showFolders?'返回群組清單':'返回所有作品';
 grid.hidden=!visible.length;
 for(const el of [grid,folders])el.classList.toggle('list-mode',listLayout);
 if(!overview){folders.hidden=true;folders.replaceChildren()}
 renderShelfGrid(visible,true);
 refreshSelection();
}
document.addEventListener('DOMContentLoaded',()=>{
 $('listLayout').onclick=()=>{listLayout=true;saveShelfView()};
 $('coverLayout').onclick=()=>{listLayout=false;saveShelfView()};
 $('showFolders').onclick=()=>{
  showFolders=!showFolders;resetCollections();endSelection();saveShelfView();window.scrollTo(0,0);
 };
 $('upCollection').onclick=upOneLevel;
 $('folderGrid').onclick=e=>{
  const folder=e.target.closest('[data-folder]');
  if(folder)enterCollection(folder.dataset.folder);
 };
 $('multiSelect').onclick=()=>{selecting=true;render()};
 $('cancelSelection').onclick=()=>{endSelection();render()};
 $('selectAllWorks').onclick=()=>selectAllWorks(selectedWorks.size===shelfItems.length);
 document.addEventListener('keydown',shelfKeydown);
 enableFolderDrop();
 $('grid').addEventListener('click',e=>{
  const btn=e.target.closest('[data-open]');
  if(!btn||(!selecting&&!e.shiftKey&&!e.ctrlKey&&!e.metaKey))return;
  e.preventDefault();e.stopImmediatePropagation();
  const starting=!selecting;
  selecting=true;
  selectWork(e,btn.dataset.open);
  if(starting)render();else refreshSelection();
 },true);
 $('addWorks').onclick=()=>openCollections(null,'add');
 $('removeWorks').onclick=()=>openCollections(null,'remove');
});
