// Large libraries: filename discovery, independent catalogues, and on-demand media IO.
function catalogue(kind){return {kind,items:[],byId:new Map(),version:0,rootName:kind==='comic'?'我的書庫':kind==='novel'?'我的小說':'我的片庫',rootPath:'',rootKey:'',loaded:false,demo:false,loading:false,token:0,waiters:[],metrics:{},settings:{},_sortCache:null,_scopeVersion:-1}}
const libraries={comic:catalogue('comic'),video:catalogue('video'),novel:catalogue('novel')};
let mediaSerial=0,mediaRefs=new Map(),imageObserver=null,mediaQueue=[],mediaWorking=0,thumbWorking=false,thumbCaptureBusy=0,thumbCaptureWaiters=[],thumbWritesSinceTrim=0,thumbAborts=new Set(),folderLimit=80,dbPromise=null,shelfDirty=false,foldersDirty=false,progressVersion=0;
const placeholder='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="3" height="4"><rect width="3" height="4" fill="#27272b"/></svg>');
const MPV_ONLY_RE=/\.(avi|mkv|ts|m2ts|mts|wmv|flv|vob|mpg|mpeg)$/i;
const RASTER_COVER_RE=/\.(jpe?g|png|webp|avif|bmp)$/i;
const GENERIC_CHAPTER_RE=/^(?:第\s*[0-9０-９〇零一二三四五六七八九十百千兩两]+\s*[話话回章卷集部]|(?:chapter|ch|episode|ep|vol|volume)[ ._-]*\d+)$/i;
const blobLRU=new Map(),thumbLRU=new Map();
// Spinning disks lose far more to seeking than they gain from parallel reads.
function ioSlots(rotational,solid,kind=state.kind){return libraries[kind].rotational===false?solid:rotational}
const THUMB_LIMIT=12000,THUMB_MEMORY=4000;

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
 while(thumbLRU.size>THUMB_MEMORY){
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
async function cacheDelete(store,key){const d=await db();if(d)await new Promise(resolve=>{try{const t=d.transaction(store,'readwrite');t.objectStore(store).delete(key);t.oncomplete=t.onerror=t.onabort=resolve}catch{resolve()}})}
async function cachePut(store,key,value){let d=await db();if(!d)return;await new Promise(resolve=>{try{let t=d.transaction(store,'readwrite');if(store==='thumbs')t.objectStore(store).put(value);else t.objectStore(store).put(value,key);t.oncomplete=t.onerror=t.onabort=resolve}catch{resolve()}})}
async function trimThumbs(force=false){if(!force&&++thumbWritesSinceTrim<200)return;thumbWritesSinceTrim=0;let d=await db();if(!d)return;let t=d.transaction('thumbs','readwrite'),s=t.objectStore('thumbs'),count=s.count();count.onsuccess=()=>{let remove=count.result-THUMB_LIMIT;if(remove<=200)return;let cursor=s.index('time').openCursor();cursor.onsuccess=()=>{let c=cursor.result;if(c&&remove-->0){c.delete();c.continue()}}}}
function isProtectedBlob(page){
 if(!state.current)return false;
 if(page===state.current)return true;
 if(state.current.type==='comic'&&page.ownerId===state.current.id){
  const pages=state.current.pages;
  if(state.single){
   for(let i=Math.max(0,state.page-6);i<=Math.min(pages.length-1,state.page+9);i++)if(pages[i]===page)return true;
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
 const src=isCover?(page.coverThumbURL||!page.coverBroken&&page.url||placeholder):(page.url||placeholder);
 const attr=isCover?`data-cover="${page.mediaId}"`:`data-media="${page.mediaId}"`;
 return `<img class="${classes}" ${attr} src="${src}" alt="${escapeHTML(alt)}" decoding="async">`;
}
function videoPlace(item){return item.folder+(state.progress[item.id]?' · 已有進度':'')}
function videoMeta(item){const place=escapeHTML(videoPlace(item));return `<span class="book-place" title="${place}">${place}</span><span class="video-length">${videoLengthText(item)}</span>`}
function videoCover(item){if(!item.mediaId)item.mediaId='media'+(++mediaSerial);mediaRefs.set(item.mediaId,item);return `<span class="video-placeholder">${icon('film')}<span class="thumb-status">${item.thumbFailed?'無法擷取預覽':'預覽依需要載入'}</span><span>${escapeHTML((item.name||item.file?.name||'VIDEO').split('.').pop().toUpperCase())}</span></span><img class="video-thumb ${item.thumbURL?'ready':''}" data-video="${item.mediaId}" src="${item.thumbURL||placeholder}" alt="" decoding="async">`}
function abortThumbs(){window.cancelNativeThumbs?.();for(const controller of thumbAborts)controller.abort();thumbAborts.clear();}
function clearMedia(){
 abortThumbs();emptyReaderPool();shelfWarmToken++;mediaQueue=[];mediaRefs.clear();imageObserver?.disconnect();imageObserver=null;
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
 for(const kind of Object.keys(warmedLibraries)){delete warmedLibraries[kind];delete firstScreens[kind]}
}
const pendingMedia=new WeakSet();
function ensureImageObserver(){
 if(!imageObserver){
  imageObserver=new IntersectionObserver(entries=>{
   let queued=false;
   for(const event of entries){if(!event.isIntersecting)continue;imageObserver.unobserve(event.target);queueMedia(event.target);queued=true}
   if(queued)pumpMedia();
  },{rootMargin:'150% 0px'});
 }
 return imageObserver;
}
function queueMedia(img){
 if(pendingMedia.has(img)||window.__libraryMetadataTest)return;
 if(state.current)return;
 const refId=img.dataset.media||img.dataset.cover||img.dataset.video||img.dataset.novel;
 const job={img,page:mediaRefs.get(refId),thumb:Boolean(img.dataset.video),novel:Boolean(img.dataset.novel),cover:Boolean(img.dataset.cover),cat:state.kind};
 // Prepared in advance: nothing to wait for.
 const ready=job.thumb?job.page?.thumbURL:job.cover?job.page?.coverThumbURL:null;
 if(ready){img.src=ready;if(job.thumb)img.classList.add('ready');return}
 pendingMedia.add(img);
 mediaQueue.push(job);
 peekThumb(job);
}
// Covers that are already in the cache never wait behind covers that need the media disk.
async function peekThumb(job){
 const page=job.page,cat=libraries[job.cat],field=job.cover?'coverThumbURL':'thumbURL';
 const key=!page||!(job.thumb||job.cover)||page[field]?null:page.size==null||page.mtime==null?null:job.cover?'c|'+(cat.rootKey||'session')+'|'+page.path+'|'+page.size+'|'+page.mtime:thumbKeyOf(page,page,cat);
 const cached=key&&await cacheGet('thumbs',key);
 job.checked=true;
 if(!mediaQueue.includes(job))return;
 if(cached?.blob&&job.img.isConnected){
  if(!page[field]){const url=URL.createObjectURL(cached.blob);activeURLs.add(url);keepThumb(page,url,field)}
  job.img.src=page[field];if(job.thumb)job.img.classList.add('ready');
  mediaQueue.splice(mediaQueue.indexOf(job),1);pendingMedia.delete(job.img);
 }
 if(key)pumpMedia();
}
function hydrateMedia(root=document){
 const observer=ensureImageObserver();
 root.querySelectorAll('img[data-media],img[data-cover],img[data-video],img[data-novel]').forEach(img=>{
  if(img.classList.contains('page'))return;
  const needsLoad=img.dataset.novel?(!img.classList.contains('ready')&&novelHasCover(mediaRefs.get(img.dataset.novel))):img.dataset.video?(!img.classList.contains('ready')&&!mediaRefs.get(img.dataset.video)?.thumbFailed):(img.src===placeholder&&!mediaRefs.get(img.dataset.cover||img.dataset.media)?.coverFailed);
  if(needsLoad)observer.observe(img);
 });
 pumpMedia();
}
async function withThumbCaptureSlot(fn,item){
 while(thumbCaptureBusy>=ioSlots(2,4,'video'))await new Promise(resolve=>thumbCaptureWaiters.push({resolve,item}));
 thumbCaptureBusy++;thumbWorking=true;
 try{return await fn()}finally{
  thumbCaptureBusy--;thumbWorking=thumbCaptureBusy>0;
  // Those that are still being looked at go before those that have scrolled by.
  const seen=new Set();for(const job of mediaFlying)if(!job.gone&&job.img.isConnected)seen.add(job.page);
  thumbCaptureWaiters.splice(Math.max(0,thumbCaptureWaiters.findIndex(one=>seen.has(one.item))),1)[0]?.resolve();
 }
}
// Covers already asked for. When the shelf moves on, those on screen now overtake the others, and those
// that have gone by are still made, but last and without holding up anything else.
const mediaFlying=new Set(),FOCUS_STILL=800;let focusTimer=0,focusStill=0,focusSent='';
const mediaBusy=()=>{let n=mediaWorking;for(const job of mediaFlying)if(job.gone||!job.img.isConnected)n--;return n};
function focusCovers(){
 if(focusTimer||!window.nativeVideoFocus||!mediaFlying.size)return;
 focusTimer=setTimeout(()=>{
  focusTimer=0;const ranks=new Map(),tall=innerHeight,still=performance.now()-shelfScrolledAt,moving=still<FOCUS_STILL;let freed=false;
  for(const job of mediaFlying){
   const box=job.img.isConnected&&job.img.getBoundingClientRect(),shown=box&&box.height&&box.bottom>0&&box.top<tall;
   // How far it is from the edge it comes in at, in screens. On the move, what has just come in or is about
   // to stays in view the longest, so it is worth more than what is leaving.
   const deep=!box||!box.height?9:scrollSense>0?(tall-(box.top+box.bottom)/2)/tall:(box.top+box.bottom)/2/tall;
   const rank=moving?deep>-.5&&deep<.55?0:shown||deep>-1.5&&deep<0?1:3:shown?0:deep>-1.5&&deep<0?1:3;
   freed||=rank===3&&!job.gone;job.gone=rank===3;
   if(!(ranks.get(job.page)<=rank))ranks.set(job.page,rank);
  }
  const key=[...ranks].map(([page,rank])=>rank+page.id).join('|');
  if(key!==focusSent){focusSent=key;nativeVideoFocus(ranks)}
  if(freed)pumpMedia();
  // Once it stands still, everything on screen counts the same again. Not at once: going through a shelf
  // is a series of short stops.
  clearTimeout(focusStill);if(moving)focusStill=setTimeout(focusCovers,FOCUS_STILL-still);
 },100);
}
// The opening of every video on screen is read ahead of time, those around the pointer first, then that
// of the screen that comes next.
let openingsTimer=0,openingsDue=0,openingsSent='',openingsAt=0,openingsLive=false;
function warmOpenings(wait=250){
 const due=performance.now()+wait;if(wait<250&&openingsTimer&&openingsDue<=due)return;
 clearTimeout(openingsTimer);openingsDue=due;openingsTimer=setTimeout(()=>{openingsTimer=0;sendOpenings()},wait);
}
function sendOpenings(){
 const cat=libraries.video;
 // Whatever was asked for ends by itself when a video is opened; anything else that takes the shelf away says so.
 if(!window.nativeWarmVideos||state.current)return;
 if(state.kind!=='video'||document.hidden||cat.mutating||!cat.rootKey||cat.rotational===false||!state.smooth){openingsSent='';dropOpenings();return}
 const seen=new Map(),next=new Map(),tall=innerHeight,at=pointerAt||{x:0,y:0};
 for(const card of document.querySelectorAll('#resumeGrid [data-open],#flowResumeRow [data-open],#grid [data-open]')){
  const box=card.getBoundingClientRect();if(!box.height)continue;
  const shown=box.bottom>0&&box.top<tall;if(!shown&&!(scrollSense>0?box.top>=tall&&box.top<tall*2:box.bottom<=0&&box.bottom>-tall))continue;
  const item=findItemById(cat,card.dataset.open);if(!item||item.demo)continue;
  // How far the pointer has to go; 0 on the card itself.
  if(shown)seen.set(item.id,[item,Math.hypot(Math.max(box.left-at.x,0,at.x-box.right),Math.max(box.top-at.y,0,at.y-box.bottom))]);
  else if(next.size<60)next.set(item.id,item);
 }
 // While covers are missing, only the one under the pointer is worth holding them up for.
 const near=mediaQueue.length||mediaBusy()?2:1;
 const wanted=[...seen.values()].sort((a,b)=>a[1]-b[1]).slice(0,80).map(([item,far],i)=>[item,far?i<9?near:2:0]);
 for(const [id,item] of next)if(!seen.has(id))wanted.push([item,3]);
 openingsAt=performance.now();openingsSent=openingsKey();
 if(!wanted.length){dropOpenings();return}
 openingsLive=true;nativeWarmVideos(wanted.map(openingOf),cat.rootKey);
}
function dropOpenings(){if(openingsLive){openingsLive=false;nativeWarmVideos([],libraries.video.rootKey||'')}}
document.addEventListener('visibilitychange',()=>warmOpenings(0));
const openingOf=([item,rank])=>{const {path,start,saved}=compatibleStart(item);return {path,start,share:saved.duration>0?Math.min(1,start/saved.duration):0,rank}};
const openingsKey=()=>[state.kind,Boolean(state.current),libraries.video.token,shelfRange,Math.round(scrollY/40),innerHeight,innerWidth,state.query,state.sortMode,Boolean(mediaQueue.length||mediaBusy())].join('|');
function pumpMedia(){
 mediaQueue=mediaQueue.filter(job=>{const keep=job.img.isConnected&&job.page&&!state.current;if(!keep)pendingMedia.delete(job.img);return keep});
 if(activeCatalogue().mutating)return;
 // Videos on screen are read together; how many really run at once is up to the host.
 const slots=state.kind==='video'&&window.nativeVideoCover?48:ioSlots(2,6);
 if(state.kind==='video')fillLengths();
 if(!mediaQueue.length&&!mediaBusy())armFill();
 let free=slots-mediaBusy();
 if(!mediaQueue.length||free<=0)return;
 // What is on screen now comes first, then whatever is nearest to it.
 const middle=innerHeight/2;
 // The way the shelf is moving counts for more than what has just gone by.
 for(const job of mediaQueue){const box=job.img.getBoundingClientRect(),off=(box.top+box.bottom)/2-middle;job.distance=box.bottom>0&&box.top<innerHeight?-1:Math.abs(off)*(off*scrollSense<0?3:1)}
 mediaQueue.sort((a,b)=>a.distance-b.distance);
 for(;free>0;free--){
  const at=mediaQueue.findIndex(job=>job.checked);if(at<0)break;
  const [job]=mediaQueue.splice(at,1);
  mediaWorking++;if(job.thumb){mediaFlying.add(job);focusCovers()}
  const task=job.thumb?loadThumb(job.page,job.cat,job.distance===-1?'soon':'near'):job.novel?loadNovelCover(job.page,job.cat):(job.cover?loadComicCover(job.page,job.cat):resolveFile(job.page).then(file=>rememberBlob(job.page,file)));
  task.then(url=>{if(!job.img.isConnected)return;job.img.src=url;if(job.thumb||job.novel)job.img.classList.add('ready')}).catch(error=>{
   if(error.name==='AbortError')return;
   if(job.novel){job.page.coverFailed=true;return}
   if(error.missing){job.img.parentElement?.querySelector('.thumb-status')?.replaceChildren('找不到影片檔');return}
   if(job.thumb){job.page.thumbFailed=true;job.page.thumbError=error.message;job.img.parentElement?.querySelector('.thumb-status')?.replaceChildren('無法擷取預覽')}
  }).finally(()=>{pendingMedia.delete(job.img);mediaFlying.delete(job);mediaWorking--;pumpMedia()});
 }
}
// Further ahead than the queue reaches, fetch only covers that already exist in the
// thumbnail cache (program folder). This never touches the media disk.
// The library that is not on screen: whatever the cache already has goes into memory as well.
const warmedLibraries={},firstScreens={};
async function warmLibrary(kind){
 const cat=libraries[kind],stamp=fillStamp(cat);
 if(warmedLibraries[kind]===stamp||!fillMayRun(cat))return;
 warmedLibraries[kind]=stamp;await loadThumbKeys();
 const field=kind==='comic'?'coverThumbURL':'thumbURL',items=getSortedCatalogueItems(cat,cat.settings.sortMode||'name-asc').slice(0,2500);
 for(let at=0;at<items.length&&warmedLibraries[kind]===stamp&&fillStamp(cat)===stamp;at+=24){
  await Promise.all(items.slice(at,at+24).map(async item=>{
   const page=coverPageOf(item),key=page&&!page[field]&&thumbKeyOf(item,page,cat);
   if(!key||!thumbKeysDone.has(key))return;
   const cached=await cacheGet('thumbs',key);
   if(!cached?.blob||page[field]||fillStamp(cat)!==stamp)return;
   const url=URL.createObjectURL(cached.blob);activeURLs.add(url);keepThumb(page,url,field);
  }));
 }
 // Its first screen is decoded too, so that turning to it shows pictures from the first frame.
 if(state.kind!==kind&&fillStamp(cat)===stamp)firstScreens[kind]=items.slice(0,48).map(item=>{
  const image=new Image(),url=coverPageOf(item)?.[field];if(url){image.src=url;image.decode().catch(()=>{})}return image;
 });
}
let shelfWarmToken=0,shelfWarmBusy=false,shelfWarmNext=null;
const thumbKeyOf=(item,page,cat)=>page.size==null||page.mtime==null?null:item.type==='comic'?'c|'+(cat.rootKey||'session')+'|'+page.path+'|'+page.size+'|'+page.mtime:(cat.rootKey||(item.sourcePath?'session:'+item.sourcePath:'session'))+'|'+item.id+'|'+page.size+'|'+page.mtime;
function warmShelf(items){shelfWarmNext=items;if(!shelfWarmBusy)runShelfWarm()}
async function runShelfWarm(){
 shelfWarmBusy=true;
 try{
  while(shelfWarmNext){
   const token=shelfWarmToken,cat=activeCatalogue(),wanted=shelfWarmNext;shelfWarmNext=null;
   await loadThumbKeys();if(shelfWarmNext||token!==shelfWarmToken)continue;
   // Known to be missing: the background pass makes those, asking the cache again is pointless.
   const items=wanted.filter(item=>{
    const page=item.type==='comic'?item.pages[0]:item;
    if(item.type==='novel'||!page||(item.type==='comic'?page.coverThumbURL:page.thumbURL))return false;
    const key=thumbKeyOf(item,page,cat);return Boolean(key)&&thumbKeysDone.has(key);
   });
   for(let at=0;at<items.length&&!shelfWarmNext&&token===shelfWarmToken&&!state.current;at+=12){
    await Promise.all(items.slice(at,at+12).map(async item=>{
     if(item.type==='novel')return;
     const page=item.type==='comic'?item.pages[0]:item,field=item.type==='comic'?'coverThumbURL':'thumbURL',key=page&&!page[field]&&thumbKeyOf(item,page,cat);
     if(!key)return;
     const cached=await cacheGet('thumbs',key);
     if(!cached)thumbKeysDone.delete(key);
     if(!cached?.blob||token!==shelfWarmToken||page[field])return;
     const url=URL.createObjectURL(cached.blob);activeURLs.add(url);keepThumb(page,url,field);
    }));
   }
  }
 }finally{shelfWarmBusy=false}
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
// ahead: from the background pass, which also stores small files so that later nothing is read.
async function loadComicCover(page,kind,ahead=false){
 if(page.coverThumbURL)return page.coverThumbURL;
 if(page.url&&!page.coverBroken&&!ahead)return page.url;
 const rootKey=libraries[kind].rootKey||'session';
 const hasMeta=page.size!=null&&page.mtime!=null;
 if(hasMeta){
  const fastKey='c|'+rootKey+'|'+page.path+'|'+page.size+'|'+page.mtime;
  const cached=await cacheGet('thumbs',fastKey);
  if(cached?.blob){const url=URL.createObjectURL(cached.blob);activeURLs.add(url);return keepThumb(page,url,'coverThumbURL')}
 }
 const file=await resolveFile(page);
 // Keep the listing's timestamp when there is one, so the next session finds this entry.
 if(!hasMeta){page.size=file.size;page.mtime=file.lastModified}
 const key='c|'+rootKey+'|'+page.path+'|'+page.size+'|'+page.mtime;
 if(!hasMeta){
  const cached=await cacheGet('thumbs',key);
  if(cached?.blob){const url=URL.createObjectURL(cached.blob);activeURLs.add(url);return keepThumb(page,url,'coverThumbURL')}
 }
 const keep=async blob=>{
  await cachePut('thumbs',key,{key,blob,time:Date.now()});thumbKeysDone?.add(key);trimThumbs();
  if(page.coverThumbURL)return page.coverThumbURL;
  const url=URL.createObjectURL(blob);activeURLs.add(url);
  return keepThumb(page,url,'coverThumbURL');
 };
 if(!page.coverBroken&&!RASTER_COVER_RE.test(page.name||file.name||'')||typeof createImageBitmap!=='function')return rememberBlob(page,file);
 const blob=await coverBlobFrom(file);
 if(blob){if(page.rootHandle)page.file=null;return keep(blob)}
 // Very long pages do not fit a bitmap but still show; anything else that fails is a dead file.
 if(!page.coverBroken&&await showsAsLongPage(file))return rememberBlob(page,file);
 page.coverBroken=true;
 const cat=libraries[kind],book=cat.items.find(item=>item.pages?.[0]===page);
 // Judged only when all its pages are known and could be read; otherwise the shelf asks again later.
 let certain=Boolean(book)&&(!cat.loading||Boolean(cat.freshFolders?.has(book.folder)));
 for(const other of coverCandidates(book)){
  if(cat.mutating)throw new DOMException('整理檔案時暫停封面工作','AbortError');
  let found=null;
  try{found=await coverBlobFrom(await resolveFile(other))}catch{certain=false}
  if(other.rootHandle&&!other.url)other.file=null;
  if(found)return keep(found);
 }
 if(certain)page.coverFailed=true;
 throw Error('這本沒有可以當封面的圖片');
}
// Null for a file that is not a picture. Saving on the page itself waits for an idle moment, up to a
// second each, so a worker does it; the page only steps in when there is no worker.
function pictureWorkerMain(){
 self.onmessage=async({data:{id,file}})=>{
  let bitmap=null;
  try{bitmap=await createImageBitmap(file,{resizeWidth:420,resizeQuality:'medium'})}catch(error){self.postMessage({id,dead:true,name:error.name});return}
  try{
   const w=bitmap.width,h=Math.min(bitmap.height,Math.round(w*1.6)),canvas=new OffscreenCanvas(w,h);
   canvas.getContext('2d').drawImage(bitmap,0,Math.floor((bitmap.height-h)/2),w,h,0,0,w,h);
   self.postMessage({id,blob:await canvas.convertToBlob({type:'image/webp',quality:.78})});
  }catch(error){self.postMessage({id,error:String(error?.message||error)})}finally{bitmap.close()}
 };
}
let pictureWorker=null,pictureSerial=0;const pictureWaits=new Map();
function dropPictureWorker(){pictureWorker?.terminate();pictureWorker=null;const waits=[...pictureWaits.values()];pictureWaits.clear();for(const wait of waits)wait({error:'解碼工作中斷'})}
async function coverBlobFrom(file){
 if(!file.size)return null;
 if(typeof OffscreenCanvas!=='undefined'){
  if(!pictureWorker){
   const url=URL.createObjectURL(new Blob(['('+pictureWorkerMain+')()'],{type:'text/javascript'}));
   pictureWorker=new Worker(url);URL.revokeObjectURL(url);
   pictureWorker.onmessage=({data})=>{const wait=pictureWaits.get(data.id);pictureWaits.delete(data.id);wait?.(data)};
   pictureWorker.onerror=dropPictureWorker;
  }
  const id=++pictureSerial,result=await new Promise(resolve=>{
   const timer=setTimeout(()=>{if(pictureWaits.has(id))dropPictureWorker()},20000);
   pictureWaits.set(id,data=>{clearTimeout(timer);resolve(data)});
   pictureWorker.postMessage({id,file});
  });
  if(result.blob)return result.blob;
  if(result.dead){
   // A file the disk could not deliver is not a dead picture.
   try{await file.slice(0,32<<20).arrayBuffer()}catch{throw Error('檔案暫時讀不到')}
   return null;
  }
 }
 try{return await createCoverThumbnailBlob(file)}catch{return null}
}
async function showsAsLongPage(file){
 const url=URL.createObjectURL(file),img=new Image();
 try{img.src=url;await img.decode();return Math.max(img.naturalWidth,img.naturalHeight)>8000}catch{return false}finally{URL.revokeObjectURL(url)}
}
// When the first page is dead: the next eight, then four spread over the rest.
function coverCandidates(item){
 const pages=item?.pages||[],list=pages.slice(1,9),rest=pages.slice(9);
 for(let n=1;n<=4&&rest.length;n++){const page=rest[Math.floor(n*rest.length/5)];if(!list.includes(page))list.push(page)}
 return list;
}
// A page opened in the reader lends its picture to the shelf, dead or not; never show the broken mark.
document.addEventListener('error',event=>{
 const img=event.target;if(img?.tagName!=='IMG'||!img.dataset.cover||img.src===placeholder)return;
 const page=mediaRefs.get(img.dataset.cover);
 if(page&&img.src===page.url)page.coverBroken=true;
 if(page&&img.src===page.coverThumbURL)page.coverThumbURL=null;
 img.src=placeholder;if(!page)return;
 // Dropped from memory the first time; a damaged stored picture the second; after that nothing helps.
 const errors=page.coverErrors=(page.coverErrors||0)+1,again=()=>{if(img.isConnected)ensureImageObserver().observe(img)};
 if(errors>2){page.coverFailed=true;return}
 if(errors<2||page.size==null){again();return}
 const key='c|'+(libraries[state.kind].rootKey||'session')+'|'+page.path+'|'+page.size+'|'+page.mtime;
 thumbKeysDone?.delete(key);cacheDelete('thumbs',key).then(again,again);
},true);
// The host hands over one compressed key frame; the web view decodes just that. It happens in a
// worker: on the page itself, saving the picture waits for an idle moment, up to a second each.
const DIRECT_COVER_RE=/\.(mp4|m4v|mov)$/i;
function coverWorkerMain(){
 self.onmessage=async({data:{id,cover}})=>{
  let decoder=null,frame=null,failed=null,timer=0;
  try{
   decoder=new VideoDecoder({output:next=>{if(frame)next.close();else frame=next},error:error=>{failed=error}});
   // A hardware session takes longer to set up than one frame takes to decode in software.
   const config={codec:cover.codec,description:cover.config,optimizeForLatency:true},software={...config,hardwareAcceleration:'prefer-software'};
   decoder.configure((await VideoDecoder.isConfigSupported(software)).supported?software:config);
   decoder.decode(new EncodedVideoChunk({type:'key',timestamp:0,data:cover.data}));
   await Promise.race([decoder.flush(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('解碼逾時')),4000)})]);
   if(!frame)throw failed||Error('沒有畫面');
   const width=Math.min(480,cover.width),height=Math.max(1,Math.round(width*cover.height/cover.width)),canvas=new OffscreenCanvas(width,height),pen=canvas.getContext('2d');
   pen.imageSmoothingQuality='high';pen.drawImage(frame,0,0,width,height);
   self.postMessage({id,blob:await canvas.convertToBlob({type:'image/jpeg',quality:.85})});
  }catch(error){self.postMessage({id,error:String(error?.message||error)})}
  finally{clearTimeout(timer);frame?.close();if(decoder&&decoder.state!=='closed')decoder.close()}
 };
}
let coverWorker=null,coverSerial=0;const coverWaits=new Map();
function dropCoverWorker(message){const waits=[...coverWaits.values()];coverWaits.clear();coverWorker?.terminate();coverWorker=null;for(const wait of waits)wait.reject(Error(message))}
function decodeCover(cover,signal){return new Promise((resolve,reject)=>{
 if(signal.aborted){reject(new DOMException('已取消封面工作','AbortError'));return}
 if(!coverWorker){
  const url=URL.createObjectURL(new Blob(['('+coverWorkerMain+')()'],{type:'text/javascript'}));
  coverWorker=new Worker(url);URL.revokeObjectURL(url);
  coverWorker.onmessage=({data})=>{const wait=coverWaits.get(data.id);coverWaits.delete(data.id);if(data.error)wait?.reject(Error(data.error));else wait?.resolve(data.blob)};
  coverWorker.onerror=()=>dropCoverWorker('解碼工作中斷');
 }
 const id=++coverSerial,timer=setTimeout(()=>{if(coverWaits.has(id))dropCoverWorker('解碼逾時')},8000);
 const stop=()=>done(reject,new DOMException('已取消封面工作','AbortError'));
 const done=(finish,value)=>{clearTimeout(timer);coverWaits.delete(id);signal.removeEventListener('abort',stop);finish(value)};
 signal.addEventListener('abort',stop,{once:true});
 coverWaits.set(id,{resolve:blob=>done(resolve,blob),reject:error=>done(reject,error)});
 coverWorker.postMessage({id,cover},[cover.data.buffer,cover.config.buffer]);
})}
// One read gives both the picture and the length. The bundled decoder comes before the web view's player: the web view
// can take seconds on a large file and holds up every cover behind it.
const batchable=item=>Boolean(DIRECT_COVER_RE.test(item.path||item.name||'')&&(item.rootKey||item.sourcePath)&&item.size!=null&&item.mtime!=null&&window.nativeVideoCover&&window.VideoDecoder);
async function readVideoThumb(item,signal,batched=false){
 const direct=window.nativeVideoCover;
 if(direct&&window.VideoDecoder&&DIRECT_COVER_RE.test(item.path||item.name||'')&&(item.rootKey||item.sourcePath)){
  try{const cover=await direct(item,signal,batched);if(cover)return {blob:await decodeCover(cover,signal),seconds:cover.seconds}}
  catch(error){if(error.name==='AbortError'||error.missing)throw error}
 }
 // Starting a decoder next to a playing video could cost it frames.
 if(state.current?.type==='video')throw Object.assign(new DOMException('播放中不啟動解碼程式','AbortError'),{later:true});
 const native=window.nativeVideoThumb,nativeOnly=MPV_ONLY_RE.test(item.path||item.name||'');
 if(nativeOnly&&!native)throw Error('此編碼由相容核心播放，略過預覽擷取');
 if(native&&(nativeOnly||item.rootKey||item.sourcePath))try{return await native(item,signal)}catch(error){if(nativeOnly||error.name==='AbortError'||error.missing)throw error}
 const file=await resolveFile(item);
 if(signal.aborted)throw new DOMException('已取消封面工作','AbortError');
 return captureFrame(file,signal);
}
const thumbJobs=new Map();
function holdThumbs(cat,ahead){if(state.current&&!ahead||cat.mutating)throw new DOMException('觀看或整理檔案時暫停封面工作','AbortError')}
// ahead: made by the background pass, which also works while something is open.
// batched: read together with others, so it must not occupy a slot that a visible cover could use.
// Loose files are known by name only: after other ones were opened, the same name may be another file.
function sameFiles(item,kind,token){const cat=libraries[kind];if((item.rootKey||'')!==(cat.rootKey||'')||!item.rootKey&&cat.token!==token)throw new DOMException('已取消封面工作','AbortError')}
function makeVideoThumb(item,kind,ahead=false,batched=false){
 // A rescan replaces the item objects, so work in progress is shared by key rather than by item.
 const job=item.size==null||item.mtime==null?item:thumbKeyOf(item,item,libraries[kind]),{token}=libraries[kind];
 if(!thumbJobs.has(job))thumbJobs.set(job,(batched?run=>run():run=>withThumbCaptureSlot(run,item))(async()=>{
  sameFiles(item,kind,token);
  holdThumbs(libraries[kind],ahead);
  if(item.size==null||item.mtime==null){const file=await resolveFile(item);item.size=file.size;item.mtime=file.lastModified}
  holdThumbs(libraries[kind],ahead);
  const cat=libraries[kind],key=thumbKeyOf(item,item,cat),controller=new AbortController();thumbAborts.add(controller);
  try{
   const {blob,seconds}=await readVideoThumb(item,controller.signal,batched);
   cat.metrics.thumbnailReads=(cat.metrics.thumbnailReads||0)+1;
   setVideoLength(item,key,seconds);
   await cachePut('thumbs',key,{key,blob,time:Date.now()});thumbKeysDone?.add(key);
   trimThumbs();
   return blob;
  }catch(error){
   // A file that is not there right now, such as an unplugged disk, says nothing about the video.
   if(error.name!=='AbortError'&&!error.missing&&!controller.signal.aborted){
    // The length may still be there to read; only when that has been tried is there none.
    const unread=Boolean(cat.rootKey)&&batchable(item)&&!lengthTable.has(key)&&!lengthsTried.has(key);if(!unread)setVideoLength(item,key,0);
    // The cover may be fine already: only its length was missing.
    const kept=(await cacheGet('thumbs',key))?.blob;if(kept)return kept;
    await cachePut('thumbs',key,{key,failed:true,...(window.nativeVideoThumb?{v:2}:{}),time:Date.now()});thumbKeysDone?.add(key);
    item.thumbFailed=true;if(unread)lengthsSettled='';
   }
   throw error;
  }finally{thumbAborts.delete(controller)}
 }).finally(()=>thumbJobs.delete(job)));
 return thumbJobs.get(job);
}
async function loadThumb(item,kind,group='soon'){
 if(item.thumbURL)return item.thumbURL;
 if(item.thumbFailed)throw Error(item.thumbError||'此編碼無法擷取封面');
 const {token}=libraries[kind];
 if(item.size==null||item.mtime==null){const file=await resolveFile(item);item.size=file.size;item.mtime=file.lastModified}
 sameFiles(item,kind,token);
 const key=thumbKeyOf(item,item,libraries[kind]);await loadLengths();paintVideoLength(item);
 const cached=await cacheGet('thumbs',key);sameFiles(item,kind,token);
 // Loose files are not covered by the background pass, so a missing length is read here.
 if(cached?.blob&&!lengthTable.has(key)&&!libraries[kind].rootKey)makeVideoThumb(item,kind).catch(()=>{});
 if(item.thumbURL)return item.thumbURL;
 // Failures recorded before the bundled decoder could help are worth one more try.
 if(cached?.failed&&(cached.v===2||!window.nativeVideoThumb))throw Error('此編碼無法擷取封面');
 const blob=cached?.blob||await makeVideoThumb(item,kind,false,batchable(item)&&group);
 if(item.thumbURL)return item.thumbURL;
 const url=URL.createObjectURL(blob);activeURLs.add(url);
 return keepThumb(item,url);
}

/* Lengths live in one small table that is read once at start, so every card can show one at once. */
const lengthTable=new Map(),LENGTH_LIMIT=20000;
let lengthsReady=null,lengthsTimer=0,thumbKeysDone=null,thumbKeysReady=null;
function loadThumbKeys(){
 return thumbKeysReady??=(async()=>{
  const d=await db(),keys=d?await new Promise(resolve=>{const r=d.transaction('thumbs').objectStore('thumbs').getAllKeys();r.onsuccess=()=>resolve(r.result);r.onerror=()=>resolve([])}):[];
  thumbKeysDone=new Set(keys);
 })();
}
function loadLengths(){
 return lengthsReady??=cacheGet('indexes','lengths').then(saved=>{
  if(!Array.isArray(saved))return;
  const fresh=[...lengthTable];lengthTable.clear();
  for(const [key,seconds]of [...saved,...fresh])lengthTable.set(key,seconds);
  if(state.kind==='video')for(const item of shelfItems.slice(state.offset||0,(state.offset||0)+300))paintVideoLength(item);
 });
}
function saveLengths(){clearTimeout(lengthsTimer);lengthsTimer=0;return loadLengths().then(()=>cachePut('indexes','lengths',[...lengthTable]))}
/* Lengths come from the file headers in batches, far ahead of the covers: first what is on screen,
   then the whole library while nothing else is waiting for the disk. */
let lengthsJob=null,lengthsSettled='';const lengthsTried=new Set();
function lengthWanted(item,cat){
 if(item?.type!=='video'||!DIRECT_COVER_RE.test(item.path||item.name||''))return false;
 const key=thumbKeyOf(item,item,cat);return Boolean(key)&&!lengthTable.has(key)&&!lengthsTried.has(key);
}
function fillLengths(){return lengthsJob??=readLengths().finally(()=>{lengthsJob=null})}
async function readLengths(){
 const cat=libraries.video,token=cat.token,mayRun=()=>cat.token===token&&state.current?.type!=='video'&&!cat.mutating&&Boolean(cat.rootKey),stamp=()=>token+'|'+cat.version+'|'+cat.items.length;
 if(lengthsSettled===stamp()||!window.nativeVideoLengths||!mayRun())return;
 await loadLengths();await loadThumbKeys();
 while(mayRun()){
  const batch=new Set(),now=stamp(),idle=!fillWaits()&&!fillNear;
  if(state.kind==='video'&&!state.current)for(const card of $('grid').querySelectorAll('[data-card-key]')){const item=findItemById(cat,card.dataset.cardKey);if(lengthWanted(item,cat)&&thumbKeysDone?.has(thumbKeyOf(item,item,cat)))batch.add(item)}
  if(!batch.size&&idle){
   const own=state.kind==='video',at=state.offset||0;
   for(const list of [own?shelfItems.slice(at):[],own?shelfItems.slice(0,at):[],cat.items]){for(const item of list){if(batch.size>=40)break;if(lengthWanted(item,cat)&&thumbKeysDone?.has(thumbKeyOf(item,item,cat)))batch.add(item)}if(batch.size>=40)break}
  }
  if(!batch.size){if(idle)lengthsSettled=now;return}
  const rootKey=cat.rootKey;
  const whole=await window.nativeVideoLengths([...batch].slice(0,60),rootKey,(item,seconds)=>{
   const key=rootKey===cat.rootKey?thumbKeyOf(item,item,cat):null;if(!key)return;
   // Remembered either way: the table holds a limited number, so a huge library must not go round in circles.
   // Neither a picture nor a length to be had: that is settled.
   lengthsTried.add(key);if(seconds>0||seconds===0&&item.thumbFailed)setVideoLength(item,key,seconds);
  });
  if(!whole)return;
 }
}
function setVideoLength(item,key,seconds){
 seconds=Number.isFinite(seconds)&&seconds>0&&seconds<360000?Math.floor(seconds):0;
 // A picture that could not be made says nothing about a length that is already known.
 if(lengthTable.get(key)===seconds||!seconds&&lengthTable.get(key)>0)return;
 lengthTable.delete(key);lengthTable.set(key,seconds);
 while(lengthTable.size>LENGTH_LIMIT)lengthTable.delete(lengthTable.keys().next().value);
 if(!lengthsTimer)lengthsTimer=setTimeout(saveLengths,3000);
 paintVideoLength(item);
}
function videoLengthText(item){
 const n=lengthTable.get(thumbKeyOf(item,item,libraries.video));if(!n)return '';
 const h=Math.floor(n/3600),m=Math.floor(n/60)%60,s=String(n%60).padStart(2,'0');
 return h?h+':'+String(m).padStart(2,'0')+':'+s:m+':'+s;
}
function paintVideoLength(item){
 const node=$('grid').querySelector('[data-card-key="'+CSS.escape(item.id)+'"] .video-length'),text=videoLengthText(item);
 if(node&&node.textContent!==text)node.textContent=text;
}

/* Every cover is made before anyone looks for it. This starts with the program, does not care which
   shelf is open, and works outward from what is on screen. Whatever is being waited for goes first. */
let fillTimer=0,fillBusy=false,fillStopped='',fillSettled='',fillNear=false,fillHoldUntil=0;
const FILL_NEAR=200,fillPause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const fillWaits=()=>mediaQueue.length>0||mediaBusy()>0||activeCatalogue().loading&&!state.current||Object.values(libraries).some(cat=>cat.mutating)||readerBusy>0||stripLoading>0||performance.now()<fillHoldUntil;
const fillMayRun=cat=>cat.loaded&&!cat.loading&&!cat.mutating&&Boolean(cat.rootKey);
const fillStamp=cat=>cat.token+'|'+cat.version+'|'+cat.items.length;
const coverPageOf=item=>item.type==='comic'?item.pages[0]:item;
function coverMissing(item,cat){
 const page=coverPageOf(item);if(!page||item.type==='novel'||page.thumbFailed||page.coverFailed)return false;
 const key=thumbKeyOf(item,page,cat);if(!key)return false;
 if(!thumbKeysDone.has(key))return thumbKeysDone.size<=THUMB_LIMIT-1500&&(item.type==='video'||RASTER_COVER_RE.test(page.name||''));
 // A length alone comes from the header; only when that fails is the whole cover made again.
 return item.type==='video'&&!lengthTable.has(key)&&(!batchable(item)||lengthsTried.has(key));
}
function armFill(){if(!fillBusy&&!fillTimer)fillTimer=setTimeout(()=>{fillTimer=0;runFill()},300)}
const fillPending=kind=>{const cat=libraries[kind];return fillMayRun(cat)&&!fillSettled.includes(kind+fillStamp(cat)+';')&&fillStopped!==kind+cat.token};
async function runFill(){
 if(fillBusy||!window.nativeVideoThumb)return;
 fillBusy=true;
 try{
  // On the comic shelf: what is near first, then all videos, then the remaining comics.
  for(const [kind,nearOnly] of state.kind==='comic'?[['comic',true],['video'],['comic']]:[['video'],['comic']]){
   const cat=libraries[kind];
   if(kind!==state.kind)warmLibrary(kind);
   if(!fillPending(kind))continue;
   if(!await fillCovers(kind,cat,nearOnly))return;
  }
 }finally{fillBusy=false;fillNear=false}
}
// Resolves to true when nothing is left to do for this library.
async function fillCovers(kind,cat,nearOnly=false){
 const token=cat.token,shelf=state.kind,range=shelfRange,later=new Set(),playing=()=>state.current?.type==='video';
 const alive=()=>cat.token===token&&fillMayRun(cat)&&state.kind===shelf&&(state.kind===kind||shelfRange===range)&&fillStopped!==kind+token
  // The videos may finish being listed while the far comics are under way; they come first.
  &&!(kind==='comic'&&!nearOnly&&shelf==='comic'&&fillPending('video'));
 await loadThumbKeys();if(kind==='video')await loadLengths();
 if(!alive())return false;
 const stamp=fillStamp(cat),todo=new Set(cat.items.filter(item=>coverMissing(item,cat))),order=getSortedCatalogueItems(cat,cat.settings.sortMode||'name-asc');
 // Lengths of videos whose covers exist: after what is near, before what is far.
 const lengthsPending=()=>kind==='video'&&Boolean(window.nativeVideoLengths)&&lengthsSettled!==fillStamp(cat);
 // Twelve failures in a row, in the order they were asked for, mean something is wrong with the disk.
 let taken=0,settled=0,failures=0;const outcome=new Map(),underway=new Set();
 const settle=(turn,good)=>{
  for(outcome.set(turn,good);outcome.has(settled+1);){
   const one=outcome.get(++settled);outcome.delete(settled);
   if(one)failures=0;else if(one===false&&++failures>=12)fillStopped=kind+token;
  }
 };
 // Far from the screen the order on the disk decides: the host then reads everything in one sweep.
 let sweep=null,sweepAt=0,sweepAsked=false;
 const planSweep=async()=>{
  sweepAsked=true;const items=[...todo].filter(batchable);
  if(kind!=='video'||!window.nativeVideoPlaces||cat.rotational===false||items.length<48)return;
  const places=await nativeVideoPlaces(items,cat.rootKey);
  if(places?.length===items.length)sweep=items.map((item,at)=>[places[at],item]).sort((a,b)=>a[0]-b[0]).map(pair=>pair[1]);
 };
 const usable=item=>todo.has(item)&&!(playing()&&(later.has(item)||kind==='video'&&!DIRECT_COVER_RE.test(item.path||item.name||'')));
 const next=(fits=usable)=>{
  const own=state.kind===kind&&shelfItems.length>0,list=own?shelfItems:order,at=own?Math.min(list.length-1,(state.offset||0)+20):0,sense=own&&scrollSense<0?-1:1;
  // Three in the direction the shelf is moving for every one behind.
  for(let d=0;d<=FILL_NEAR;d++){
   const ahead=list[at+sense*d],behind=d&&d%3===0?list[at-sense*d/3]:null;
   if(fits(ahead))return {item:ahead,far:false};
   if(behind&&fits(behind))return {item:behind,far:false};
  }
  while(sweep&&sweepAt<sweep.length){const item=sweep[sweepAt];if(fits(item))return {item,far:true};sweepAt++}
  for(let d=0;d<list.length;d++){
   if(fits(list[at+d]))return {item:list[at+d],far:true};
   if(d&&fits(list[at-d]))return {item:list[at-d],far:true};
   if(at+d>=list.length&&at-d<0)break;
  }
  for(const item of todo)if(fits(item))return {item,far:true};
  return null;
 };
 const odd=kind==='video'?order.filter(item=>todo.has(item)&&!batchable(item)):[];
 const oddOne=()=>{while(odd.length){const item=odd.shift();if(usable(item))return {item,far:true}}return null};
 const store=(item,blob)=>{if(!item.thumbURL&&findItemById(cat,item.id)===item){const url=URL.createObjectURL(blob);activeURLs.add(url);keepThumb(item,url)}};
 // A steady supply: reading, decoding and storing overlap, and the host always has enough to choose from.
 const flying=new Set();
 const launch=(item,far)=>{
  const turn=++taken;todo.delete(item);underway.add(item);
  const job=makeVideoThumb(item,kind,true,far||'near').then(blob=>{store(item,blob);settle(turn,true)},async error=>{
   if(error.name!=='AbortError'){settle(turn,false);return}
   settle(turn);if(error.later)later.add(item);todo.add(item);await fillPause(200);
  }).finally(()=>{flying.delete(job);underway.delete(item)});
  flying.add(job);
 };
 const work=async lane=>{
  while((todo.size||flying.size||lengthsPending())&&alive()){
   if(fillWaits()){await fillPause(60);continue}
   // What only the bundled decoder can do takes long, but little of it is the disk: next to the others.
   const pick=lane&&kind==='video'&&!state.current&&odd.length?oddOne():next();if(nearOnly&&pick?.far)return;
   // Something is open: one at a time, and next to a playing video only now and then.
   if(lane&&state.current&&pick){await fillPause(500);continue}
   if((!pick||pick.far)&&!playing()&&lengthsPending()){
    fillNear=false;await fillLengths();
    // Where the header did not tell, the whole cover is made again.
    for(const item of cat.items)if(!underway.has(item)&&coverMissing(item,cat))todo.add(item);
    if(lengthsPending())await fillPause(300);
    continue;
   }
   if(!pick&&flying.size){await Promise.race(flying);continue}
   if(!pick){if(!playing())return;await fillPause(1500);continue}
   if(kind==='video'){
    fillNear=!pick.far;
   }
   if(kind==='video'&&!state.current&&batchable(pick.item)){
    if(lane){await fillPause(200);continue}
    if(pick.far&&!sweepAsked){await planSweep();continue}
    if(flying.size>=(pick.far?64:32)){await Promise.race(flying);continue}
    if(findItemById(cat,pick.item.id)!==pick.item||!coverMissing(pick.item,cat))todo.delete(pick.item);else launch(pick.item,pick.far);
    continue;
   }
   const {item}=pick;todo.delete(item);
   if(findItemById(cat,item.id)!==item||!coverMissing(item,cat))continue;
   const turn=++taken;underway.add(item);
   try{
    if(kind==='comic'){
     const page=item.pages[0];await loadComicCover(page,kind,true);
    }else{
     store(item,await makeVideoThumb(item,kind,true));
    }
    settle(turn,true);
   }catch(error){
    if(error.name==='AbortError'){settle(turn);if(error.later)later.add(item);todo.add(item);await fillPause(200)}
    else settle(turn,kind==='video'?false:undefined);
   }finally{underway.delete(item)}
   if(playing())await fillPause(1500);
  }
 };
 await Promise.all(Array.from({length:ioSlots(2,4,kind)},(_,lane)=>work(lane)));
 await Promise.all(flying);
 if(nearOnly&&alive())return true;
 if(!alive()||todo.size||lengthsPending())return fillStopped===kind+token;
 fillSettled=fillSettled.split(';').filter(part=>part&&!part.startsWith(kind)).concat(kind+stamp).join(';')+';';
 return true;
}
// The program opens on the comics. Once those are in place the videos are listed as well, so that
// their covers are ready by the time anyone turns to them.
function lookAhead(){
 const cat=libraries.video,shown=activeCatalogue();
 if(window.chrome?.webview&&!cat.loaded&&cat.askedAt===undefined&&(!shown.loading||state.current)&&!mediaQueue.length&&!mediaWorking&&(shown.loaded||performance.now()>4000)){
  cat.askedAt=performance.now();chrome.webview.postMessage({action:'restore-library',kind:'video'});
 }
 armFill();window.syncNativeCore?.();
 // Whatever else changed the shelf, and coming back to it after a while.
 if(performance.now()-shelfScrolledAt>400&&(openingsSent!==openingsKey()||shelfTouched-openingsAt>240000))sendOpenings();
}
let shelfTouched=0;
document.addEventListener('pointermove',()=>{shelfTouched=performance.now()},{passive:true});
setInterval(lookAhead,1000);
function captureFrame(file,signal){return new Promise((resolve,reject)=>{let settled=false,element=document.createElement('video'),url=URL.createObjectURL(file),timer;const finish=(error,blob)=>{if(settled)return;settled=true;const seconds=element.duration;clearTimeout(timer);signal.removeEventListener('abort',abort);element.pause();element.removeAttribute('src');element.load();URL.revokeObjectURL(url);error?reject(error):resolve({blob,seconds})};const abort=()=>finish(new DOMException('已取消封面工作','AbortError'));signal.addEventListener('abort',abort,{once:true});element.preload='metadata';element.muted=true;element.playsInline=true;element.onloadedmetadata=()=>{element.currentTime=Math.min(5,Math.max(.05,(element.duration||1)*.05))};element.onseeked=()=>{try{let canvas=document.createElement('canvas');canvas.width=360;canvas.height=Math.min(720,Math.max(1,Math.round(360*element.videoHeight/element.videoWidth)));let ctx=canvas.getContext('2d');ctx.drawImage(element,0,0,canvas.width,canvas.height);canvas.toBlob(blob=>blob?finish(null,blob):finish(Error('無法擷取封面')),'image/jpeg',.72)}catch(error){finish(error)}};element.onerror=()=>finish(Error('此編碼無法擷取封面'));timer=setTimeout(()=>finish(Error('封面讀取逾時')),12000);element.src=url;});}
function syncCatalogue(){const cat=activeCatalogue();state.items=cat.items;state.demo=cat.demo;state.loading=cat.loading;state.rootKey=cat.rootKey;$('rootName').textContent=cat.rootName;$('rootName').title=cat.rootPath||cat.rootName;$('stopScan').hidden=!cat.loading;if(cat.status){$('status').hidden=false;$('status').textContent=cat.status;$('status').classList.toggle('error',Boolean(cat.error))}else $('status').hidden=true;}
function saveKindSettings(){const cat=activeCatalogue();cat.settings={cover:state.cover,hideControls:state.hideControls,drawerWidth:state.drawerWidth,drawerSide:state.drawerSide||'right',sortMode:state.sortMode||'name-asc',...(state.kind==='comic'?{single:state.single,width:state.width,singleZoom:state.singleZoom,readSpeed:state.readSpeed,spread:state.spread||1,rtl:Boolean(state.rtl)}:state.kind==='novel'?{novel:{...(state.novelPrefs||{})}}:{step:state.step,speed:state.speed,autoplay:state.autoplay,volume:state.volume??1})};}
function validVideoStep(n,fallback){
 if(Number.isFinite(n)&&n>=.1&&n<=600)return n;
 return Number.isFinite(fallback)&&fallback>=.1&&fallback<=600?fallback:5;
}
function settingsSnapshot(){saveKindSettings();return {comic:libraries.comic.settings,video:libraries.video.settings,novel:libraries.novel.settings}}
function activateKind(kind){saveKindSettings();stopViewer();switchCollectionLibrary(kind);state.kind=kind;let cat=activeCatalogue(),p=cat.settings;state.sortMode=p.sortMode||'name-asc';state.cover=p.cover??210;state.hideControls=p.hideControls??true;state.drawerWidth=p.drawerWidth??440;state.drawerSide=p.drawerSide||'right';if(kind==='comic'){state.single=p.single??true;state.width=p.width??700;state.singleZoom=p.singleZoom??1;state.readSpeed=p.readSpeed??90;state.spread=p.spread||1;state.rtl=Boolean(p.rtl)}else if(kind==='novel'){state.novelPrefs={...NOVEL_DEFAULTS,...(p.novel||{})}}else{state.volume=p.volume??1;state.step=validVideoStep(p.step,state.step);syncVideoStep();state.speed=p.speed??1;state.autoplay=p.autoplay??true}state.filter=cat.filter||'all';state.query=cat.query||'';state.limit=80;state.offset=cat.offset||0;$('search').value=state.query;syncCatalogue();cat.waiters.splice(0).forEach(resolve=>resolve());render();if(!cat.loaded&&window.chrome?.webview&&!(performance.now()-cat.askedAt<3000)){window.restoreAsked=kind;chrome.webview.postMessage({action:'restore-library',kind})}persist();}
function stopScan(kind=state.kind){window.stopNativeScan?.(kind);let cat=libraries[kind];cat.token++;cat.waiters.splice(0).forEach(resolve=>resolve());cat.loading=false;cat.status='已停止背景掃描；已找到的項目仍可使用。';if(state.kind===kind){syncCatalogue();if($('viewer').hidden)render();else shelfDirty=true}}
async function activeScan(cat,token,descriptor){const folder=descriptor.directoryDone?.replace(/\/$/,'')||(descriptor.path||'').split('/').slice(0,-1).join('/');while(cat.token===token&&(cat.mutating||state.kind!==cat.kind&&cat.kind!=='video'||(state.current&&state.current.folder!==folder&&cat.freshFolders?.has(state.current.folder))))await new Promise(resolve=>cat.waiters.push(resolve));return cat.token===token}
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
// A rescan must not throw away covers and pages that are already loaded and unchanged.
function adoptPage(old,fresh){
 if(!old)return fresh;
 // Only covers carry a size and time in the saved list; other pages are checked against the file read.
 const size=old.size??old.file?.size,mtime=old.mtime??old.file?.lastModified;
 if(size==null&&mtime==null&&old.url||size!=null&&size!==fresh.size||mtime!=null&&fresh.mtime!=null&&Math.abs(mtime-fresh.mtime)>1)return fresh;
 return Object.assign(old,fresh);
}
function carryThumb(old,item){
 if(old&&old!==item&&old.thumbURL&&old.size===item.size&&old.mtime===item.mtime){
  const url=old.thumbURL;thumbLRU.delete(old);old.thumbURL=null;keepThumb(item,url);
 }
 return item;
}
function sameIndex(before,after){
 if(!before||before.length!==after.length)return false;
 for(let i=0;i<after.length;i++){
  const a=before[i],b=after[i],keys=Object.keys(b);
  if(Object.keys(a).length!==keys.length)return false;
  for(const key of keys){
   if(key!=='pages'){if(a[key]!==b[key])return false;continue}
   if(a.pages?.length!==b.pages.length)return false;
   for(let p=0;p<b.pages.length;p++)if(a.pages[p]!==b.pages[p])return false;
  }
 }
 return true;
}
async function importCatalogue(iterable,root,options={}){let kind=options.kind||state.kind,cat=libraries[kind];if(kind==='video')loadLengths();cat.token++;cat.waiters.splice(0).forEach(resolve=>resolve());const token=cat.token;if(state.kind===kind){stopViewer();clearMedia()}cat.loading=true;cat.loaded=true;cat.demo=false;cat.rootName=root;cat.rootPath=options.rootPath||'';if(cat.rootPath)window.noteRootPath?.(kind,cat.rootPath,root);cat.rootKey=options.rootKey||'';cat.rotational=options.rotational;cat.metrics=freshMetrics();cat.freshFolders=new Set();cat.error=false;cat.removedPaths=[];cat.excludedFolders=options.excludedFolders||[];cat.status='正在背景掃描檔名，找到的項目會先顯示。';cat.items=[];indexCatalogue(cat);cat.filter='all';cat.query='';cat.offset=0;if(state.kind===kind){state.filter='all';state.query='';state.offset=0;$('search').value='';syncCatalogue();render()}
 let display=new Map(),live=new Map(),storedItems=null,checkpointGap=15000,count=0,rejected=0,skipped=0,last=0,lastCheckpoint=-Infinity;
 const known=new Map();
 try{if(cat.rootKey&&options.rootHandle){let old=await cacheGet('indexes',kind);if(cat.token!==token)return;if(old?.rootKey===cat.rootKey){cat.items=restoreItems(old,options.rootHandle,kind).filter(i=>!excludedItem(cat,i));indexCatalogue(cat);display=new Map(cat.items.map(i=>[i.id,i]));if(!old.partial)storedItems=old.items;cat.metrics.cacheUsed=true;cat.metrics.firstItemsMs=performance.now()-cat.metrics.started;if(state.kind===kind){cat.status='先顯示上次的清單，背景檢查更新。';syncCatalogue();render()}}}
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
  if(cat.rootKey&&!storedItems&&cat.items.length&&now-lastCheckpoint>checkpointGap){lastCheckpoint=now;checkpointGap*=2;cachePut('indexes',kind,{rootKey:cat.rootKey,rootName:root,time:Date.now(),partial:true,items:cat.items.map(cacheItem)})}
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
   if(!item){known.set(id,new Map(display.get(id)?.pages?.map(page=>[page.path,page])||[]));item=prepareItem({id,title:folder.split('/').pop(),folder,type:'comic',pages:[]});live.set(id,item);display.set(id,item)}
   item.pages.push(adoptPage(known.get(id).get(name),lazy));
  }else if(kind==='video'&&isVideo(leaf)){
   const id='video/'+name;let item=carryThumb(display.get(id),prepareItem({...lazy,id,title:leaf.replace(/\.[^.]+$/,''),folder,type:'video'}));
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
 if(cat.rootKey){
  // The full list can be many megabytes. Write it only when something in it changed.
  const items=cat.items.map(cacheItem);
  if(!sameIndex(storedItems,items))await cachePut('indexes',kind,{rootKey:cat.rootKey,rootName:root,time:Date.now(),items});
 }
 cat.metrics.cacheSaved=true;
 }catch(error){if(cat.token!==token)return;window.stopNativeScan?.(kind);cat.loading=false;cat.error=true;cat.status='部分資料讀取失敗：'+error.message+'；已找到的項目仍可使用。';if(state.kind===kind){syncCatalogue();if($('viewer').hidden)render();else shelfDirty=true}}}
async function* discoverHandle(handle,prefix='',excluded=[]){if(excluded.some(path=>relativeWithin(prefix.replace(/\/$/,''),path)))return;let children=[];try{for await(const [name,entry]of handle.entries()){if(entry.kind==='directory')children.push([name,entry]);else yield{name,path:prefix+name,parentHandle:handle,entryName:name}}yield{directoryDone:prefix};children.sort((a,b)=>nat.compare(a[0],b[0]));for(const [name,entry]of children)yield*discoverHandle(entry,prefix+name+'/',excluded)}catch(error){yield{scanError:prefix,scanErrorMessage:error.message}}}

// The order the viewer steps through. The new layout keeps the order that was on the wall when the
// work was opened, so a filter such as "not seen yet" does not change under the viewer.
function viewingList(kind){return $('drawer').classList.contains('open')?drawerItems():window.flowQueue?.(kind)||filterCollections(getSortedCatalogueItems(libraries[kind],state.sortMode))}
function drawerItems(){
 let kind=state.current?.type||state.kind,cat=libraries[kind],query=$('folderSearch').value.trim().toLocaleLowerCase(),scope=$('folderScope').value;
 const sorted=filterCollections(getSortedCatalogueItems(cat,state.sortMode));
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
function applySingleZoom(){if(!state.single||state.current?.type!=='comic')return;const stage=$('stage'),img=stage.querySelector('.page'),frame=stage.querySelector('.page-frame');if(!img||!frame||!img.naturalWidth)return;const styles=getComputedStyle(stage),width=stage.offsetWidth-parseFloat(styles.paddingLeft)-parseFloat(styles.paddingRight)-parseFloat(styles.borderLeftWidth)-parseFloat(styles.borderRightWidth),height=stage.offsetHeight-parseFloat(styles.paddingTop)-parseFloat(styles.paddingBottom)-parseFloat(styles.borderTopWidth)-parseFloat(styles.borderBottomWidth);const row=[...frame.querySelectorAll('.page')];if(row.length>1){const ratio=row.reduce((sum,el)=>sum+el.naturalWidth/el.naturalHeight,0),tall=Math.min(height,width/ratio)*(state.singleZoom||1);for(const el of row){el.style.height=tall+'px';el.style.width=tall*el.naturalWidth/el.naturalHeight+'px'}frame.style.width=Math.max(width,tall*ratio)+'px';frame.style.height=Math.max(height,tall)+'px';syncReaderSize();return}let fit=Math.min(width/img.naturalWidth,height/img.naturalHeight),z=state.singleZoom||1,w=img.naturalWidth*fit*z,h=img.naturalHeight*fit*z;img.style.width=w+'px';img.style.height=h+'px';frame.style.width=Math.max(width,w)+'px';frame.style.height=Math.max(height,h)+'px';syncReaderSize();}
function initLibraryFeatures(){let previous={};try{previous=JSON.parse(localStorage.getItem('player-settings-v2')||'{}')}catch{}libraries.comic.settings=previous.comic||{};libraries.video.settings=previous.video||{};libraries.novel.settings=previous.novel||{};const cat=activeCatalogue();cat.items=state.items;indexCatalogue(cat);cat.demo=state.demo;cat.loaded=state.demo;cat.rootName='示範書庫';state.drawerWidth=libraries.comic.settings.drawerWidth||440;state.singleZoom=libraries.comic.settings.singleZoom||1;Object.assign(state,libraries.comic.settings);state.step=validVideoStep(libraries.video.settings.step,saved.step);syncVideoStep();render();
 $('drawerSide').onchange=e=>{state.drawerSide=e.target.value;applyDrawerPosition();persist()};applyDrawerPosition();
 let folderSearchTimer=0;
 $('stage').addEventListener('scroll',()=>{if(state.single||state.current?.type!=='comic')return;noteStripScroll();scheduleStrip()},{passive:true});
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
 $('pathForm').onsubmit=e=>{e.preventDefault();let path=$('pathInput').value.trim();if(!path)return;if(window.chrome?.webview){chrome.webview.postMessage({action:'open-path',kind:state.kind,path});$('pathDialog').close()}else announce('直接路徑請使用EXE；HTML版本請選擇資料夾。')};$('closePath').onclick=()=>$('pathDialog').close();
 window.previewAPI.metrics=()=>Object.fromEntries(Object.entries(libraries).map(([k,v])=>[k,{...v.metrics,items:v.items.length,loading:v.loading,rootKey:v.rootKey}]));window.previewAPI.stopScan=stopScan;
}

let pageRange=null,pageWindowBusy=false,pageRangeBook=null;
function makePageNode(item,index){
 const page=item.pages[index];page.ownerId=item.id;
 const ready=readerPool.get(page);
 let img;
 if(ready?.ready&&!ready.img.isConnected){img=ready.img;readerPool.delete(page);img.removeAttribute('style')}
 else{
  img=new Image();img.decoding='async';img.className='page';
  if(page.url)img.src=page.url;
  else{img.src=placeholder;img.dataset.wait='1';if(item._pageRatio)img.style.aspectRatio=item._pageRatio}
 }
 img.dataset.page=index;img.alt='第 '+(index+1)+' 頁';
 return img;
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
  pressables(stage);
  if(anchorEl&&beforeTop!==null&&anchorEl.isConnected){
   const delta=anchorEl.getBoundingClientRect().top-beforeTop;
   if(Math.abs(delta)>.5)stage.scrollTop+=delta;
  }
  requestAnimationFrame(()=>{pageWindowBusy=false});
  scheduleStrip();
  return;
 }
 pageRange={start,end};pageRangeBook=item;
 const strip=document.createDocumentFragment();
 if(start>0)strip.append(makeEdgeNode('previous-block','載入前段頁面'));
 for(let index=start;index<end;index++)strip.append(makePageNode(item,index));
 if(end<item.pages.length)strip.append(makeEdgeNode('next-block','載入後段頁面'));
 stage.replaceChildren(strip);pressables(stage);scheduleStrip();
 if(anchor){const target=stage.querySelector(`[data-page="${anchor.index}"]`);if(target)stage.scrollTop=target.offsetTop-stage.offsetTop-anchor.top}
 requestAnimationFrame(()=>{pageWindowBusy=false});
}
function shiftPageBlock(direction){
 if(!pageRange||state.current?.type!=='comic')return;
 const stage=$('stage'),stageTop=stage.getBoundingClientRect().top;
 let visible=null;
 for(const el of stage.children){if(el.dataset.page!==undefined&&el.getBoundingClientRect().bottom>stageTop){visible=el;break}}
 const anchor=visible?{index:Number(visible.dataset.page),top:visible.getBoundingClientRect().top-stageTop}:null;
 let {start,end}=pageRange;
 const at=anchor?.index??state.page; // never drop the page being read, however short the pages are
 if(direction>0){end=Math.min(state.current.pages.length,end+24);if(end-start>80)start=Math.max(start,Math.min(end-80,at-10))}
 else{start=Math.max(0,start-24);if(end-start>80)end=Math.min(end,Math.max(start+80,at+20))}
 renderContinuousBlock(start,end,anchor);
}
function managePageWindow(){if(pageWindowBusy)return true;if(!pageRange||state.single)return false;const stage=$('stage'),{ahead}=stripReach();if(stage.scrollTop+stage.clientHeight>stage.scrollHeight-ahead&&pageRange.end<state.current.pages.length){shiftPageBlock(1);return true}if(stage.scrollTop<stage.clientHeight&&stripSpeed<=0&&pageRange.start>0){shiftPageBlock(-1);return true}return false}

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
    if(meta&&item.type==='video'){
     const place=meta.querySelector('.book-place'),length=meta.querySelector('.video-length'),text=videoLengthText(item),where=videoPlace(item);
     if(place.textContent!==where)place.textContent=place.title=where;
     if(length.textContent!==text)length.textContent=text;
    }else if(meta){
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
// Pages are decoded into detached images before they are needed; a page is only put on
// screen once it can be painted, so the previous picture stays until then.
const readerPool=new Map();
let readerView=null,readerBusy=0,readerSettle=0,readerSettled=false,readerIdle=0,bookDirection=1;
const READER_BYTES=(navigator.deviceMemory||8)<8?80e6:160e6;
function startPageIndex(item){return Math.max(0,Math.min(state.progress[item.id]?.page||0,(item.pages?.length||1)-1))}
function cancelReaderPreload(){readerView=null;clearTimeout(readerSettle);readerSettled=false}
function emptyReaderPool(){clearTimeout(readerIdle);cancelReaderPreload();readerPool.clear()}
function restReader(){cancelReaderPreload();clearTimeout(readerIdle);readerIdle=setTimeout(()=>{if(!readerView)readerPool.clear()},20000)}
function noteReaderPosition(item,index){
 clearTimeout(readerIdle);
 if(readerView?.item!==item)readerView={item,index,direction:1,shown:null};
 readerView.direction=Math.sign(index-readerView.index)||readerView.direction;
 readerView.index=index;
 // Neighbouring books are only prepared once the reader has paused on a page.
 clearTimeout(readerSettle);readerSettled=false;
 readerSettle=setTimeout(()=>{readerSettled=true;pumpReader()},300);
}
function neighbourItem(offset){
 const item=state.current;if(!item)return null;
 const list=viewingList(item.type);
 const index=list.findIndex(i=>i.id===item.id);
 return index<0?null:list[index+offset]||null;
}
// Two or three pages side by side (new layout). A landscape scan is already a spread and stands alone.
function spreadSize(){return window.flowOn?.()&&state.single&&state.current?.type==='comic'?state.spread||1:1}
function spreadPages(item,index,size=spreadSize()){
 const shown=[index];
 if(item.pages[index]?._wide)return shown;
 for(let n=1;n<size&&index+n<item.pages.length&&!item.pages[index+n]._wide;n++)shown.push(index+n);
 return shown;
}
function spreadStep(direction){
 const size=spreadSize(),item=state.current,page=state.page;
 if(size===1)return direction;
 if(direction>0){const n=spreadPages(item,page).length;return page+n>=item.pages.length?0:n}
 for(let n=Math.min(size,page);n>1;n--)if(spreadPages(item,page-n).length===n)return -n;
 return page?-1:0;
}
// How far a turn goes depends on which neighbours are landscape. Until their sizes are known the turn waits.
let heldTurns=null;
function holdTurn(direction){
 const size=spreadSize(),item=state.current,page=state.page;
 if(heldTurns?.item===item&&heldTurns.page===page){heldTurns.list.push(direction);if(heldTurns.list.length>12)heldTurns.list.length=12;return true}
 const from=direction>0?page:Math.max(0,page-size),to=direction>0?Math.min(item.pages.length,page+size):page;
 if(!item.pages.slice(from,to).some(p=>p._wide===undefined))return false;
 const held=heldTurns={item,page,list:[direction],needs:()=>item.pages.slice(from,to)};
 if(readerView)readerView.direction=direction;
 pumpReader();
 // A disk that does not answer must not lock the book.
 setTimeout(()=>{if(heldTurns!==held)return;for(const p of item.pages.slice(from,to))p._wide??=false;releaseTurns()},2500);
 return true;
}
function releaseTurns(){
 const held=heldTurns;if(!held)return;
 heldTurns=null;if(held.item!==state.current||held.page!==state.page||spreadSize()===1)return;
 const list=held.list;
 while(list.length){
  changePage(list.shift(),undefined,false);
  if(heldTurns){heldTurns.list.push(...list.slice(0,12-heldTurns.list.length));return}
 }
}
function showSpread(view){
 const item=view.item,indexes=spreadPages(item,state.page),entries=indexes.map(i=>readerPool.get(item.pages[i]));
 if(entries.some(e=>!e?.ready&&!e?.failed))return;
 const stage=$('stage'),nodes=entries.map((entry,n)=>{
  if(entry.ready){entry.img.style.aspectRatio='';entry.img.alt='第 '+(indexes[n]+1)+' 頁';return entry.img}
  const note=document.createElement('p');note.textContent='第 '+(indexes[n]+1)+' 頁讀取失敗';return note;
 });
 if(state.rtl)nodes.reverse();
 let frame=stage.querySelector('.page-frame');
 if(!frame||stage.children.length!==1){frame=document.createElement('div');frame.className='page-frame';stage.replaceChildren(frame)}
 if(nodes.length!==frame.childNodes.length||nodes.some((node,n)=>node!==frame.childNodes[n]))frame.replaceChildren(...nodes);
 if(!view.shown)stage.scrollTop=stage.scrollLeft=0;
 view.shown=item.pages[state.page];view.shownPages=new Set(indexes.map(i=>item.pages[i]));
 applySingleZoom();updatePageLabel();
}
function renderSinglePage(item){
 const changed=readerView?.item!==item,index=state.page,page=item.pages[index];
 noteReaderPosition(item,index);
 if(!page)return;
 const entry=readerPool.get(page);
 if(entry?.failed)readerPool.delete(page);
 if(entry?.ready)showSinglePage(readerView,page,entry.img);
 else if(changed&&$('stage').querySelector('.page-frame')){
  // A sleeping disk can take seconds: do not keep the old book under the new title that long.
  const view=readerView;
  setTimeout(()=>{if(readerView===view&&!view.shown&&state.single&&state.current===item)$('stage').querySelector('.page-frame')?.replaceChildren()},350);
 }
 pumpReader();
}
function showSinglePage(view,page,img){
 if(!view||view!==readerView||!state.single||state.current!==view.item)return;
 if(spreadSize()>1){showSpread(view);return}
 if(view.item.pages[state.page]!==page)return;
 const stage=$('stage');
 let frame=stage.querySelector('.page-frame');
 if(!frame||stage.children.length!==1){
  frame=document.createElement('div');frame.className='page-frame';
  stage.replaceChildren(frame);
 }
 img.removeAttribute('data-page');img.removeAttribute('data-media');img.style.aspectRatio='';
 if(frame.firstChild!==img||frame.childNodes.length>1)frame.replaceChildren(img);
 if(!view.shown)stage.scrollTop=stage.scrollLeft=0;
 view.shown=page;view.shownPages=null;
 img.alt='第 '+(state.page+1)+' 頁';
 applySingleZoom();
}
function wantedPages(){
 const view=readerView,wanted=[];
 if(!view||state.current!==view.item)return wanted;
 const {item,index,direction}=view,add=(book,i)=>{const page=book?.pages?.[i];if(page&&!wanted.some(w=>w.page===page))wanted.push({page,item:book,index:i})};
 let nearReady=true;
 if(state.single){
  const size=spreadSize(),shown=spreadPages(item,index);
  for(const i of shown)add(item,i);
  if(size>1){
   const entries=shown.map(i=>readerPool.get(item.pages[i]));
   if(entries.some(e=>!e?.ready&&!e?.failed))return wanted;
   const bytes=entries.reduce((sum,e)=>sum+(e.ready?e.img.naturalWidth*e.img.naturalHeight*4:0),0)/shown.length||1,room=Math.floor(READER_BYTES/bytes)-shown.length,ahead=Math.max(size,Math.min(size*2,room)),edge=direction>0?shown[shown.length-1]:index;
   for(let n=1;n<=ahead;n++)add(item,edge+n*direction);
   if(bytes*size<48e6)for(let n=1;n<=size;n++)add(item,(direction>0?index:shown[shown.length-1])-n*direction);
   nearReady=wanted.every(w=>{const e=readerPool.get(w.page);return e?.ready||e?.failed});
  }else{
  const current=readerPool.get(item.pages[index]);
  // The page being waited for has the disk to itself.
  if(!current?.ready)return wanted;
  const bytes=current.img.naturalWidth*current.img.naturalHeight*4,ahead=Math.max(1,Math.min(4,Math.floor(READER_BYTES/Math.max(1,bytes))));
  for(let n=1;n<=ahead;n++)add(item,index+n*direction);
  if(bytes<48e6)add(item,index-direction);
  nearReady=wanted.every(w=>{const e=readerPool.get(w.page);return e?.ready||e?.failed});
  }
 }else nearReady=!continuousBusy();
 if(readerSettled)for(const offset of [bookDirection,-bookDirection]){
  const next=neighbourItem(offset);
  if(next?.type==='comic'&&!next.demo){
   const page=next.pages[startPageIndex(next)];
   if(nearReady||readerPool.has(page))add(next,startPageIndex(next));
  }
 }
 return wanted;
}
function pumpReader(){
 if(!readerView)return;
 const wanted=wantedPages(),pages=new Set(wanted.map(w=>w.page)),view=readerView;
 const size=spreadSize(),visible=state.single?spreadPages(view.item,view.index):[];
 const waiting=state.single&&visible.some(i=>{const e=readerPool.get(view.item.pages[i]);return !e?.ready&&!(size>1&&e?.failed)});
 let spare=4,spareBytes=READER_BYTES;
 for(const [page,entry] of [...readerPool].reverse()){
  if(pages.has(page)||page===view.shown||view.shownPages?.has(page)||entry.loading)continue;
  // While moving fast keep a few recent pages: the reader may turn straight back.
  const same=entry.item.id===view.item.id,near=same?waiting&&Math.abs(entry.index-view.index)<=2+size:waiting||!readerSettled;
  if(entry.ready&&near&&spare>0&&spareBytes>0){spare--;spareBytes-=entry.img.naturalWidth*entry.img.naturalHeight*4;continue}
  readerPool.delete(page);
 }
 // A background rescan can replace the book while its page was being decoded.
 if(state.single&&state.current===view.item){
  const page=view.item.pages[state.page],entry=readerPool.get(page);
  if(size>1){if(view.shown!==page||visible.some(i=>!view.shownPages?.has(view.item.pages[i])))showSpread(view)}
  else if(entry?.ready&&view.shown!==page)showSinglePage(view,page,entry.img);
 }
 wanted.forEach((want,order)=>{
  if(readerPool.has(want.page))return;
  // One extra slot for the requested page, so stale preloads never delay it.
  if(readerBusy>=(order<visible.length&&waiting?3:2))return;
  loadReaderImage(want);
 });
}
async function loadReaderImage({page,item,index}){
 const img=new Image(),entry={item,index,img,loading:true,ready:false,failed:false};
 readerPool.set(page,entry);readerBusy++;
 const requested=()=>state.single&&readerView&&readerView.item===state.current&&(state.current.pages[state.page]===page||spreadSize()>1&&spreadPages(state.current,state.page).some(i=>state.current.pages[i]===page));
 try{
  page.ownerId=item.id;
  const file=page.url?null:await resolveFile(page);
  if(readerPool.get(page)!==entry)return;
  // Paged past while the disk was busy: do not read it for nothing.
  if(!requested()&&readerView?.item===item&&state.single&&Math.abs(readerView.index-index)>2+spreadSize()*3){readerPool.delete(page);return}
  img.decoding='async';img.className='page';img.fetchPriority=requested()?'high':'low';
  img.src=page.url||rememberBlob(page,file);
  await img.decode();
  entry.ready=true;page._wide=img.naturalWidth>img.naturalHeight*1.15;
  if(requested())showSinglePage(readerView,page,img);
  else{const metrics=activeCatalogue().metrics;metrics.preloadedPages=(metrics.preloadedPages||0)+1}
 }catch(error){
  entry.failed=true;page._wide=false;
  if(requested()&&spreadSize()>1){announce('圖片讀取失敗：'+page.name);showSpread(readerView)}
  else if(requested()){
   const message='圖片讀取失敗：'+page.name+'（'+error.message+'）';
   $('stage').textContent=message;readerView.shown=null;announce(message);
  }
 }finally{
  entry.loading=false;readerBusy--;
  if(heldTurns?.item===item&&heldTurns.needs().every(p=>p._wide!==undefined))releaseTurns();
  pumpReader();
 }
}

// Continuous reading: load by distance from the viewport and scroll speed. The stage is its
// own scroller, so an IntersectionObserver margin would not reach beyond its edges.
let stripLoading=0,stripFrame=0,stripSpeed=0,stripTop=0,stripTime=0;
function noteStripScroll(){
 const now=performance.now(),top=$('stage').scrollTop,elapsed=now-stripTime;
 if(elapsed>0&&elapsed<200)stripSpeed=stripSpeed*.7+(top-stripTop)/elapsed*1000*.3;else stripSpeed=0;
 stripTop=top;stripTime=now;
}
function stripReach(){
 const speed=performance.now()-stripTime<250?stripSpeed:0;
 return {speed,ahead:Math.min(14000,Math.max($('stage').clientHeight*2.5,Math.abs(speed)*2.5))};
}
function continuousBusy(){return stripLoading>0||Boolean($('stage').querySelector('img.page[data-wait]'))&&stripCandidates().length>0}
function stripCandidates(){
 const stage=$('stage'),view=stage.clientHeight,box=stage.getBoundingClientRect(),{speed,ahead}=stripReach(),down=speed>=0,found=[];
 for(const img of stage.querySelectorAll('img.page[data-wait="1"]')){
  const rect=img.getBoundingClientRect(),top=rect.top-box.top,below=top-view,above=-(top+rect.height);
  const distance=below>0?below:above>0?above:0,forward=below>0?down:!down;
  if(distance>(forward||!distance?ahead:view))continue;
  found.push({img,score:distance?distance*(forward?1:2)+1:0});
 }
 return found.sort((a,b)=>a.score-b.score);
}
function pumpStrip(){
 if(state.single||state.current?.type!=='comic'||!pageRange)return;
 const slots=ioSlots(2,4),visible=slots+1;
 if(stripLoading>=visible)return;
 for(const {img,score} of stripCandidates()){
  if(stripLoading>=(score?slots:visible))break;
  loadStripPage(img);
 }
}
function scheduleStrip(){if(!stripFrame)stripFrame=requestAnimationFrame(()=>{stripFrame=0;pumpStrip()})}
async function loadStripPage(img){
 const item=state.current,page=item?.pages[Number(img.dataset.page)];
 if(!page)return;
 img.dataset.wait='2';stripLoading++;
 try{
  const file=page.url?null:await resolveFile(page);
  if(!img.isConnected||state.current!==item){img.dataset.wait='1';return}
  img.src=page.url||rememberBlob(page,file);
  await img.decode();
  img.removeAttribute('data-wait');img.style.aspectRatio='';
  item._pageRatio=img.naturalWidth/img.naturalHeight;
 }catch(error){
  if(img.isConnected&&state.current===item){img.dataset.wait='failed';announce('圖片讀取失敗：'+page.name+'（'+error.message+'）')}
 }finally{
  stripLoading--;
  if(state.current&&!state.single){scheduleStrip();if(!stripLoading)pumpReader()}
 }
}

function relativeWithin(path,parent){path=(path||'').replace(/\/$/,'').toLocaleLowerCase();parent=(parent||'').replace(/\/$/,'').toLocaleLowerCase();return path===parent||path.startsWith(parent+'/')}
function excludedItem(cat,item){const path=item.type==='comic'?item.folder:item.path;return(cat.excludedFolders||[]).some(parent=>relativeWithin(path,parent))||(cat.removedPaths||[]).some(entry=>entry.directory?relativeWithin(path,entry.path):path===entry.path)}

function compareLibraryItems(a,b,mode=state.sortMode||'name-asc'){
 const byName=()=>nat.compare(folderDisplay(a).title,folderDisplay(b).title)||nat.compare(a._sortKey||(a.folder+'/'+a.title),b._sortKey||(b.folder+'/'+b.title))||nat.compare(a.id,b.id);
 if(mode==='name-desc')return-byName();
 if(mode==='favorites-first'){const difference=Number(isFavorite(b))-Number(isFavorite(a));if(difference)return difference}
 if(mode==='pages-desc'||mode==='pages-asc'){const difference=(a.pages?.length||0)-(b.pages?.length||0);if(difference)return mode==='pages-desc'?-difference:difference}
 if(mode==='newest'){const difference=itemTime(b)-itemTime(a);if(difference)return difference}
 if(mode==='recent'){const difference=(window.recentRank?.(b)||0)-(window.recentRank?.(a)||0);if(difference)return difference}
 return byName();
}
// Listed with the file names already; nothing is read for it. For a comic it is the first page's time.
function itemTime(item){return item.mtime??item.pages?.[0]?.mtime??0}
function getSortedCatalogueItems(cat,mode=state.sortMode||'name-asc'){
 const favVer=mode==='favorites-first'?favoriteVersion:0;
 const key=cat.version+':'+mode+':'+favVer+':'+(mode==='recent'?window.recentVersion||0:0);
 if(cat._sortCache&&cat._sortCache.key===key)return cat._sortCache.list;
 const list=[...cat.items].sort((a,b)=>compareLibraryItems(a,b,mode));
 cat._sortCache={key,list};
 return list;
}
function orderedLibraryItems(items,mode=state.sortMode||'name-asc'){
 for(const cat of Object.values(libraries))if(cat.items===items)return getSortedCatalogueItems(cat,mode);
 return [...items].sort((a,b)=>compareLibraryItems(a,b,mode));
}
function syncShelfSort(){const allowed=['name-asc','name-desc','newest','recent','favorites-first',...(state.kind==='comic'?['pages-desc','pages-asc']:[])];if(!allowed.includes(state.sortMode))state.sortMode='name-asc';$('shelfSort').querySelectorAll('[data-comic-sort]').forEach(option=>{option.hidden=state.kind!=='comic';option.disabled=state.kind!=='comic'});$('shelfSort').value=state.sortMode}
