// Large libraries: filename discovery, independent catalogues, and on-demand media IO.
function catalogue(kind){return {kind,items:[],byId:new Map(),version:0,rootName:kind==='comic'?'我的書庫':kind==='novel'?'我的小說':'我的片庫',rootPath:'',rootKey:'',loaded:false,demo:false,loading:false,token:0,waiters:[],metrics:{},settings:{},_sortCache:null,_scopeVersion:-1}}
const libraries={comic:catalogue('comic'),video:catalogue('video'),novel:catalogue('novel')};
let mediaSerial=0,mediaRefs=new Map(),imageObserver=null,mediaQueue=[],mediaWorking=0,thumbWorking=false,thumbCaptureBusy=false,thumbCaptureWaiters=[],thumbWritesSinceTrim=0,thumbAbort=null,folderLimit=80,dbPromise=null,shelfDirty=false,foldersDirty=false,progressVersion=0;
const placeholder='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="3" height="4"><rect width="3" height="4" fill="#27272b"/></svg>');
const MPV_ONLY_RE=/\.(avi|mkv|ts|m2ts|mts|wmv|flv|vob|mpg|mpeg)$/i;
const RASTER_COVER_RE=/\.(jpe?g|png|webp|avif|bmp)$/i;
const GENERIC_CHAPTER_RE=/^(?:第\s*[0-9０-９〇零一二三四五六七八九十百千兩两]+\s*[話话回章卷集部]|(?:chapter|ch|episode|ep|vol|volume)[ ._-]*\d+)$/i;
const blobLRU=new Map(),thumbLRU=new Map();

