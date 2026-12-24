// File mutations are owned by the native host and scoped to its selected roots.
const pendingMediaActions=new Map();
let managedMedia=null,mediaActionBusy=false;
// The destination is chosen by each user and stored by the native host.
let archiveSettings={path:null,available:false,crossVolume:{}};
const pendingArchiveRequests=new Map();
function archiveRequest(action,extra={}){return new Promise((resolve,reject)=>{if(!window.chrome?.webview){reject(Error('封存與刪除請使用慢讀隨映桌面版。'));return}const requestId='archive-'+Date.now()+'-'+Math.random().toString(36).slice(2);pendingArchiveRequests.set(requestId,resolve);chrome.webview.postMessage({...extra,action,requestId})})}
function archiveCopyText(item){
 if(item.demo)return '示範圖冊沒有可移動的原檔。';
 const what=item.type==='comic'?'封存這個圖冊資料夾及其全部內容。':item.type==='novel'?'封存這本小說檔案。':'封存這部影片檔案。';
 return what+(archiveSettings.path?'目的地：'+archiveSettings.path+'。同磁碟直接移動；跨磁碟會先複製、核對後把原檔移到資源回收筒，同名不覆蓋。':'尚未設定封存資料夾。')
}
function describeArchive(){
 const path=archiveSettings.path;
 $('archiveRootLabel').textContent=path?path+(archiveSettings.available?'':'（目前無法使用）'):'尚未設定';$('clearArchiveRoot').disabled=!path;
 if(!managedMedia||mediaActionBusy||!$('confirmDeleteMedia').hidden)return;
 $('mediaActionCopy').textContent=archiveCopyText(managedMedia);
 $('archiveMedia').textContent=!path?'選擇資料夾並封存':archiveSettings.crossVolume?.[managedMedia.type]?'封存（跨磁碟搬移）':'封存（直接移動）';
}
function receiveArchiveSettings(message){
 archiveSettings=message;describeArchive();
 const resolve=pendingArchiveRequests.get(message.requestId);if(resolve){pendingArchiveRequests.delete(message.requestId);resolve(message)}
 if(message.error){announce(message.error);$('mediaActionStatus').textContent=message.error}
}
function manageMedia(item){
 if(!item||mediaActionBusy)return;
 managedMedia=item;const cat=libraries[item.type],label=folderDisplay(item);
 $('mediaActionTitle').textContent='封存或刪除';$('mediaActionName').textContent=label.title+(label.title!==item.title?' · '+item.title:'');
 let relative=item.type==='comic'?item.folder:item.path||item.name;let displayPath=relative;if(cat.rootPath){if(relative===cat.rootName)relative='';else if(relative.startsWith(cat.rootName+'/'))relative=relative.slice(cat.rootName.length+1);displayPath=cat.rootPath.replace(/[\\/]+$/,'')+(relative?'\\'+relative.replace(/\//g,'\\'):'')}$('mediaActionPath').textContent=displayPath;
 $('mediaActionStatus').textContent='';$('archiveMedia').hidden=false;$('changeArchiveRoot').hidden=false;$('deleteMedia').hidden=false;$('confirmDeleteMedia').hidden=true;$('cancelDeleteMedia').hidden=true;describeArchive();
 $('archiveMedia').disabled=Boolean(item.demo);$('deleteMedia').disabled=Boolean(item.demo);$('closeMediaActions').disabled=false;
 $('mediaActions').showModal();
 if(window.chrome?.webview)chrome.webview.postMessage({action:'get-archive-settings'});
}
function showDeleteMedia(){if(!managedMedia||mediaActionBusy)return;$('mediaActionTitle').textContent='確認刪除';$('mediaActionCopy').textContent=managedMedia.type==='comic'?'將整個圖冊資料夾及其內容移到 Windows 資源回收筒。':managedMedia.type==='novel'?'將這本小說檔案移到 Windows 資源回收筒。':'將這部影片移到 Windows 資源回收筒。';$('archiveMedia').hidden=true;$('changeArchiveRoot').hidden=true;$('deleteMedia').hidden=true;$('confirmDeleteMedia').hidden=false;$('cancelDeleteMedia').hidden=false;$('cancelDeleteMedia').focus()}
function nativeMediaAction(payload){return new Promise((resolve,reject)=>{if(!window.chrome?.webview){reject(Error('封存與刪除請使用慢讀隨映桌面版。'));return}const requestId='media-'+Date.now()+'-'+Math.random().toString(36).slice(2);pendingMediaActions.set(requestId,{resolve,reject});chrome.webview.postMessage({...payload,requestId})})}
function receiveMediaAction(message){if(message.action==='archive-settings'){receiveArchiveSettings(message);return}if(message.action==='native-mutation-progress'){if(pendingMediaActions.has(message.requestId))$('mediaActionStatus').textContent='正在複製到封存… '+message.percent+'%';return}if(message.action!=='native-mutation-result')return;const pending=pendingMediaActions.get(message.requestId);if(!pending)return;pendingMediaActions.delete(message.requestId);message.success?pending.resolve(message):pending.reject(Object.assign(Error(message.message||'操作未完成，清單仍保留。'),{code:message.code}))}
if(window.chrome?.webview)chrome.webview.addEventListener('message',event=>receiveMediaAction(event.data));
async function performMediaAction(action){
 const item=managedMedia;if(!item||mediaActionBusy||item.demo)return;
 const cat=libraries[item.type],path=item.type==='comic'?item.folder:item.path||item.name;
 let resumeAfterArchive=null;mediaActionBusy=true;cat.mutating=true;
 document.querySelectorAll('#mediaActions button').forEach(button=>button.disabled=true);
 $('mediaActionStatus').textContent=action==='archive-item'?'正在封存…':'正在移到資源回收筒…';
 try{
  const removing=entry=>item.type==='comic'?relativeWithin(entry.type==='comic'?entry.folder:entry.path,path):(entry.path||entry.name)===path;
  if(state.current&&removing(state.current)){
   if(action==='archive-item'){
    const current=state.current,drawerOpen=$('drawer').classList.contains('open'),list=drawerOpen?drawerItems():getSortedCatalogueItems(cat,state.sortMode),index=list.findIndex(entry=>entry.id===current.id);
    resumeAfterArchive={cat,sortMode:state.sortMode,afterItem:current,candidates:list.slice(index+1).filter(entry=>!removing(entry)).map(entry=>entry.id),query:drawerOpen?$('folderSearch').value.trim().toLocaleLowerCase():'',scope:drawerOpen?$('folderScope').value:'',drawerOpen};
    saveProgress(true);if(typeof stopCompatibleVideo==='function')stopCompatibleVideo();if(typeof stopNovel==='function')stopNovel();stopAuto();if(video){video.pause();video.removeAttribute('src');video.load();video=null}state.current=null;$('stage').replaceChildren();
   }else stopViewer();
  }
  emptyReaderPool();abortThumbs();clearTimeout(videoAheadTimer);releaseVideo(heldVideo);heldVideo=null;dropNextVideo();window.dropCompatibleVideo?.();
  for(const entry of cat.items.filter(removing)){for(const page of [entry,...(entry.pages||[])]){for(const field of ['url','thumbURL','coverThumbURL']){if(page[field]?.startsWith('blob:')){URL.revokeObjectURL(page[field]);activeURLs.delete(page[field]);page[field]=null}}blobLRU.delete(page);thumbLRU.delete(page);if(page.rootHandle)page.file=null}}
  await new Promise(resolve=>setTimeout(resolve,30));
  const payload={action,kind:item.type,path,rootKey:cat.rootKey||'',sourcePath:item.sourcePath||null,group:item.type==='comic'&&folderDisplay(item).title!==item.title?folderDisplay(item).title:null,confirmed:action==='delete-item'};
  let result;
  try{result=await nativeMediaAction(payload)}
  catch(error){
   if(error.code!=='archive-root-missing')throw error;
   const chosen=await archiveRequest('choose-archive-folder',{deferRescan:true});
   if(chosen.cancelled||chosen.error||!chosen.path)throw Error(chosen.error||'尚未設定封存資料夾，項目未移動。');
   result=await nativeMediaAction(payload);
  }
  if(result.sourceKept){
   // The copy is complete but the original stayed, so it stays listed too.
   const kept='已複製到封存，原檔仍保留：'+result.destination;
   cat.status=kept;$('mediaActions').close();announce(kept);
   if(resumeAfterArchive&&state.kind===item.type){openItem(item.id);resumeAfterArchive=null}
   return;
  }
  if(action==='archive-item')relocateFavorites(item.type,result.source,result.destination);
  cat.removedPaths=cat.removedPaths||[];cat.removedPaths.push({path,directory:item.type==='comic'});
  cat.items=cat.items.filter(entry=>!removing(entry));
  indexCatalogue(cat);
  // Retain progress so restoring the original path can recover its reading position.
  cat.status=action==='archive-item'?'已封存：'+result.destination:'已移到 Windows 資源回收筒。';
  if(cat.rootKey&&!window.mediaBatch)await cachePut('indexes',item.type,{rootKey:cat.rootKey,rootName:cat.rootName,time:Date.now(),items:cat.items.map(cacheItem)});
  if(state.kind===item.type){syncCatalogue();state.offset=Math.max(0,Math.min(state.offset,Math.floor(Math.max(0,cat.items.length-1)/80)*80));if($('viewer').hidden)render();else{shelfDirty=true;if($('drawer').classList.contains('open'))renderFolders();else foldersDirty=true}}
  persist();$('mediaActions').close();announce(cat.status);
 }catch(error){if(resumeAfterArchive&&state.kind===item.type){openItem(item.id);resumeAfterArchive=null}$('mediaActionStatus').textContent=error.message;announce(error.message)}
 finally{mediaActionBusy=false;cat.mutating=false;cat.waiters.splice(0).forEach(resolve=>resolve());document.querySelectorAll('#mediaActions button').forEach(button=>button.disabled=false);hydrateMedia()}
 if(resumeAfterArchive)continueAfterArchive(resumeAfterArchive);
}
document.addEventListener('contextmenu',event=>{const card=event.target.closest('[data-open]');if(!card)return;const item=findItemById(activeCatalogue(),card.dataset.open);if(item){event.preventDefault();manageMedia(item)}});
document.getElementById('manageCurrent').onclick=()=>manageMedia(state.current);
document.getElementById('closeMediaActions').onclick=()=>document.getElementById('mediaActions').close();
document.getElementById('archiveMedia').onclick=()=>performMediaAction('archive-item');
document.getElementById('deleteMedia').onclick=showDeleteMedia;
const chooseArchive=()=>archiveRequest('choose-archive-folder',{deferRescan:!$('viewer').hidden}).catch(error=>announce(error.message));
document.getElementById('changeArchiveRoot').onclick=chooseArchive;
document.getElementById('chooseArchiveRoot').onclick=chooseArchive;
document.getElementById('clearArchiveRoot').onclick=()=>archiveRequest('clear-archive-folder').catch(error=>announce(error.message));
if(window.chrome?.webview)chrome.webview.postMessage({action:'get-archive-settings'});else document.getElementById('archiveRow').hidden=true;
document.getElementById('confirmDeleteMedia').onclick=()=>performMediaAction('delete-item');
document.getElementById('cancelDeleteMedia').onclick=()=>{document.getElementById('mediaActions').close();manageMedia(managedMedia)};
document.getElementById('mediaActions').addEventListener('cancel',event=>{if(mediaActionBusy)event.preventDefault()});

let archiveContinuation=0;
async function continueAfterArchive(context){
 const token=++archiveContinuation,{cat}=context;
 const eligible=item=>item.type===cat.kind&&(!context.scope||relativeWithin(item.folder,context.scope))&&(!context.query||(item._search||(item.folder+'/'+item.title).toLocaleLowerCase()).includes(context.query));
 function nextItem(){
  for(const id of context.candidates){const item=findItemById(cat,id);if(item&&eligible(item))return item}
  const sorted=getSortedCatalogueItems(cat,context.sortMode);
  for(const item of sorted)if(eligible(item)&&compareLibraryItems(item,context.afterItem,context.sortMode)>0)return item;
  return null;
 }
 let next=nextItem();
 if(!next&&cat.loading){$('stage').innerHTML='<div style="display:grid;place-content:center;min-height:100%;text-align:center;gap:16px" role="status"><p>已封存，正在尋找下一本…</p><button data-action="exit-viewer">返回清單</button></div>';while(!next&&cat.loading&&token===archiveContinuation&&!$('viewer').hidden&&!state.current&&state.kind===cat.kind){await new Promise(resolve=>setTimeout(resolve,80));next=nextItem()}}
 if(token!==archiveContinuation||$('viewer').hidden||state.current||state.kind!==cat.kind)return;
 if(next){openItem(next.id);if(context.drawerOpen){$('drawer').classList.add('open');$('drawer').inert=false}announce('已封存，已開啟下一'+KIND_TEXT[cat.kind].unit+'：'+folderDisplay(next).title)}else{stopViewer();render();announce('已封存，沒有下一'+KIND_TEXT[cat.kind].unit+'。')}
}