function prepareItem(item){
 if(!item)return item;
 if(item._displayTitle!==item.title||item._displayFolder!==item.folder){
  item._display=computeFolderDisplay(item);
  item._displayTitle=item.title;
  item._displayFolder=item.folder;
  item._sortKey=item.folder+'/'+item.title;
  item._search=(item.title+' '+item.folder).toLocaleLowerCase();
 }
 return item;
}
function indexCatalogue(cat){
 const map=new Map();
 for(const item of cat.items){prepareItem(item);map.set(item.id,item)}
 cat.byId=map;cat.version++;cat._sortCache=null;
}
function findItemById(cat,id){return cat?.byId?.get(id)||cat?.items?.find(i=>i.id===id)||null}
function keepThumb(target,url,field='thumbURL'){
 target[field]=url;
 thumbLRU.delete(target);
 thumbLRU.set(target,{url,field});
 while(thumbLRU.size>320){
  const [old,entry]=thumbLRU.entries().next().value;
  thumbLRU.delete(old);
  URL.revokeObjectURL(entry.url);
  activeURLs.delete(entry.url);
  if(old[entry.field]===entry.url)old[entry.field]=null;
 }
 return url;
}
function activeCatalogue(){return libraries[state.kind]}
function freshMetrics(){return {started:performance.now(),firstItemsMs:null,names:0,fileReads:0,thumbnailReads:0,cacheUsed:false,done:false}}
function db(){if(!dbPromise)dbPromise=new Promise(resolve=>{try{let request=indexedDB.open('local-player-library-v2',1);request.onupgradeneeded=()=>{let d=request.result;d.createObjectStore('indexes');const thumbs=d.createObjectStore('thumbs',{keyPath:'key'});thumbs.createIndex('time','time')};request.onsuccess=()=>resolve(request.result);request.onerror=()=>resolve(null)}catch{resolve(null)}});return dbPromise}
async function cacheGet(store,key){let d=await db();if(!d)return null;return new Promise(resolve=>{try{let r=d.transaction(store).objectStore(store).get(key);r.onsuccess=()=>resolve(r.result);r.onerror=()=>resolve(null)}catch{resolve(null)}})}
async function cachePut(store,key,value){let d=await db();if(!d)return;await new Promise(resolve=>{try{let t=d.transaction(store,'readwrite');if(store==='thumbs')t.objectStore(store).put(value);else t.objectStore(store).put(value,key);t.oncomplete=t.onerror=t.onabort=resolve}catch{resolve()}})}
async function trimThumbs(force=false){if(!force&&++thumbWritesSinceTrim<50)return;thumbWritesSinceTrim=0;let d=await db();if(!d)return;let t=d.transaction('thumbs','readwrite'),s=t.objectStore('thumbs'),count=s.count();count.onsuccess=()=>{let remove=count.result-1200;if(remove<=200)return;let cursor=s.index('time').openCursor();cursor.onsuccess=()=>{let c=cursor.result;if(c&&remove-->0){c.delete();c.continue()}}}}
function isProtectedBlob(page){
 if(!state.current)return false;
 if(page===state.current)return true;
 if(state.current.type==='comic'&&page.ownerId===state.current.id){
  const pages=state.current.pages;
  if(state.single){
   for(let i=Math.max(0,state.page-2);i<=Math.min(pages.length-1,state.page+2);i++)if(pages[i]===page)return true;
   return false;
  }
  if(pageRange){
   for(let i=Math.max(0,pageRange.start);i<Math.min(pages.length,pageRange.end);i++)if(pages[i]===page)return true;
   return false;
  }
 }
 return false;
}
function rememberBlob(page,blob){
 if(page.url)return page.url;
 let url=URL.createObjectURL(blob);page.url=url;activeURLs.add(url);blobLRU.set(page,url);
 let scanned=0;
 while(blobLRU.size>256&&scanned<blobLRU.size){
  const [old,oldURL]=blobLRU.entries().next().value;
  if(isProtectedBlob(old)){blobLRU.delete(old);blobLRU.set(old,oldURL);scanned++;continue}
  blobLRU.delete(old);activeURLs.delete(oldURL);URL.revokeObjectURL(oldURL);old.url=null;
  if(old.rootHandle)old.file=null;
 }
 return url;
}
async function resolveFile(page){if(page.file)return page.file;if(page.filePromise)return page.filePromise;page.filePromise=(async()=>{let handle=page.fileHandle;if(page.entry){const file=await new Promise((resolve,reject)=>page.entry.file(resolve,reject));page.file=file;return file}if(!handle&&page.rootHandle&&window.nativeReadFile)handle=await nativeReadFile(page);if(!handle){let parent=page.parentHandle;if(!parent&&page.rootHandle){parent=page.rootHandle;let parts=page.path.split('/');if(parts[0]===parent.name)parts.shift();let leaf=parts.pop();for(const part of parts)parent=await parent.getDirectoryHandle(part);handle=await parent.getFileHandle(leaf)}else if(parent)handle=await parent.getFileHandle(page.entryName||page.name.split('/').pop())}if(!handle)throw Error('無法取得本機檔案');let file=await handle.getFile();page.file=file;const cat=libraries[page.mediaKind||state.kind];cat.metrics.fileReads=(cat.metrics.fileReads||0)+1;return file;})();try{return await page.filePromise}finally{page.filePromise=null}}
function picture(page,alt,classes='',isCover=false){
 if(!page.mediaId)page.mediaId='media'+(++mediaSerial);
 mediaRefs.set(page.mediaId,page);
 const src=isCover?(page.coverThumbURL||page.url||placeholder):(page.url||placeholder);
 const attr=isCover?`data-cover="${page.mediaId}"`:`data-media="${page.mediaId}"`;
 return `<img class="${classes}" ${attr} src="${src}" alt="${escapeHTML(alt)}" decoding="async">`;
}
function videoCover(item){if(!item.mediaId)item.mediaId='media'+(++mediaSerial);mediaRefs.set(item.mediaId,item);return `<span class="video-placeholder">${icon('film')}<span class="thumb-status">${item.thumbFailed?'無法擷取預覽':'預覽依需要載入'}</span><span>${escapeHTML((item.name||item.file?.name||'VIDEO').split('.').pop().toUpperCase())}</span></span><img class="video-thumb ${item.thumbURL?'ready':''}" data-video="${item.mediaId}" src="${item.thumbURL||placeholder}" alt="" decoding="async">`}
function abortThumbs(){if(thumbAbort)thumbAbort.abort();}
function clearMedia(){
 abortThumbs();mediaQueue=[];mediaRefs.clear();imageObserver?.disconnect();imageObserver=null;
 const remove=page=>{
  for(const field of ['url','thumbURL','coverThumbURL']){
   const url=page[field];
   if(url?.startsWith('blob:')){URL.revokeObjectURL(url);activeURLs.delete(url);page[field]=null}
  }
  blobLRU.delete(page);thumbLRU.delete(page);
  if(page.rootHandle)page.file=null;
 };
 for(const item of activeCatalogue().items){remove(item);item.pages?.forEach(remove)}
 for(const [old,entry]of thumbLRU){URL.revokeObjectURL(entry.url);activeURLs.delete(entry.url);if(old[entry.field]===entry.url)old[entry.field]=null}
 thumbLRU.clear();
}
let viewerMediaWorking=0;const pendingMedia=new WeakSet();
function ensureImageObserver(){
 if(!imageObserver){
  imageObserver=new IntersectionObserver(entries=>{
   let queued=false;
   for(const event of entries){if(!event.isIntersecting)continue;imageObserver.unobserve(event.target);queueMedia(event.target);queued=true}
   if(queued)pumpMedia();
  },{rootMargin:'320px'});
 }
 return imageObserver;
}
function queueMedia(img){
 if(pendingMedia.has(img)||window.__libraryMetadataTest)return;
 const viewer=img.classList.contains('page');
 if(state.current&&!viewer)return;
 const refId=img.dataset.media||img.dataset.cover||img.dataset.video||img.dataset.novel;
 const job={img,page:mediaRefs.get(refId),thumb:Boolean(img.dataset.video),novel:Boolean(img.dataset.novel),cover:Boolean(img.dataset.cover),cat:state.kind,viewer};
 pendingMedia.add(img);
 viewer?mediaQueue.unshift(job):mediaQueue.push(job);
}
function hydrateMedia(root=document){
 const observer=ensureImageObserver();
 root.querySelectorAll('img[data-media],img[data-cover],img[data-video],img[data-novel]').forEach(img=>{
  const viewer=img.classList.contains('page');
  if(viewer&&!img._viewerWired){
   img._viewerWired=true;
   img.fetchPriority='high';
   img.onload=()=>{if(state.single&&img.src!==placeholder){applySingleZoom();scheduleReaderPreload()}};
   if(img.complete&&img.naturalWidth&&state.single&&img.src!==placeholder){applySingleZoom();scheduleReaderPreload()}
  }
  const needsLoad=img.dataset.novel?(!img.classList.contains('ready')&&novelHasCover(mediaRefs.get(img.dataset.novel))):img.dataset.video?(!img.classList.contains('ready')&&!mediaRefs.get(img.dataset.video)?.thumbFailed):(img.src===placeholder);
  if(needsLoad){if(viewer&&state.single)queueMedia(img);else observer.observe(img)}
 });
 pumpMedia();
}
async function withThumbCaptureSlot(fn){
 while(thumbCaptureBusy)await new Promise(resolve=>thumbCaptureWaiters.push(resolve));
 thumbCaptureBusy=true;thumbWorking=true;
 try{return await fn()}finally{thumbCaptureBusy=false;thumbWorking=false;const next=thumbCaptureWaiters.shift();if(next)next()}
}
function pumpMedia(){
 for(let index=0;index<mediaQueue.length;){
  const job=mediaQueue[index];
  if(!job.img.isConnected||!job.page||(state.current&&!job.viewer)){mediaQueue.splice(index,1);pendingMedia.delete(job.img);continue}
  if(job.viewer?viewerMediaWorking>=2:mediaWorking>=6){index++;continue}
  mediaQueue.splice(index,1);
  job.viewer?viewerMediaWorking++:mediaWorking++;
  const task=job.thumb?loadThumb(job.page,job.cat):job.novel?loadNovelCover(job.page,job.cat):(job.cover?loadComicCover(job.page,job.cat):resolveFile(job.page).then(file=>rememberBlob(job.page,file)));
  task.then(url=>{if(!job.img.isConnected)return;job.img.src=url;if(job.thumb||job.novel)job.img.classList.add('ready')}).catch(error=>{
   if(error.name==='AbortError')return;
   if(job.novel){job.page.coverFailed=true;return}
   if(job.thumb){job.page.thumbFailed=true;job.page.thumbError=error.message;job.img.parentElement?.querySelector('.thumb-status')?.replaceChildren('無法擷取預覽')}
   else if(job.viewer&&job.img.isConnected)announce('圖片讀取失敗：'+job.page.name+'（'+error.message+'）');
  }).finally(()=>{pendingMedia.delete(job.img);job.viewer?viewerMediaWorking--:mediaWorking--;pumpMedia()});
 }
}
async function createCoverThumbnailBlob(file){
 const bitmap=await createImageBitmap(file,{resizeWidth:420,resizeQuality:'medium'});
 try{
  const w=bitmap.width,h=bitmap.height;
  if(!w||!h)return null;
  const maxH=Math.round(w*1.6),cropH=Math.min(h,maxH),sy=h>cropH?Math.floor((h-cropH)/2):0;
  let blob=null;
  if(typeof OffscreenCanvas!=='undefined'){
   const canvas=new OffscreenCanvas(w,cropH);
   canvas.getContext('2d').drawImage(bitmap,0,sy,w,cropH,0,0,w,cropH);
   try{blob=await canvas.convertToBlob({type:'image/webp',quality:.78})}catch{blob=await canvas.convertToBlob({type:'image/jpeg',quality:.78})}
  }else{
   const canvas=document.createElement('canvas');canvas.width=w;canvas.height=cropH;
   canvas.getContext('2d').drawImage(bitmap,0,sy,w,cropH,0,0,w,cropH);
   blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.78));
  }
  return blob;
 }finally{bitmap.close()}
}
async function loadComicCover(page,kind){
 if(page.coverThumbURL)return page.coverThumbURL;
 if(page.url)return page.url;
 const rootKey=libraries[kind].rootKey||'session';
 const hasMeta=page.size!=null&&page.mtime!=null;
 if(hasMeta){
  const fastKey='c|'+rootKey+'|'+page.path+'|'+page.size+'|'+page.mtime;
  const cached=await cacheGet('thumbs',fastKey);
  if(cached?.blob){const url=URL.createObjectURL(cached.blob);activeURLs.add(url);return keepThumb(page,url,'coverThumbURL')}
 }
 const file=await resolveFile(page);
 page.size=file.size;page.mtime=file.lastModified;
 const key='c|'+rootKey+'|'+page.path+'|'+file.size+'|'+file.lastModified;
 if(!hasMeta){
  const cached=await cacheGet('thumbs',key);
  if(cached?.blob){const url=URL.createObjectURL(cached.blob);activeURLs.add(url);return keepThumb(page,url,'coverThumbURL')}
 }
 const leaf=page.name||file.name||'';
 if(file.size>90000&&RASTER_COVER_RE.test(leaf)&&typeof createImageBitmap==='function'){
  try{
   const blob=await createCoverThumbnailBlob(file);
   if(blob){
    if(page.rootHandle)page.file=null;
    await cachePut('thumbs',key,{key,blob,time:Date.now()});
    trimThumbs();
    const url=URL.createObjectURL(blob);activeURLs.add(url);
    return keepThumb(page,url,'coverThumbURL');
   }
  }catch{}
 }
 return rememberBlob(page,file);
}
async function loadThumb(item,kind){
 if(item.thumbURL)return item.thumbURL;
 if(item.thumbFailed)throw Error(item.thumbError||'此編碼無法擷取封面');
 if(MPV_ONLY_RE.test(item.path||item.name||''))throw Error('此編碼由相容核心播放，略過預覽擷取');
 const rootKey=libraries[kind].rootKey||'session';
 const hasMeta=item.size!=null&&item.mtime!=null;
 if(hasMeta){
  const fastKey=rootKey+'|'+item.id+'|'+item.size+'|'+item.mtime;
  const cached=await cacheGet('thumbs',fastKey);
  if(cached?.blob){const url=URL.createObjectURL(cached.blob);activeURLs.add(url);return keepThumb(item,url)}
  if(cached?.failed)throw Error('此編碼無法擷取封面');
 }
 return withThumbCaptureSlot(async()=>{
  if(item.thumbURL)return item.thumbURL;
  if(state.current)throw new DOMException('觀看中暫停封面工作','AbortError');
  const file=await resolveFile(item);
  item.size=file.size;item.mtime=file.lastModified;
  const key=rootKey+'|'+item.id+'|'+file.size+'|'+file.lastModified;
  if(!hasMeta){
   const cached=await cacheGet('thumbs',key);
   if(cached?.blob){const url=URL.createObjectURL(cached.blob);activeURLs.add(url);return keepThumb(item,url)}
   if(cached?.failed)throw Error('此編碼無法擷取封面');
  }
  if(state.current)throw new DOMException('觀看中暫停封面工作','AbortError');
  const controller=new AbortController();thumbAbort=controller;
  try{
   const blob=await captureFrame(file,controller.signal);
   if(thumbAbort===controller)thumbAbort=null;
   libraries[kind].metrics.thumbnailReads=(libraries[kind].metrics.thumbnailReads||0)+1;
   await cachePut('thumbs',key,{key,blob,time:Date.now()});
   trimThumbs();
   const url=URL.createObjectURL(blob);activeURLs.add(url);
   return keepThumb(item,url);
  }catch(error){
   if(thumbAbort===controller)thumbAbort=null;
   if(error.name!=='AbortError'){await cachePut('thumbs',key,{key,failed:true,time:Date.now()})}
   throw error;
  }
 });
}
function captureFrame(file,signal){return new Promise((resolve,reject)=>{let settled=false,element=document.createElement('video'),url=URL.createObjectURL(file),timer;const finish=(error,blob)=>{if(settled)return;settled=true;clearTimeout(timer);signal.removeEventListener('abort',abort);element.pause();element.removeAttribute('src');element.load();URL.revokeObjectURL(url);error?reject(error):resolve(blob)};const abort=()=>finish(new DOMException('已取消封面工作','AbortError'));signal.addEventListener('abort',abort,{once:true});element.preload='metadata';element.muted=true;element.playsInline=true;element.onloadedmetadata=()=>{element.currentTime=Math.min(5,Math.max(.05,(element.duration||1)*.05))};element.onseeked=()=>{try{let canvas=document.createElement('canvas');canvas.width=360;canvas.height=Math.min(720,Math.max(1,Math.round(360*element.videoHeight/element.videoWidth)));let ctx=canvas.getContext('2d');ctx.drawImage(element,0,0,canvas.width,canvas.height);canvas.toBlob(blob=>blob?finish(null,blob):finish(Error('無法擷取封面')),'image/jpeg',.72)}catch(error){finish(error)}};element.onerror=()=>finish(Error('此編碼無法擷取封面'));timer=setTimeout(()=>finish(Error('封面讀取逾時')),12000);element.src=url;});}
function syncCatalogue(){const cat=activeCatalogue();state.items=cat.items;state.demo=cat.demo;state.loading=cat.loading;state.rootKey=cat.rootKey;$('rootName').textContent=cat.rootName;$('rootName').title=cat.rootPath||cat.rootName;$('stopScan').hidden=!cat.loading;if(cat.status){$('status').hidden=false;$('status').textContent=cat.status;$('status').classList.toggle('error',Boolean(cat.error))}else $('status').hidden=true;}
function saveKindSettings(){const cat=activeCatalogue();cat.settings={cover:state.cover,hideControls:state.hideControls,drawerWidth:state.drawerWidth,drawerSide:state.drawerSide||'right',sortMode:state.sortMode||'name-asc',...(state.kind==='comic'?{single:state.single,width:state.width,singleZoom:state.singleZoom,readSpeed:state.readSpeed}:state.kind==='novel'?{novel:{...(state.novelPrefs||{})}}:{step:state.step,speed:state.speed,autoplay:state.autoplay,volume:state.volume??1})};}
function settingsSnapshot(){saveKindSettings();return {comic:libraries.comic.settings,video:libraries.video.settings,novel:libraries.novel.settings}}
function activateKind(kind){saveKindSettings();stopViewer();state.kind=kind;let cat=activeCatalogue(),p=cat.settings;state.sortMode=p.sortMode||'name-asc';state.cover=p.cover??210;state.hideControls=p.hideControls??true;state.drawerWidth=p.drawerWidth??440;state.drawerSide=p.drawerSide||'right';if(kind==='comic'){state.single=p.single??true;state.width=p.width??700;state.singleZoom=p.singleZoom??1;state.readSpeed=p.readSpeed??90}else if(kind==='novel'){state.novelPrefs={...NOVEL_DEFAULTS,...(p.novel||{})}}else{state.volume=p.volume??1;state.step=p.step??5;state.speed=p.speed??1;state.autoplay=p.autoplay??true}state.filter=cat.filter||'all';state.query=cat.query||'';state.limit=80;state.offset=cat.offset||0;$('search').value=state.query;syncCatalogue();cat.waiters.splice(0).forEach(resolve=>resolve());render();if(!cat.loaded&&window.chrome?.webview)chrome.webview.postMessage({action:'restore-library',kind});persist();}
function stopScan(kind=state.kind){window.stopNativeScan?.(kind);let cat=libraries[kind];cat.token++;cat.waiters.splice(0).forEach(resolve=>resolve());cat.loading=false;cat.status='已停止背景掃描；已找到的項目仍可使用。';if(state.kind===kind){syncCatalogue();if($('viewer').hidden)render();else shelfDirty=true}}
async function activeScan(cat,token,descriptor){const folder=descriptor.directoryDone?.replace(/\/$/,'')||(descriptor.path||'').split('/').slice(0,-1).join('/');while(cat.token===token&&(cat.mutating||state.kind!==cat.kind||(state.current&&state.current.folder!==folder&&cat.freshFolders?.has(state.current.folder))))await new Promise(resolve=>cat.waiters.push(resolve));return cat.token===token}
function refreshCurrentBook(item){const current=state.current;if(current?.type!=='comic'||current.id!==item.id||current===item)return;const path=current.pages[state.page]?.path;state.current=item;pageRange=null;pageRangeBook=null;const index=item.pages.findIndex(page=>page.path===path);state.page=index>=0?index:Math.min(state.page,item.pages.length-1);cancelReaderPreload();renderPages();}
function sortBook(item){const page=state.current===item?item.pages[state.page]:null;item.pages.sort((a,b)=>nat.compare(a.name,b.name));if(page)state.page=item.pages.indexOf(page)}
function pruneCoverFolders(items){const parents=new Set();for(const item of items){let folder=item.folder;while(folder?.includes('/')){folder=folder.slice(0,folder.lastIndexOf('/'));parents.add(folder)}}return items.filter(item=>!(item.type==='comic'&&parents.has(item.folder)&&item.pages.length&&item.pages.every(page=>/^cover\.[^.]+$/i.test((page.name||page.entryName||'').split('/').pop()))))}
function cacheItem(item){
 if(item.type==='comic'){
  const first=item.pages[0],out={id:item.id,title:item.title,folder:item.folder,type:'comic',pages:item.pages.map(p=>p.entryName||p.name.split('/').pop())};
  if(first?.size!=null&&first?.mtime!=null){out.coverSize=first.size;out.coverMtime=first.mtime}
  return out;
 }
 const out={id:item.id,title:item.title,folder:item.folder,type:item.type,name:item.name||item.file?.name,path:item.path};
 if(item.size!=null&&item.mtime!=null){out.size=item.size;out.mtime=item.mtime}
 return out;
}
function restoreItems(cached,rootHandle,kind){
 return pruneCoverFolders(cached.items.map(item=>item.type==='comic'?prepareItem({
  ...item,
  pages:item.pages.map((name,idx)=>{
   const page={name,entryName:name,path:item.folder+'/'+name,rootHandle,rootKey:cached.rootKey,mediaKind:kind};
   if(idx===0&&item.coverSize!=null&&item.coverMtime!=null){page.size=item.coverSize;page.mtime=item.coverMtime}
   return page;
  })
 }):prepareItem({...item,rootHandle,rootKey:cached.rootKey,mediaKind:kind})));
}
async function importCatalogue(iterable,root,options={}){let kind=options.kind||state.kind,cat=libraries[kind];cat.token++;cat.waiters.splice(0).forEach(resolve=>resolve());const token=cat.token;if(state.kind===kind){stopViewer();clearMedia()}cat.loading=true;cat.loaded=true;cat.demo=false;cat.rootName=root;cat.rootPath=options.rootPath||'';if(cat.rootPath)window.noteRootPath?.(kind,cat.rootPath,root);cat.rootKey=options.rootKey||'';cat.metrics=freshMetrics();cat.freshFolders=new Set();cat.error=false;cat.removedPaths=[];cat.excludedFolders=options.excludedFolders||[];cat.status='正在背景掃描檔名，找到的項目會先顯示。';cat.items=[];indexCatalogue(cat);cat.filter='all';cat.query='';cat.offset=0;if(state.kind===kind){state.filter='all';state.query='';state.offset=0;$('search').value='';syncCatalogue();render()}
 let display=new Map(),live=new Map(),count=0,rejected=0,skipped=0,last=0,lastCheckpoint=-Infinity;
 try{if(cat.rootKey&&options.rootHandle){let old=await cacheGet('indexes',kind);if(cat.token!==token)return;if(old?.rootKey===cat.rootKey){cat.items=restoreItems(old,options.rootHandle,kind).filter(i=>!excludedItem(cat,i));indexCatalogue(cat);display=new Map(cat.items.map(i=>[i.id,i]));cat.metrics.cacheUsed=true;cat.metrics.firstItemsMs=performance.now()-cat.metrics.started;if(state.kind===kind){cat.status='先顯示上次的清單，背景檢查更新。';syncCatalogue();render()}}}
 function flush(force=false){
  if(cat.token!==token)return;
  let now=performance.now();
  if(!force&&now-last<220)return;
  last=now;
  let next=pruneCoverFolders([...display.values()]).filter(i=>!excludedItem(cat,i));
  if(force)next.sort((a,b)=>nat.compare(a._sortKey||(a.folder+'/'+a.title),b._sortKey||(b.folder+'/'+b.title)));
  cat.items=next;
  indexCatalogue(cat);
  cat.metrics.names=count;
  if(cat.rootKey&&cat.items.length&&now-lastCheckpoint>15000){lastCheckpoint=now;cachePut('indexes',kind,{rootKey:cat.rootKey,rootName:root,time:Date.now(),partial:true,items:cat.items.map(cacheItem)})}
  if(cat.items.length&&cat.metrics.firstItemsMs===null)cat.metrics.firstItemsMs=now-cat.metrics.started;
  cat.status=`背景掃描檔名：已找到 ${cat.items.length.toLocaleString()} ${KIND_TEXT[kind].items}（${count.toLocaleString()} 個檔名）。可以先開啟觀看。`;
  if(state.kind===kind){
   syncCatalogue();
   if($('viewer').hidden)render();
   else{shelfDirty=true;foldersDirty=true;if(state.current)updatePageLabel()}
  }
 }
 for await(const descriptor of iterable){
  if(!await activeScan(cat,token,descriptor))return;
  if(descriptor.directoryDone){
   let folder=descriptor.directoryDone.replace(/\/$/,'');
   let item=live.get('comic/'+folder);
   if(item){sortBook(item);refreshCurrentBook(item)}
   cat.freshFolders.add(folder);
   flush(false);
   continue;
  }
  if(descriptor.scanError){skipped++;(cat.metrics.scanErrors??=[]).push({path:descriptor.scanError,message:descriptor.scanErrorMessage||''});continue}
  let file=descriptor.file,name=descriptor.path||descriptor.name||file?.name;if(!name)continue;
  const leaf=descriptor.name||file?.name||name.split('/').pop();count++;
  let folder=name.includes('/')?name.slice(0,name.lastIndexOf('/')):'圖片';
  let lazy={...descriptor,name:leaf,path:name,rootKey:cat.rootKey,mediaKind:kind};
  if(kind==='comic'&&isImage(leaf)){
   const id='comic/'+folder;let item=live.get(id);
   if(!item){item=prepareItem({id,title:folder.split('/').pop(),folder,type:'comic',pages:[]});live.set(id,item);display.set(id,item)}
   item.pages.push(lazy);
  }else if(kind==='video'&&isVideo(leaf)){
   const id='video/'+name;let item=prepareItem({...lazy,id,title:leaf.replace(/\.[^.]+$/,''),folder,type:'video'});
   live.set(id,item);display.set(id,item);
  }else if(kind==='novel'&&isNovel(leaf)){
   const id='novel/'+name;let item=prepareItem({...lazy,id,title:leaf.replace(/\.[^.]+$/,''),folder,type:'novel'});
   live.set(id,item);display.set(id,item);
  }else rejected++;
  if(count===1||count%250===0){flush(count===1);await new Promise(resolve=>setTimeout(resolve,0))}
 }
 if(cat.token!==token)return;
 for(const item of live.values())if(item.pages){sortBook(item);refreshCurrentBook(item)}
 display=live;flush(true);cat.loading=false;cat.metrics.done=true;cat.metrics.totalMs=performance.now()-cat.metrics.started;
 cat.status=`${cat.items.length.toLocaleString()} ${KIND_TEXT[kind].items}；清單已完成${skipped?'，有 '+skipped+' 個資料夾無法讀取':''}。`;
 if(!cat.items.length)cat.status=kind==='comic'?'這個資料夾沒有支援的圖片。':kind==='novel'?'這個資料夾沒有支援的小說（TXT、Word .docx、EPUB）。':'這個資料夾沒有支援的影片。';
 if(state.kind===kind){syncCatalogue();if($('viewer').hidden)render();else{shelfDirty=true;foldersDirty=true}}
 if(cat.rootKey)await cachePut('indexes',kind,{rootKey:cat.rootKey,rootName:root,time:Date.now(),items:cat.items.map(cacheItem)});
 cat.metrics.cacheSaved=true;
 }catch(error){if(cat.token!==token)return;window.stopNativeScan?.(kind);cat.loading=false;cat.error=true;cat.status='部分資料讀取失敗：'+error.message+'；已找到的項目仍可使用。';if(state.kind===kind){syncCatalogue();if($('viewer').hidden)render();else shelfDirty=true}}}
async function* discoverHandle(handle,prefix='',excluded=[]){if(excluded.some(path=>relativeWithin(prefix.replace(/\/$/,''),path)))return;let children=[];try{for await(const [name,entry]of handle.entries()){if(entry.kind==='directory')children.push([name,entry]);else yield{name,path:prefix+name,parentHandle:handle,entryName:name}}yield{directoryDone:prefix};children.sort((a,b)=>nat.compare(a[0],b[0]));for(const [name,entry]of children)yield*discoverHandle(entry,prefix+name+'/',excluded)}catch(error){yield{scanError:prefix,scanErrorMessage:error.message}}}

function drawerItems(){
 let kind=state.current?.type||state.kind,cat=libraries[kind],query=$('folderSearch').value.trim().toLocaleLowerCase(),scope=$('folderScope').value;
 const sorted=getSortedCatalogueItems(cat,state.sortMode);
 if(!scope&&!query)return sorted;
 return sorted.filter(i=>(!scope||i.folder===scope||i.folder.startsWith(scope+'/'))&&(!query||(i._search||(i.folder+'/'+i.title).toLocaleLowerCase()).includes(query)));
}
function renderFolderNavigator(){
 let kind=state.current?.type||state.kind,cat=libraries[kind],scope=$('folderScope').value;
 foldersDirty=false;
 const scopeSig=kind+':'+cat.version;
 if(cat._scopeSig!==scopeSig){
  cat._scopeSig=scopeSig;
  const folders=[...new Set(cat.items.map(i=>{let parts=i.folder.split('/');return parts.length>1?parts.slice(0,2).join('/'):parts[0]}))].sort(nat.compare);
  cat._scopeFolders=folders;
  $('folderScope').innerHTML='<option value="">全部資料夾</option>'+folders.map(p=>`<option value="${escapeHTML(p)}">${escapeHTML(p.split('/').slice(1).join('/')||p)}</option>`).join('');
  $('folderScope').value=folders.includes(scope)?scope:'';
 }
 $('folderRoot').textContent=cat.rootPath||cat.rootName;$('folderRoot').title=cat.rootPath||cat.rootName;
 let items=drawerItems();
 $('folderList').innerHTML=items.slice(0,folderLimit).map(i=>{const disp=folderDisplay(i);return `<button class="folder-item ${i.id===state.current?.id?'active':''}" data-open="${escapeHTML(i.id)}" title="${escapeHTML(i.folder+'/'+i.title)}">${icon(kind==='comic'?'book':kind==='novel'?'text':'film')}<span><strong>${escapeHTML(disp.title)}</strong><small>${escapeHTML(disp.detail)}</small></span>${i.pages?`<em aria-label="${i.pages.length} 頁">${i.pages.length}<span>頁</span></em>`:''}</button>`}).join('');
 $('folderCount').textContent=`${items.length.toLocaleString()} ${KIND_TEXT[kind].unit}`;
 $('moreFolders').hidden=items.length<=folderLimit;
 applyDrawerPosition();pressables($('drawer'));
}
function applyDrawerPosition(){const drawer=$('drawer');drawer.classList.toggle('drawer-left',state.drawerSide==='left');$('drawerSide').value=state.drawerSide||'right';drawer.style.setProperty('--drawer-width',state.drawerWidth+'px')}
function applySingleZoom(){if(!state.single||state.current?.type!=='comic')return;const stage=$('stage'),img=stage.querySelector('.page'),frame=stage.querySelector('.page-frame');if(!img||!frame||!img.naturalWidth)return;const styles=getComputedStyle(stage),width=stage.offsetWidth-parseFloat(styles.paddingLeft)-parseFloat(styles.paddingRight)-parseFloat(styles.borderLeftWidth)-parseFloat(styles.borderRightWidth),height=stage.offsetHeight-parseFloat(styles.paddingTop)-parseFloat(styles.paddingBottom)-parseFloat(styles.borderTopWidth)-parseFloat(styles.borderBottomWidth);let fit=Math.min(width/img.naturalWidth,height/img.naturalHeight),z=state.singleZoom||1,w=img.naturalWidth*fit*z,h=img.naturalHeight*fit*z;img.style.width=w+'px';img.style.height=h+'px';frame.style.width=Math.max(width,w)+'px';frame.style.height=Math.max(height,h)+'px';syncReaderSize();}
function initLibraryFeatures(){let previous={};try{previous=JSON.parse(localStorage.getItem('player-settings-v2')||'{}')}catch{}libraries.comic.settings=previous.comic||{};libraries.video.settings=previous.video||{};libraries.novel.settings=previous.novel||{};const cat=activeCatalogue();cat.items=state.items;indexCatalogue(cat);cat.demo=state.demo;cat.loaded=state.demo;cat.rootName='示範書庫';state.drawerWidth=libraries.comic.settings.drawerWidth||440;state.singleZoom=libraries.comic.settings.singleZoom||1;Object.assign(state,libraries.comic.settings);render();
 $('drawerSide').onchange=e=>{state.drawerSide=e.target.value;applyDrawerPosition();persist()};applyDrawerPosition();
 let folderSearchTimer=0;
 $('stopScan').onclick=()=>stopScan();
 $('folderSearch').oninput=()=>{clearTimeout(folderSearchTimer);folderSearchTimer=setTimeout(()=>{folderLimit=80;renderFolderNavigator()},120)};
 $('folderScope').onchange=()=>{folderLimit=80;renderFolderNavigator()};
 $('moreFolders').onclick=()=>{folderLimit+=80;renderFolderNavigator()};
 const resize=$('drawerResize');let drag=null,drawerResizeFrame=0;
 resize.onpointerdown=e=>{drag={x:e.clientX,width:$('drawer').getBoundingClientRect().width};resize.setPointerCapture(e.pointerId);e.preventDefault()};
 resize.onpointermove=e=>{if(!drag)return;const nextW=Math.max(280,Math.min(innerWidth-16,1000,drag.width+(e.clientX-drag.x)*(state.drawerSide==='left'?1:-1)));state.drawerWidth=nextW;if(!drawerResizeFrame)drawerResizeFrame=requestAnimationFrame(()=>{drawerResizeFrame=0;$('drawer').style.setProperty('--drawer-width',state.drawerWidth+'px')})};
 resize.onpointerup=()=>{drag=null;persist()};resize.onpointercancel=()=>{drag=null;persist()};
 resize.onkeydown=e=>{if(!['ArrowLeft','ArrowRight'].includes(e.code))return;e.preventDefault();e.stopPropagation();state.drawerWidth=Math.max(280,Math.min(innerWidth-16,1000,state.drawerWidth+(e.code==='ArrowLeft'?40:-40)*(state.drawerSide==='left'?-1:1)));$('drawer').style.setProperty('--drawer-width',state.drawerWidth+'px');persist()};
 let stageResizeFrame=0;
 new ResizeObserver(()=>{if(!state.single||stageResizeFrame)return;stageResizeFrame=requestAnimationFrame(()=>{stageResizeFrame=0;if(state.single)applySingleZoom()})}).observe($('stage'));
 $('openPath').onclick=()=>{$('pathDialog').showModal();$('pathInput').value=activeCatalogue().rootPath||'';$('pathInput').focus()};$('pathForm').onsubmit=e=>{e.preventDefault();let path=$('pathInput').value.trim();if(!path)return;if(window.chrome?.webview){chrome.webview.postMessage({action:'open-path',kind:state.kind,path});$('pathDialog').close()}else announce('直接路徑請使用EXE；HTML版本請選擇資料夾。')};$('closePath').onclick=()=>$('pathDialog').close();
 window.previewAPI.metrics=()=>Object.fromEntries(Object.entries(libraries).map(([k,v])=>[k,{...v.metrics,items:v.items.length,loading:v.loading,rootKey:v.rootKey}]));window.previewAPI.stopScan=stopScan;
}

let pageRange=null,pageWindowBusy=false,pageRangeBook=null;
function makePageNode(item,index){
 const page=item.pages[index];page.ownerId=item.id;
 const tpl=document.createElement('template');
 tpl.innerHTML=picture(page,'第 '+(index+1)+' 頁','page').replace('data-media=',`data-page="${index}" data-media=`);
 return tpl.content.firstElementChild;
}
function makeEdgeNode(action,label){
 const div=document.createElement('div');div.className='page-block-edge';div.dataset.edgeBlock=action;
 const btn=document.createElement('button');btn.dataset.action=action;btn.textContent=label;
 div.append(btn);return div;
}
function renderContinuousBlock(start,end,anchor=null){
 const item=state.current;if(!item||item.type!=='comic')return;
 pageWindowBusy=true;
 const stage=$('stage');
 const canPatch=pageRange&&pageRangeBook===item&&stage.querySelector('[data-page]')&&start<pageRange.end&&end>pageRange.start;
 if(canPatch){
  const oldStart=pageRange.start,oldEnd=pageRange.end;
  const anchorEl=anchor?stage.querySelector(`[data-page="${anchor.index}"]`):null;
  const beforeTop=anchorEl?anchorEl.getBoundingClientRect().top:null;
  // Remove out-of-window pages without disturbing mounted overlapping images.
  stage.querySelectorAll('[data-page]').forEach(el=>{const idx=Number(el.dataset.page);if(idx<start||idx>=end)el.remove()});
  stage.querySelectorAll('[data-edge-block]').forEach(el=>el.remove());
  if(start<oldStart){
   const frag=document.createDocumentFragment();
   for(let index=start;index<oldStart;index++)frag.append(makePageNode(item,index));
   stage.insertBefore(frag,stage.firstElementChild);
  }
  if(end>oldEnd){
   const frag=document.createDocumentFragment();
   for(let index=oldEnd;index<end;index++)frag.append(makePageNode(item,index));
   stage.append(frag);
  }
  if(start>0)stage.insertBefore(makeEdgeNode('previous-block','載入前段頁面'),stage.firstElementChild);
  if(end<item.pages.length)stage.append(makeEdgeNode('next-block','載入後段頁面'));
  pageRange={start,end};pageRangeBook=item;
  hydrateMedia(stage);pressables(stage);
  if(anchorEl&&beforeTop!==null&&anchorEl.isConnected){
   const delta=anchorEl.getBoundingClientRect().top-beforeTop;
   if(Math.abs(delta)>.5)stage.scrollTop+=delta;
  }
  requestAnimationFrame(()=>{pageWindowBusy=false});
  return;
 }
 pageRange={start,end};pageRangeBook=item;
 let html=start>0?'<div class="page-block-edge" data-edge-block="previous-block"><button data-action="previous-block">載入前段頁面</button></div>':'';
 for(let index=start;index<end;index++){const page=item.pages[index];page.ownerId=item.id;html+=picture(page,'第 '+(index+1)+' 頁','page').replace('data-media=',`data-page="${index}" data-media=`)}
 if(end<item.pages.length)html+='<div class="page-block-edge" data-edge-block="next-block"><button data-action="next-block">載入後段頁面</button></div>';
 stage.innerHTML=html;hydrateMedia(stage);pressables(stage);
 if(anchor){const target=stage.querySelector(`[data-page="${anchor.index}"]`);if(target)stage.scrollTop=target.offsetTop-stage.offsetTop-anchor.top}
 requestAnimationFrame(()=>{pageWindowBusy=false});
}
function shiftPageBlock(direction){
 if(!pageRange||state.current?.type!=='comic')return;
 const stage=$('stage'),stageTop=stage.getBoundingClientRect().top;
 let visible=null;
 for(const el of stage.children){if(el.dataset.page!==undefined&&el.getBoundingClientRect().bottom>stageTop+80){visible=el;break}}
 const anchor=visible?{index:Number(visible.dataset.page),top:visible.getBoundingClientRect().top-stageTop}:null;
 let {start,end}=pageRange;
 if(direction>0){end=Math.min(state.current.pages.length,end+24);if(end-start>80)start=end-80}
 else{start=Math.max(0,start-24);if(end-start>80)end=start+80}
 renderContinuousBlock(start,end,anchor);
}
function managePageWindow(){if(pageWindowBusy)return true;if(!pageRange||state.single)return false;const stage=$('stage');if(stage.scrollTop+stage.clientHeight>stage.scrollHeight-320&&pageRange.end<state.current.pages.length){shiftPageBlock(1);return true}if(stage.scrollTop<100&&pageRange.start>0){shiftPageBlock(-1);return true}return false}

// Preserve live cover buttons and decoded images across background catalogue updates.
let shelfPointerHeld=false,shelfRenderDeferred=false;
function syncShelfCards(container,markup,items=null){
 if(items){
  // Fast incremental sync when scrolling virtual shelf: skip <template> for already mounted cards!
  const old=new Map();
  for(const child of container.children)old.set(child.dataset.cardKey||child.dataset.open,child);
  const template=document.createElement('template');
  let cursor=container.firstElementChild;
  for(const item of items){
   let node=old.get(item.id);
   if(node){
    old.delete(item.id);
    const art=node.querySelector('.cover-wrap'),img=art?.querySelector('img');
    const coverPage=item.type==='comic'?item.pages[0]:item;
    if(coverPage&&!coverPage.mediaId)coverPage.mediaId='media'+(++mediaSerial);
    if(coverPage)mediaRefs.set(coverPage.mediaId,coverPage);
    if(art&&coverPage&&(img?.dataset.cover||img?.dataset.media||img?.dataset.video||img?.dataset.novel)!==coverPage.mediaId){
     template.innerHTML=bookCard(item);
     const fresh=template.content.firstElementChild;
     const freshArt=fresh?.querySelector('.cover-wrap');
     if(freshArt)art.replaceChildren(...freshArt.childNodes);
    }
    const meta=node.querySelector('.book-meta');
    if(meta){
     const disp=folderDisplay(item);
     const expected=item.type==='novel'?novelCardMeta(item):(item.type==='comic'?(disp.title!==item.title?disp.title+' · ':'')+item.pages.length+' 頁':item.folder)+(state.progress[item.id]?' · 已有進度':'');
     if(meta.textContent!==expected)meta.textContent=expected;
    }
   }else{
    template.innerHTML=bookCard(item);
    node=template.content.firstElementChild;
   }
   if(node!==cursor)container.insertBefore(node,cursor);
   cursor=node.nextElementSibling;
  }
  for(const node of old.values())node.remove();
  return;
 }
 const template=document.createElement('template');template.innerHTML=markup;const old=new Map([...container.children].map(node=>[node.dataset.cardKey||node.dataset.open,node]));let cursor=container.firstElementChild;for(const fresh of [...template.content.children]){let node=old.get(fresh.dataset.cardKey||fresh.dataset.open);if(node){old.delete(fresh.dataset.cardKey||fresh.dataset.open);const oldButton=node.matches('[data-open]')?node:node.querySelector('[data-open]'),newButton=fresh.matches('[data-open]')?fresh:fresh.querySelector('[data-open]');if(oldButton&&newButton){if(newButton.hasAttribute('aria-label'))oldButton.setAttribute('aria-label',newButton.getAttribute('aria-label'));else oldButton.removeAttribute('aria-label')}const oldArt=node.querySelector('.cover-wrap,.resume-art'),newArt=fresh.querySelector('.cover-wrap,.resume-art'),oldImage=oldArt?.querySelector('img'),newImage=newArt?.querySelector('img');if(oldArt&&newArt&&((oldImage?.dataset.media||oldImage?.dataset.cover||oldImage?.dataset.video||oldImage?.dataset.novel)!==(newImage?.dataset.media||newImage?.dataset.cover||newImage?.dataset.video||newImage?.dataset.novel)))oldArt.replaceChildren(...newArt.childNodes);for(const selector of ['.book-title','.book-meta','.resume-copy strong','.resume-copy>.muted','.resume-copy .meta']){const target=node.querySelector(selector),source=fresh.querySelector(selector);if(target&&source&&target.innerHTML!==source.innerHTML)target.innerHTML=source.innerHTML}const progress=node.querySelector('.progress>span'),sourceProgress=fresh.querySelector('.progress>span');if(progress&&sourceProgress)progress.style.width=sourceProgress.style.width}else node=fresh;if(node!==cursor)container.insertBefore(node,cursor);cursor=node.nextElementSibling}for(const node of old.values())node.remove()}
document.addEventListener('pointerdown',e=>{if(e.button===0&&e.target.closest('#grid [data-open],#resumeGrid [data-open]'))shelfPointerHeld=true},true);
function releaseShelfPointer(){if(!shelfPointerHeld)return;setTimeout(()=>{shelfPointerHeld=false;if(shelfRenderDeferred){shelfRenderDeferred=false;render()}},0)}
window.addEventListener('pointerup',releaseShelfPointer);window.addEventListener('pointercancel',releaseShelfPointer);window.addEventListener('blur',releaseShelfPointer);

function computeFolderDisplay(item){
 if(item.type!=='comic'||!GENERIC_CHAPTER_RE.test(item.title.trim()))return{title:item.title,detail:item.folder};
 const parts=item.folder.split('/');parts.pop();
 while(parts.length&&GENERIC_CHAPTER_RE.test(parts[parts.length-1].trim()))parts.pop();
 return{title:parts.pop()||item.title,detail:item.title+' · '+item.folder};
}
function folderDisplay(item){
 if(!item)return{title:'',detail:''};
 if(item._display&&item._displayTitle===item.title&&item._displayFolder===item.folder)return item._display;
 const disp=computeFolderDisplay(item);
 item._display=disp;item._displayTitle=item.title;item._displayFolder=item.folder;
 return disp;
}
let readerPreloadTimer=null,readerPreloadToken=0,readerPreloadImage=null;
function cancelReaderPreload(){clearTimeout(readerPreloadTimer);readerPreloadToken++;if(readerPreloadImage){readerPreloadImage.removeAttribute('src');readerPreloadImage=null}}
async function preloadSinglePage(item,targetIndex,token){
 const page=item.pages[targetIndex];
 if(!page||page.url)return;
 page.ownerId=item.id;
 const file=await resolveFile(page);
 if(token!==readerPreloadToken||state.current!==item)return;
 const image=new Image();image.decoding='async';image.fetchPriority='low';readerPreloadImage=image;
 image.src=rememberBlob(page,file);
 await image.decode();
 if(token===readerPreloadToken){const metrics=activeCatalogue().metrics;metrics.preloadedPages=(metrics.preloadedPages||0)+1}
}
function scheduleReaderPreload(){
 clearTimeout(readerPreloadTimer);
 const item=state.current,index=state.page;
 if(!state.single||item?.type!=='comic')return;
 const hasNext=Boolean(item.pages[index+1]),hasPrev=index>0&&!item.pages[index-1]?.url;
 if(!hasNext&&!hasPrev)return;
 const token=++readerPreloadToken;
 readerPreloadTimer=setTimeout(async()=>{
  try{
   if(state.current!==item||state.page!==index)return;
   if(hasNext)await preloadSinglePage(item,index+1,token);
   if(token===readerPreloadToken&&state.current===item&&state.page===index&&hasPrev)await preloadSinglePage(item,index-1,token);
  }catch{}
 },30);
}

function relativeWithin(path,parent){path=(path||'').replace(/\/$/,'').toLocaleLowerCase();parent=(parent||'').replace(/\/$/,'').toLocaleLowerCase();return path===parent||path.startsWith(parent+'/')}
function excludedItem(cat,item){const path=item.type==='comic'?item.folder:item.path;return(cat.excludedFolders||[]).some(parent=>relativeWithin(path,parent))||(cat.removedPaths||[]).some(entry=>entry.directory?relativeWithin(path,entry.path):path===entry.path)}

function compareLibraryItems(a,b,mode=state.sortMode||'name-asc'){
 const byName=()=>nat.compare(folderDisplay(a).title,folderDisplay(b).title)||nat.compare(a._sortKey||(a.folder+'/'+a.title),b._sortKey||(b.folder+'/'+b.title))||nat.compare(a.id,b.id);
 if(mode==='name-desc')return-byName();
 if(mode==='favorites-first'){const difference=Number(isFavorite(b))-Number(isFavorite(a));if(difference)return difference}
 if(mode==='pages-desc'||mode==='pages-asc'){const difference=(a.pages?.length||0)-(b.pages?.length||0);if(difference)return mode==='pages-desc'?-difference:difference}
 return byName();
}
function getSortedCatalogueItems(cat,mode=state.sortMode||'name-asc'){
 const favVer=mode==='favorites-first'?favoriteVersion:0;
 const key=cat.version+':'+mode+':'+favVer;
 if(cat._sortCache&&cat._sortCache.key===key)return cat._sortCache.list;
 const list=[...cat.items].sort((a,b)=>compareLibraryItems(a,b,mode));
 cat._sortCache={key,list};
 return list;
}
function orderedLibraryItems(items,mode=state.sortMode||'name-asc'){
 for(const cat of Object.values(libraries))if(cat.items===items)return getSortedCatalogueItems(cat,mode);
 return [...items].sort((a,b)=>compareLibraryItems(a,b,mode));
}
function syncShelfSort(){const allowed=['name-asc','name-desc','favorites-first',...(state.kind==='comic'?['pages-desc','pages-asc']:[])];if(!allowed.includes(state.sortMode))state.sortMode='name-asc';$('shelfSort').querySelectorAll('[data-comic-sort]').forEach(option=>{option.hidden=state.kind!=='comic';option.disabled=state.kind!=='comic'});$('shelfSort').value=state.sortMode}
