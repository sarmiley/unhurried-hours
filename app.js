'use strict';
const $=id=>document.getElementById(id), nat=new Intl.Collator('zh-Hant',{numeric:true,sensitivity:'base'});
const KIND_TEXT={comic:{library:'我的書庫',all:'所有圖冊',unit:'本',noun:'漫畫',items:'本圖冊'},video:{library:'我的片庫',all:'所有影片',unit:'部',noun:'影片',items:'部影片'},novel:{library:'我的小說',all:'所有小說',unit:'本',noun:'小說',items:'本小說'}};
const icon=name=>`<svg class="i" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const escapeHTML=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let saved={};try{saved=JSON.parse(localStorage.getItem('player-design-settings')||'{}')}catch{}
try{const latest=JSON.parse(localStorage.getItem('player-progress-v1')||'null');if(latest&&typeof latest==='object')saved.progress=latest}catch{}
const state={kind:'comic',items:[],filter:'all',query:'',demo:true,current:null,page:0,single:saved.single??true,width:saved.width||700,step:saved.step||5,speed:saved.speed||1,readSpeed:saved.readSpeed||90,autoplay:saved.autoplay??true,smooth:saved.smooth??true,hideControls:saved.hideControls??true,cover:saved.cover||210,singleZoom:1,drawerWidth:440,loading:false,progress:saved.progress||{},limit:80,offset:0,sortMode:'name-asc'};
let video=null,hideTimer,toastTimer,persistTimer=0,autoFrame=0,lastFrame=0,autoReading=false,autoScrollPos=0,importToken=0,activeURLs=new Set(),lastMutedIcon=null,lastChromeAt=0,filteredCache=null;
// Reading progress has its own key and is written at most every ten seconds (and when a viewer
// or the program closes); settings are written only when one of them really changed.
let progressTimer=0,progressDirty=false,lastSettings='',progressBase={...state.progress};
function persist(){
 clearTimeout(persistTimer);persistTimer=0;
 try{
  const kinds=JSON.stringify(settingsSnapshot()),shared={single:state.single,width:state.width,step:state.step,speed:state.speed,readSpeed:state.readSpeed,autoplay:state.autoplay,smooth:state.smooth,hideControls:state.hideControls,cover:state.cover},sign=kinds+JSON.stringify(shared);
  if(sign===lastSettings)return;
  localStorage.setItem('player-settings-v2',kinds);
  localStorage.setItem('player-design-settings',JSON.stringify({...shared,progress:state.progress}));
  lastSettings=sign;
 }catch{}
}
function schedulePersist(){if(persistTimer)return;persistTimer=setTimeout(persist,600)}
function flushProgress(){
 clearTimeout(progressTimer);progressTimer=0;
 if(progressDirty)try{
  // Another window may have saved since: take its entries and put only our own changes on top.
  let merged={};try{merged=JSON.parse(localStorage.getItem('player-progress-v1')||'null')||{...progressBase}}catch{}
  for(const id in state.progress)if(state.progress[id]!==progressBase[id]||!(id in merged))merged[id]=state.progress[id];
  localStorage.setItem('player-progress-v1',JSON.stringify(merged));
  state.progress=merged;progressBase={...merged};progressDirty=false;
 }catch{}
 if(persistTimer)persist();
}
function scheduleProgress(){progressDirty=true;if(!progressTimer)progressTimer=setTimeout(flushProgress,10000)}
function announce(message){$('toast').textContent=message;$('toast').classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').classList.remove('show'),3200)}
function pressables(root=document){root.querySelectorAll('button:not(.ui-press)').forEach(b=>b.classList.add('ui-press','ui-focus','ui-press--on-dark'));root.querySelectorAll('input:not(.ui-focus),select:not(.ui-focus),a:not(.ui-focus)').forEach(el=>el.classList.add('ui-focus'));if(!window._pressKitReady){window.BetterUI?.init(document);window._pressKitReady=true}}
function poster(title,subtitle,index,page=0){
 const palettes=[['#dedbd4','#b5aea0','#252525'],['#b8c7c3','#526b66','#172a26'],['#c44d3e','#2b2727','#f2e6d1'],['#d4c6ab','#333b4a','#f4e8d0'],['#d8dce0','#526174','#202a3b'],['#b8a9b8','#5c4761','#f7ecef']];
 const [paper,ink,text]=palettes[index%palettes.length];const n=String(page+1).padStart(2,'0');
 // Original vector editorial covers; intentionally marked demonstration content in the UI.
 const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="720" height="960" viewBox="0 0 720 960"><rect width="720" height="960" fill="${paper}"/><rect x="44" y="44" width="632" height="872" fill="none" stroke="${text}" opacity=".35"/><path d="M44 620 676 240V460L44 840Z" fill="${ink}"/><circle cx="490" cy="370" r="154" fill="${ink}"/><circle cx="490" cy="370" r="98" fill="${paper}"/><path d="M44 620H676M44 636H676M44 652H676M44 668H676M44 684H676M44 700H676" stroke="${text}" opacity=".4"/><text x="82" y="118" font-family="Segoe UI,sans-serif" font-size="22" letter-spacing="3" fill="${text}">LOCAL / EDITIONS</text><text x="78" y="245" font-family="Microsoft JhengHei,sans-serif" font-size="74" font-weight="700" fill="${text}">${title}</text><text x="82" y="817" font-family="Microsoft JhengHei,sans-serif" font-size="26" fill="${text}">${subtitle}</text><text x="82" y="870" font-family="Segoe UI,sans-serif" font-size="22" fill="${text}">VOLUME ${String(index+1).padStart(2,'0')} / ${n}</text><text x="610" y="870" text-anchor="end" font-family="Segoe UI,sans-serif" font-size="62" fill="${text}">${n}</text></svg>`;
 return 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);
}
function demo(){if(state.kind!=='comic'){announce(state.kind==='video'?'影片請開啟自己的本機資料夾。':'小說請開啟自己的本機資料夾（TXT、Word、EPUB）。');return}clearTimeout(toastTimer);$('toast').classList.remove('show');stopViewer();importToken++;revokeURLs();state.demo=true;state.items=['山與海','靜物練習','午後散步','遠方來信','城市留白','雨的形狀'].map((title,i)=>({id:'demo/'+i,title,folder:'示範圖冊',type:'comic',demo:true,index:i,pages:Array.from({length:8},(_,p)=>({name:`${p+1}.svg`,url:poster(title,['空間與形狀','一段安靜的時間','日常的幾何'][p%3],i,p)}))}));$('rootName').textContent='示範書庫';let cat=activeCatalogue();cat.token++;cat.waiters.splice(0).forEach(r=>r());cat.items=state.items;indexCatalogue(cat);cat.demo=true;cat.loaded=true;cat.loading=false;cat.status='';cat.rootName='示範書庫';cat.rootKey='';state.loading=false;render()}
function filtered(){
 const cat=activeCatalogue();
 const favVer=(state.filter==='favorites'||state.sortMode==='favorites-first')?favoriteVersion:0;
 const progVer=(state.filter==='reading'||state.filter==='new')?progressVersion:0;
 const key=[state.kind,cat.version,state.sortMode,state.filter,state.query,favVer,progVer,state.sortMode==='recent'?window.recentVersion||0:0,window.flowQueryKey?.()||''].join('|');
 if(filteredCache&&filteredCache.key===key&&cat.items===state.items)return filteredCache.list;
 const base=(cat.items===state.items)?getSortedCatalogueItems(cat,state.sortMode):orderedLibraryItems(state.items,state.sortMode);
 const matching=(!state.query&&state.filter==='all')?base:base.filter(i=>i.type===state.kind&&(!state.query||(window.flowMatch?.(i)??(i._search||(i.title+' '+i.folder).toLocaleLowerCase()).includes(state.query)))&&(state.filter==='all'||(state.filter==='favorites'?isFavorite(i):state.filter==='reading'?Boolean(state.progress[i.id]):!state.progress[i.id])));
 const list=filterCollections(matching,true);
 filteredCache={key,list};
 return list;
}
function mediaURL(page){return page.url||(page.file?rememberBlob(page,page.file):placeholder)}
function bookCard(i){const disp=folderDisplay(i),title=escapeHTML(disp.title);return `<div class="book-entry" data-card-key="${escapeHTML(i.id)}"><button class="book ui-press--surface" data-open="${escapeHTML(i.id)}" aria-label="開啟 ${title}"><span class="cover-wrap">${cover(i)}<span class="cover-play">${icon(i.type==='comic'?'book':i.type==='novel'?'text':'play')}</span></span><span class="book-title">${title}</span><span class="book-meta">${i.type==='video'?videoMeta(i):i.type==='novel'?escapeHTML(novelCardMeta(i)):(disp.title!==i.title?escapeHTML(i.title)+' · ':'')+i.pages.length+' 頁'+(state.progress[i.id]?' · 已有進度':'')}</span></button>${favoriteButton(i)}<button class="group-edit" title="加入群組或標籤" aria-label="加入群組或標籤">＋</button></div>`}
function cover(item){return item.type==='comic'?picture(item.pages[0],'','',true):item.type==='novel'?novelCover(item):videoCover(item)}
function render(){if(shelfPointerHeld){shelfRenderDeferred=true;return}shelfDirty=false;const focused=document.activeElement?.closest?.('[data-open]')?.dataset.open;activeCatalogue().filter=state.filter;activeCatalogue().query=state.query;activeCatalogue().offset=state.offset;
 $('brand').textContent='慢讀隨映';$('libraryTitle').textContent=KIND_TEXT[state.kind].library;$('shelfTitle').textContent=KIND_TEXT[state.kind].all;$('demoLabel').hidden=!state.demo;$('demoLabel').textContent='示範圖冊';document.querySelectorAll('[data-kind]').forEach(b=>{const yes=b.dataset.kind===state.kind;b.classList.toggle('active',yes);b.setAttribute('aria-pressed',yes)});
 document.querySelectorAll('[data-filter]').forEach(b=>{let yes=b.dataset.filter===state.filter;b.classList.toggle('active',yes);b.setAttribute('aria-pressed',yes)});
 syncCollectionFilter();$('grid').style.setProperty('--cover-width',state.cover+'px');$('coverSize').value=state.cover;
 syncShelfSort();let list=filtered();$('itemCount').textContent=`${list.length.toLocaleString()} ${KIND_TEXT[state.kind].unit}`;$('grid').classList.toggle('video-grid',state.kind==='video');$('grid').classList.toggle('novel-grid',state.kind==='novel');
 renderLibraryView(list);
 $('empty').hidden=list.length>0||!$('folderGrid').hidden||state.loading;$('emptyTitle').textContent=state.filter==='favorites'&&!state.query?'還沒有收藏的'+KIND_TEXT[state.kind].noun:(state.query||state.filter!=='all')?'沒有符合的項目':'開啟你的'+KIND_TEXT[state.kind].noun+'資料夾';$('emptyCopy').textContent=state.filter==='favorites'&&!state.query?'點封面右上角的星星，就能加入我的最愛。':(state.query||state.filter!=='all')?'試試其他名稱，或清除搜尋條件。':state.kind==='novel'?'支援 TXT、Word（.docx）與 EPUB，也可以直接把檔案或資料夾拖進來。':'也可以直接把本機檔案或資料夾拖進來。';$('more').hidden=true;$('previousShelf').hidden=true;$('shelfPage').textContent=list.length?`${Math.floor((state.offset||0)/80)+1} / ${Math.ceil(list.length/80)}`:'';
 const resumes=[];for(let idx=0;idx<list.length&&resumes.length<2;idx++)if(state.progress[list[idx].id])resumes.push(list[idx]);
 $('resumeSection').hidden=!resumes.length||inFolderOverview()||listLayout||selecting;$('resumeCount').textContent=`${resumes.length} 項`;
 syncShelfCards($('resumeGrid'),resumes.map(i=>{let p=state.progress[i.id],disp=folderDisplay(i);let fraction=i.type==='comic'?(p.page+1)/i.pages.length:i.type==='novel'?Math.min(1,p.percent||0):Math.min(1,p.time/(p.duration||1));return `<button class="resume-card" data-open="${escapeHTML(i.id)}"><span class="resume-art">${cover(i)}</span><span class="resume-copy"><strong>${escapeHTML(disp.title)}</strong><span class="muted">${i.type==='novel'?'繼續閱讀 · '+escapeHTML((NOVEL_FORMAT_LABEL[novelExt(i)]||'TXT')):i.type==='comic'?'繼續閱讀'+(disp.title!==i.title?' · '+escapeHTML(i.title):''):'繼續播放'}</span><span class="progress" style="display:block"><span style="width:${fraction*100}%"></span></span><span class="meta"><span>${i.type==='comic'?`第 ${p.page+1} / ${i.pages.length} 頁`:i.type==='novel'?`第 ${(p.chapter||0)+1} / ${p.chapters||1} 章 · ${Math.round((p.percent||0)*100)}%`:clock(p.time)}</span><span>${icon('play')}</span></span></span></button>`}).join(''));
 pressables($('grid'));pressables($('resumeGrid'));syncFavoriteButtons();hydrateMedia($('libraryView'));if(focused&&!state.current)document.querySelector(`[data-open="${CSS.escape(focused)}"]`)?.focus();const emptyButton=$('empty').querySelector('button');emptyButton.dataset.action=state.items.length?'reset-filter':'folder';emptyButton.textContent=state.items.length?'顯示全部':'選擇資料夾';
 if(collectionId&&!list.length&&!state.loading){
  $('emptyTitle').textContent='這個分類沒有符合的作品';
  $('emptyCopy').textContent='可以回上一層，或調整篩選條件。';
 }
 window.flowRender?.(list);
}
function switchKind(kind){activateKind(kind)}
function saveProgress(immediate=false){
 if(!state.current)return;
 const id=state.current.id,had=Boolean(state.progress[id]);
 if(state.current.type==='comic')state.progress[id]={page:state.page};
 else if(state.current.type==='novel'){const p=typeof novelProgress==='function'?novelProgress():null;if(p)state.progress[id]=p}
 else if(typeof compatibleSession!=='undefined'&&compatibleSession?.id===id&&!compatibleSession.keep)state.progress[id]={time:compatibleSession.time,duration:compatibleSession.duration};
 else if(video&&Number.isFinite(video.duration))state.progress[id]={time:video.currentTime||0,duration:video.duration};
 if(!had&&state.progress[id])progressVersion++;
 progressDirty=true;immediate?flushProgress():scheduleProgress();
}
const nativeSession=()=>typeof compatibleSession!=='undefined'?compatibleSession:null;
function openItem(id){clearTimeout(pictureTimer);resetSeek();syncVideoStep();cancelReaderPreload();const keepDrawer=$('drawer').classList.contains('open');abortThumbs();const item=findItemById(activeCatalogue(),id);if(!item)return;saveProgress();clearTimeout(videoAheadTimer);const comicHold=item.type==='comic'&&state.current?.type==='comic'&&state.single&&Boolean($('stage').querySelector('.page-frame')),nativeNext=item.type==='video'&&(MPV_ONLY_RE.test(item.path||item.name||item.title)||smoothRoute(item)),videoHold=item.type==='video'&&!nativeNext&&video?.isConnected?video:null;if(nativeNext&&window.handOverCompatibleVideo)handOverCompatibleVideo();else if(typeof stopCompatibleVideo==='function')stopCompatibleVideo();if(heldVideo&&heldVideo!==videoHold)releaseVideo(heldVideo);heldVideo=videoHold;if(ownNextVideo&&ownNextVideo.item.id!==item.id)dropNextVideo();if(typeof stopNovel==='function')stopNovel();stopAuto();if(video){if(videoHold)video.pause();else releaseVideo(video);video=null}state.current=item;pageRange=null;pageRangeBook=null;libraries[item.type].waiters.splice(0).forEach(resolve=>resolve());state.page=Math.min(state.progress[id]?.page||0,(item.pages?.length||1)-1);const disp=folderDisplay(item);$('viewerTitle').textContent=disp.title;$('viewerTitle').title=disp.detail;$('viewer').hidden=false;$('libraryView').inert=true;$('viewer').classList.remove('cinema');if(!comicHold&&!videoHold&&!window.nativeHandover?.())$('stage').innerHTML='';$('drawer').classList.remove('open');$('drawer').inert=true;document.body.style.overflow='hidden';$('comicDock').hidden=item.type!=='comic';$('videoDock').hidden=item.type!=='video';$('novelDock').hidden=item.type!=='novel';$('viewHint').textContent=item.type==='comic'?'↑↓ 切換圖冊　←→ 換頁　Home / End 首末頁　Esc 返回':item.type==='novel'?'←→ 換章　空白鍵 翻頁　+ / − 字級　T 目錄　Esc 返回':'↑↓ 切換影片　←→ 自訂秒數跳轉　空白鍵暫停　'+(window.chrome?.webview?'S 平滑播放　':'')+'Esc 返回';$('manageCurrent').title=item.type==='novel'?'封存或刪除這本小說':'封存或刪除目前項目';
 if(item.type==='comic'){renderPages()}else if(item.type==='novel'){openNovel(item)}else{openVideo(item)}if(keepDrawer){renderFolders();$('drawer').classList.add('open');$('drawer').inert=false}else foldersDirty=true;syncFavoriteButtons();$('stage').focus();showChrome();window.flowOpened?.(item);
}
function renderPages(){let item=state.current;if(!item||item.type!=='comic')return;$('viewer').classList.toggle('single',state.single);$('stage').classList.remove('video-stage','novel-stage','novel-vertical');$('stage').style.setProperty('--page-width',state.width+'px');$('modeButton').textContent=state.single?'單張顯示':'連續下拉';syncReaderSize();
 if(state.single){pageRange=null;pageRangeBook=null;renderSinglePage(item)}
 else{noteReaderPosition(item,state.page);renderContinuousBlock(Math.max(0,state.page-10),Math.min(item.pages.length,state.page+30))}
 updatePageLabel();if(!state.single)requestAnimationFrame(()=>scrollToPage(state.page));saveProgress();}
function updatePageLabel(){if(state.current?.type==='novel'){updateNovelLabels();return}const spread=state.current?.type==='comic'&&spreadSize()>1?spreadPages(state.current,state.page).length:1,shownPage=spread>1?`${state.page+1}–${state.page+spread}`:state.page+1;$('pageLabel').textContent=`${shownPage} / ${state.current?.pages?.length||1}`;window.flowPage?.();$('viewerCount').textContent=state.current?.type==='comic'?`${shownPage} / ${state.current.pages.length}`:'本機影片';}
function scrollToPage(n){let img=$('stage').querySelector(`[data-page="${n}"]`);if(img)$('stage').scrollTop=img.offsetTop-$('stage').offsetTop-parseFloat(getComputedStyle($('stage')).paddingTop)}
// Right-to-left books: the left side is the next page.
function readsLeft(){return Boolean(state.rtl&&state.single&&window.flowOn?.())}
function changePage(delta,absolute,revealControls=true){if(state.current?.type!=='comic')return;if(spreadSize()>1&&absolute===undefined){if(holdTurn(delta))return;delta=spreadStep(delta);if(!delta)return}else heldTurns=null;let target=Math.max(0,Math.min(state.current.pages.length-1,absolute??state.page+delta));if(target===state.page)return;state.page=target;if(state.single)renderPages();else{if(!pageRange||target<pageRange.start||target>=pageRange.end)renderPages();else scrollToPage(target);updatePageLabel();saveProgress()}if(revealControls)showChrome()}
function adjacent(dir){if(!state.current)return;let list=viewingList(state.current.type);let idx=list.findIndex(i=>i.id===state.current?.id);let next=list[idx+dir];bookDirection=dir;if(next)openItem(next.id);else announce(dir>0?'已是最後一項':'已是第一項')}
function renderFolders(){renderFolderNavigator()}
function smoothRoute(item){return Boolean(state.smooth&&window.chrome?.webview&&(libraries.video.rootKey||item.sourcePath))}
function toggleSmooth(){state.smooth=!state.smooth;persist();announce('平滑播放：'+(state.smooth?'開':'關'));const item=state.current;if(item?.type!=='video'||$('viewer').hidden||!(libraries.video.rootKey||item.sourcePath))return;openItem(item.id)}
async function openVideo(item){$('viewer').classList.remove('single');$('stage').classList.remove('novel-stage','novel-vertical');$('stage').classList.add('video-stage');const ahead=ownNextVideo?.item.id===item.id?ownNextVideo:null;ownNextVideo=null;const element=ahead?.element||document.createElement('video');video=element;if(ahead&&element.error&&typeof openCompatibleVideo==='function'&&openCompatibleVideo(item))return;element.preload=ahead?'auto':'metadata';if(item.thumbURL)element.poster=item.thumbURL;element.playsInline=true;element.setAttribute('aria-label',item.title);element.playbackRate=state.speed;element.volume=state.volume??1;element.muted=false;element.addEventListener('volumechange',syncVolume);syncVolume();placeVideo(element);let lastSavedBucket=-1;const syncDuration=()=>{$('videoSeek').max=element.duration||1};const begin=()=>{if(video!==element)return;if(element.videoWidth===0&&typeof openCompatibleVideo==='function'&&openCompatibleVideo(item))return;syncDuration();let old=state.progress[item.id]?.time||0;if(old<element.duration-3&&Math.abs(element.currentTime-old)>.5)element.currentTime=old;element.play().catch(()=>announce('按播放開始觀看'));scheduleVideoAhead()};if(element.readyState>=1)queueMicrotask(begin);else element.addEventListener('loadedmetadata',begin);element.addEventListener('durationchange',syncDuration);element.addEventListener('timeupdate',()=>{if(video!==element)return;if(!seekDragging){$('videoSeek').value=element.currentTime;$('videoClock').textContent=clock(element.currentTime)+' / '+clock(element.duration)}const bucket=Math.floor(element.currentTime/5);if(bucket!==lastSavedBucket){lastSavedBucket=bucket;saveProgress(false)}});element.addEventListener('play',syncPlay);element.addEventListener('pause',syncPlay);element.addEventListener('error',()=>{if(video===element){if(typeof openCompatibleVideo==='function'&&openCompatibleVideo(item))return;announce('此編碼需要慢讀隨映桌面版的相容播放核心。');$('videoClock').textContent='無法播放此編碼'}});element.addEventListener('ended',()=>{saveProgress(true);if(state.autoplay)adjacent(1)});updatePageLabel();if((MPV_ONLY_RE.test(item.path||item.name||item.title)||smoothRoute(item))&&typeof openCompatibleVideo==='function'&&openCompatibleVideo(item))return;if(state.smooth&&window.chrome?.webview&&!smoothRoute(item))announce('此檔案沒有磁碟路徑，平滑播放不適用');if(ahead)return;try{let file=await resolveFile(item);if(video!==element||state.current!==item)return;element.src=rememberBlob(item,file)}catch(error){if(video===element)announce('影片讀取失敗：'+error.message)}}
// WebView2-decoded files: the old picture stays until the next one can be painted.
let heldVideo=null,ownNextVideo=null,videoAheadTimer=0;
function releaseVideo(element){if(!element)return;element.pause();element.removeAttribute('src');element.load();element.remove()}
function dropNextVideo(){const next=ownNextVideo;ownNextVideo=null;if(next)releaseVideo(next.element)}
function placeVideo(element){
 const stage=$('stage');let placed=false;
 const place=()=>{
  if(placed)return;placed=true;
  const held=heldVideo;
  if(video===element){heldVideo=null;stage.replaceChildren(element);if(held&&held!==element)releaseVideo(held)}
 };
 if(!heldVideo||element.readyState>=2&&!element.seeking){place();return}
 const check=()=>{if(element.readyState>=2&&!element.seeking)place()};
 for(const type of ['loadeddata','seeked','canplay'])element.addEventListener(type,()=>setTimeout(check,0));
 element.addEventListener('error',place);setTimeout(place,1500);
}
// Shortly after playback starts, prepare the neighbour in the direction of travel.
function scheduleVideoAhead(){
 clearTimeout(videoAheadTimer);
 // The decoder that has just been left opens the next one: that costs next to nothing, so it need not
 // wait for whoever goes from one to the next to settle down.
 videoAheadTimer=setTimeout(async()=>{
  const current=state.current,next=current?.type==='video'?neighbourItem(bookDirection)||neighbourItem(-bookDirection):null;
  if(!next||next.demo)return;
  if(MPV_ONLY_RE.test(next.path||next.name||next.title)||smoothRoute(next)){dropNextVideo();window.prepareCompatibleVideo?.(next);warmNeighbours(current);return}
  if(ownNextVideo?.item.id===next.id)return;
  dropNextVideo();
  try{
   const file=await resolveFile(next);
   if(state.current!==current||ownNextVideo)return;
   const element=document.createElement('video');element.preload='auto';element.playsInline=true;element.muted=true;
   element.addEventListener('loadedmetadata',()=>{const old=state.progress[next.id]?.time||0;if(old>0&&old<element.duration-3)element.currentTime=old},{once:true});
   element.src=rememberBlob(next,file);ownNextVideo={item:next,element};
  }catch{}
 },nativeSession()?120:700);
}
// The two after that, and the one before, are at least in memory.
function warmNeighbours(current){
 const cat=libraries.video,list=viewingList('video'),at=list.findIndex(item=>item.id===current.id),way=bookDirection<0?-1:1;
 if(!window.nativeWarmVideos||at<0||!cat.rootKey||cat.rotational===false||cat.mutating)return;
 nativeWarmVideos([list[at+2*way],list[at+3*way],list[at-way]].filter(item=>item&&!item.demo).map((item,i)=>openingOf([item,i+1])),cat.rootKey);
}
function syncVolume(){const native=nativeSession(),muted=native?native.muted||state.volume===0:Boolean(video?.muted)||video?.volume===0,n=Math.round((video?.volume??state.volume??1)*100);$('videoVolume').value=n;$('volumeLabel').textContent=muted?'靜音':n+'%';$('muteButton').setAttribute('aria-label',muted?'恢復聲音':'靜音');$('muteButton').setAttribute('aria-pressed',muted);if(lastMutedIcon!==muted){lastMutedIcon=muted;$('muteButton').innerHTML='<svg class="i speaker-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4z"/>'+(muted?'<path d="m16 9 5 6m0-6-5 6"/>':'<path d="M15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/>')+'</svg>'}}
$('videoVolume').oninput=e=>{state.volume=Number(e.target.value)/100;if(video){video.volume=state.volume;video.muted=false}const native=nativeSession();if(native){native.muted=false;nativeCommand('volume',state.volume*100)}syncVolume();schedulePersist()};
$('videoVolume').onchange=()=>persist();
function isPaused(){const native=nativeSession();return native?native.paused:Boolean(video?.paused)}
function syncPlay(){const paused=isPaused();$('videoPlay').innerHTML=icon(paused?'play':'pause');$('videoPlay').setAttribute('aria-label',paused?'播放影片':'暫停影片')}
function clock(n){if(!Number.isFinite(n))return'0:00';n=Math.max(0,Math.floor(n));return Math.floor(n/60)+':'+String(n%60).padStart(2,'0')}
function toggleVideo(){if(nativeSession()){nativeCommand('toggle-pause');return}if(!video)return;video.paused?video.play().catch(()=>announce('目前無法播放影片')):video.pause()}
// A held arrow key repeats far faster than frames can be decoded: jump at once, then
// add up the following presses and apply them at most four times a second.
let seekPending=0,seekTimer=0,seekDragging=false;
function resetSeek(){clearTimeout(seekTimer);seekTimer=0;seekPending=0;seekDragging=false}
function applySeek(delta){if(nativeSession())nativeCommand('seek-relative',delta);else if(video&&Number.isFinite(video.duration))video.currentTime=Math.max(0,Math.min(video.duration,video.currentTime+delta))}
function flushSeek(){const delta=seekPending;seekPending=0;if(!delta){seekTimer=0;return}applySeek(delta);seekTimer=setTimeout(flushSeek,250)}
function seek(dir){seekPending+=dir*state.step;if(!seekTimer)flushSeek()}
function stopViewer(){clearTimeout(pictureTimer);clearTimeout(videoAheadTimer);releaseVideo(heldVideo);heldVideo=null;dropNextVideo();resetSeek();restReader();if(state.current?.type==='comic')$('stage').replaceChildren();saveProgress(true);if(typeof stopCompatibleVideo==='function')stopCompatibleVideo();if(typeof leaveNativeMode==='function')leaveNativeMode();if(typeof stopNovel==='function')stopNovel();stopAuto();if(video){video.pause();video.removeAttribute('src');video.load();video=null}state.current=null;pageRange=null;pageRangeBook=null;for(const cat of Object.values(libraries))cat.waiters.splice(0).forEach(resolve=>resolve());$('viewer').hidden=true;$('libraryView').inert=false;document.body.style.overflow='';clearTimeout(hideTimer);resetControlDrag();lastPointerX=lastPointerY=undefined;if(document.fullscreenElement)document.exitFullscreen().catch(()=>{});window.flowClosed?.();}
function closeViewer(){let id=state.current?.id;stopViewer();let index=filtered().findIndex(i=>i.id===id);if(index>=0)state.offset=Math.floor(index/80)*80;render();focusShelfItem(id)}
// Fullscreen always hides idle controls, including when a mouse-clicked
// button or slider still owns focus. Only a live interaction postpones it.
const chromeDelay=5000;
let controlPointer=null,dragControl=null,lastPointerX,lastPointerY,pictureTimer;
function scheduleChromeHide(){
 clearTimeout(hideTimer);
 if($('viewer').hidden||(!state.hideControls&&!document.fullscreenElement&&!$('viewer').classList.contains('host-fullscreen')))return;
 hideTimer=setTimeout(hideChrome,chromeDelay);
}
function hideChrome(){
 const viewer=$('viewer');
 if(viewer.hidden)return;
 const focus=document.activeElement;
 // A lost pointerup must not keep the controls pinned forever.
 // WebView2 may capture on the range thumb while the input stays :active.
 if(controlPointer!==null&&!dragControl?.matches(':active')&&!dragControl?.hasPointerCapture(controlPointer))resetControlDrag();
 if(controlPointer!==null||document.querySelector('dialog[open],.novel-panel.open')||
    $('drawer').classList.contains('open')){
  scheduleChromeHide();return;
 }
 if(viewer.contains(focus)&&focus!==$('stage'))$('stage').focus({preventScroll:true});
 clearTimeout(hideTimer);
 viewer.classList.add('cinema');
}
function showChrome(){
 if($('viewer').hidden)return;
 lastChromeAt=performance.now();
 $('viewer').classList.remove('cinema');
 scheduleChromeHide();
}
function onViewerPointer(e){
 if(!e.buttons&&controlPointer!==null)resetControlDrag();
 if(Math.abs(lastPointerX-e.screenX)<3&&Math.abs(lastPointerY-e.screenY)<3)return;
 lastPointerX=e.screenX;lastPointerY=e.screenY;
 if(state.current?.type==='video'||e.clientY<80||e.clientY>innerHeight-160){
  if($('viewer').classList.contains('cinema')||performance.now()-lastChromeAt>120)showChrome();
  else scheduleChromeHide();
 }
}
function resetControlDrag(){
 controlPointer=null;dragControl=null;seekDragging=false;
}
function releaseControlPointer(e){
 if(controlPointer===null||e.pointerId!==undefined&&e.pointerId!==controlPointer)return;
 resetControlDrag();showChrome();
}
// A double-click includes a first click. Wait for the second press
// before committing a pause and never carry a click to the next file.
function pictureClick(delay=500){
 clearTimeout(pictureTimer);
 $('stage').focus({preventScroll:true});showChrome();
 const source=nativeSession()||video;
 pictureTimer=setTimeout(()=>{
  if(source&&source===(nativeSession()||video))toggleVideo();
 },delay);
}
function pictureDoubleClick(){
 clearTimeout(pictureTimer);fullscreen();
}
function viewerStageClick(e){
 if(state.current?.type==='video'){
  if(e.target.closest('button,input,select,a'))return;
  if(e.detail<2)pictureClick();
  return;
 }
 showChrome();
}
function toggleDrawer(){let open=!$('drawer').classList.contains('open');if(open)renderFolders();$('drawer').classList.toggle('open',open);$('drawer').inert=!open;showChrome();if(open)$('folderList').querySelector('button')?.focus();else $('stage').focus()}
function settings(){if(state.current?.type==='novel'){toggleNovelPanel('type');return}const kind=state.current?.type||state.kind;$('settings').querySelector('h2').textContent=kind==='comic'?'漫畫閱讀設定':kind==='novel'?'小說書庫設定':'影片播放設定';document.querySelectorAll('#settings [data-media]').forEach(row=>row.hidden=row.dataset.media!==kind);showChrome();$('coverSetting').value=state.cover;$('step').value=state.step;$('quickStep').value=state.step;$('speed').value=state.speed;$('readSpeed').value=state.readSpeed;$('hideControls').checked=state.hideControls;$('autoplay').checked=state.autoplay;$('smoothPlayback').checked=state.smooth;$('smoothRow').hidden=$('autoplay').closest('.setting-row').hidden||!window.chrome?.webview;$('settings').showModal()}
function syncVideoStep(){for(const id of ['step','quickStep'])$(id).value=String(state.step)}
function changeStep(el){let n=Number(el.value);if(!Number.isFinite(n)||n<.1||n>600){el.value=state.step;announce('請輸入 0.1～600 秒');return}state.step=n;$('step').value=n;$('quickStep').value=n;persist()}
function zoom(dir){if(state.current?.type!=='comic')return;if(state.single){state.singleZoom=Math.max(.25,Math.min(5,state.singleZoom*(dir>0?1.15:1/1.15)));applySingleZoom()}else{state.width=Math.max(200,Math.min(3000,state.width+dir*100));$('stage').style.setProperty('--page-width',state.width+'px');syncReaderSize()}persist()}
function stopAuto(){autoReading=false;cancelAnimationFrame(autoFrame);$('autoRead').innerHTML=icon('play');$('autoRead').setAttribute('aria-label','開始自動閱讀')}
function toggleAuto(){if(autoReading){stopAuto();return}if(state.single){state.single=false;renderPages();persist()}autoReading=true;lastFrame=0;autoScrollPos=$('stage').scrollTop;$('autoRead').innerHTML=icon('pause');$('autoRead').setAttribute('aria-label','停止自動閱讀');function tick(now){if(!autoReading)return;if(lastFrame&&!document.hidden){const stage=$('stage'),curTop=stage.scrollTop,maxTop=stage.scrollHeight-stage.clientHeight-2;if(Math.abs(curTop-autoScrollPos)>3)autoScrollPos=curTop;autoScrollPos+=(now-lastFrame)/1000*state.readSpeed;if(autoScrollPos>=maxTop){stage.scrollTop=maxTop+2;stopAuto();return}stage.scrollTop=autoScrollPos}lastFrame=now;autoFrame=requestAnimationFrame(tick)}autoFrame=requestAnimationFrame(tick)}
async function fullscreen(){
 // WebView2's document fullscreen request may be rejected even after a
 // real click. Use the window host for both playback engines on desktop.
 if(window.chrome?.webview&&typeof setHostFullscreen==='function'){
  setHostFullscreen(!hostFullscreen);
 }else{
  try{
   if(document.fullscreenElement)await document.exitFullscreen();
   else await $('viewer').requestFullscreen();
  }catch{announce('目前環境不允許全螢幕');return}
 }
 resetControlDrag();$('stage').focus({preventScroll:true});showChrome();
}
function revokeURLs(){clearMedia()}
const isImage=n=>/\.(jpe?g|png|webp|gif|avif|bmp|svg)$/i.test(n),isVideo=n=>/\.(mp4|m4v|webm|mov|mkv|avi|wmv|ts|m2ts|mts|mpg|mpeg|flv|vob|ogv|3gp)$/i.test(n);
async function importFiles(iterable,root="本機資料夾",options={}){return importCatalogue(iterable,root,options)}
async function* filesFromList(files){for(const file of files)yield{file,path:file.webkitRelativePath||file.name}}
async function* fromHandle(handle,prefix="",excluded=[]){yield*discoverHandle(handle,prefix,excluded)}
async function chooseFolder(){const kind=state.kind;$('folderInput').dataset.kind=kind;if(window.showDirectoryPicker){try{let h=await showDirectoryPicker({mode:'read'});await importFiles(fromHandle(h,h.name+'/'),h.name,{kind,rootHandle:h})}catch(e){if(e.name!=='AbortError')$('folderInput').click()}}else $('folderInput').click()}
async function* fromEntries(entries,prefix=''){for(const entry of entries){if(entry.isFile)yield{entry,name:entry.name,path:prefix+entry.name};else if(entry.isDirectory){let reader=entry.createReader(),batch;do{batch=await new Promise((resolve,reject)=>reader.readEntries(resolve,reject));yield*fromEntries(batch,prefix+entry.name+'/')}while(batch.length);yield{directoryDone:prefix+entry.name}}}}
document.addEventListener('click',event=>{let b=event.target.closest('button');if(!b)return;if(b.dataset.kind){switchKind(b.dataset.kind);return}if(b.dataset.filter){if(b.dataset.filter==='all'&&!showFolders)resetCollections();state.filter=b.dataset.filter;state.limit=80;state.offset=0;render();return}if(b.dataset.open){openItem(b.dataset.open);return}const action=b.dataset.action;const actions={'reset-filter':()=>{resetCollections();state.filter='all';state.query='';$('search').value='';render()},'previous-block':()=>shiftPageBlock(-1),'next-block':()=>shiftPageBlock(1),'folder':chooseFolder,'files':()=>{$('fileInput').dataset.kind=state.kind;$('fileInput').accept=state.kind==='novel'?'.txt,.docx,.epub,text/plain':state.kind==='video'?'video/*':'image/*';$('fileInput').click()},'settings':settings,'close-settings':()=>$('settings').close(),'help':()=>$('help').showModal(),'close-help':()=>$('help').close(),'demo':()=>{demo();$('status').hidden=true},'switch-kind':()=>switchKind(state.kind==='comic'?'video':state.kind==='video'?'novel':'comic'),'exit-viewer':closeViewer,'next-page':()=>changePage(readsLeft()?-1:1),'previous-page':()=>changePage(readsLeft()?1:-1),'next-book':()=>adjacent(1),'previous-book':()=>adjacent(-1),'mode':()=>{state.single=!state.single;stopAuto();renderPages();persist()},'zoom-in':()=>zoom(1),'zoom-out':()=>zoom(-1),'folder-list':toggleDrawer,'auto-read':toggleAuto,'video-play':toggleVideo,'seek-forward':()=>seek(1),'seek-back':()=>seek(-1),'mute':()=>{const native=nativeSession();if(native){native.muted=!native.muted;nativeCommand('volume',native.muted?0:(state.volume??1)*100);syncVolume();announce(native.muted?'已靜音':'已恢復音量')}else if(video){video.muted=!video.muted;announce(video.muted?'已靜音':'已恢復音量')}},'fullscreen':fullscreen};actions[action]?.()});
let coverSizeFrame=0,searchTimer=0;
$('coverSetting').onchange=e=>{const n=Number(e.target.value);if(!Number.isFinite(n)||n<140||n>640){e.target.value=state.cover;announce('請輸入 140～640');return}state.cover=n;shelfMetricsCache=null;render();persist()};
$('coverSize').addEventListener('input',e=>{state.cover=Number(e.target.value);if(!coverSizeFrame)coverSizeFrame=requestAnimationFrame(()=>{coverSizeFrame=0;$('grid').style.setProperty('--cover-width',state.cover+'px');shelfMetricsCache=null;scheduleShelfScroll()});schedulePersist()});
$('coverSize').addEventListener('change',()=>persist());
$('more').onclick=()=>{state.offset=(state.offset||0)+80;render();window.scrollTo(0,0)};$('previousShelf').onclick=()=>{state.offset=Math.max(0,(state.offset||0)-80);render();window.scrollTo(0,0)};
$('search').oninput=e=>{const next=e.target.value.trim().toLocaleLowerCase();clearTimeout(searchTimer);const apply=()=>{state.query=next;state.limit=80;state.offset=0;render()};if(!next)apply();else searchTimer=setTimeout(apply,120)};
for(const id of ['step','quickStep']){
 const field=$(id);
 field.onchange=()=>changeStep(field);
 field.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();field.blur()}});
 field.oninput=()=>{
  const n=field.valueAsNumber;
  if(!Number.isFinite(n)||n<.1||n>600)return;
  state.step=n;
  $(id==='step'?'quickStep':'step').value=String(n);
  persist();
 };
}
$('speed').onchange=e=>{state.speed=Number(e.target.value);if(video)video.playbackRate=state.speed;if(nativeSession())nativeCommand('speed',state.speed);persist()};$('readSpeed').onchange=e=>{let value=Number(e.target.value);if(!Number.isFinite(value)||value<10||value>2000){e.target.value=state.readSpeed;announce('請輸入 10～2000');return}state.readSpeed=value;persist()};$('hideControls').onchange=e=>{state.hideControls=e.target.checked;persist();showChrome()};$('autoplay').onchange=e=>{state.autoplay=e.target.checked;persist()};$('smoothPlayback').onchange=()=>toggleSmooth();
// While the thumb is held, playback must not pull it back; jump once on release.
$('videoSeek').addEventListener('pointerdown',()=>{seekDragging=true});
for(const type of ['pointerup','pointercancel'])window.addEventListener(type,()=>{if(seekDragging)setTimeout(()=>{seekDragging=false},0)});
$('videoSeek').oninput=e=>{const native=nativeSession();$('videoClock').textContent=clock(Number(e.target.value))+' / '+clock(native?native.duration:video?.duration)};
$('videoSeek').onchange=e=>{const value=Number(e.target.value);seekDragging=false;if(nativeSession())nativeCommand('seek-absolute',value);else if(video&&Number.isFinite(video.duration))video.currentTime=value};
$('fileInput').onchange=e=>importFiles(filesFromList(e.target.files),'本機檔案',{kind:e.target.dataset.kind||state.kind});$('folderInput').onchange=e=>importFiles(filesFromList(e.target.files),e.target.files[0]?.webkitRelativePath.split('/')[0]||'本機資料夾',{kind:e.target.dataset.kind||state.kind});
let dragDepth=0,internalDrag=false;
// Browser image drags may contain Files too; only outside files may replace a library.
document.addEventListener('dragstart',e=>{internalDrag=true;if(e.target.closest?.('img,a,video')){e.preventDefault();internalDrag=false}dragDepth=0;$('dropShield').hidden=true},{capture:true});
document.addEventListener('dragend',()=>{internalDrag=false;dragDepth=0;$('dropShield').hidden=true},{capture:true});
function isExternalFileDrag(e){return !internalDrag&&Boolean(e.dataTransfer)&&[...e.dataTransfer.types].includes('Files')}
document.addEventListener('dragenter',e=>{if(isExternalFileDrag(e)){e.preventDefault();dragDepth++;$('dropShield').hidden=false}});
document.addEventListener('dragleave',()=>{dragDepth=Math.max(0,dragDepth-1);if(!dragDepth)$('dropShield').hidden=true});
document.addEventListener('dragover',e=>{e.preventDefault();if(!isExternalFileDrag(e)&&e.dataTransfer)e.dataTransfer.dropEffect='none'});
document.addEventListener('drop',e=>{e.preventDefault();const accept=isExternalFileDrag(e);internalDrag=false;dragDepth=0;$('dropShield').hidden=true;if(!accept)return;if(window.chrome?.webview)chrome.webview.postMessage({action:'forget-files',kind:state.kind});const entries=[...e.dataTransfer.items].map(i=>i.webkitGetAsEntry?.()).filter(Boolean);if(entries.length)importFiles(fromEntries(entries),'拖入的資料夾');else if(e.dataTransfer.files.length)importFiles(filesFromList(e.dataTransfer.files),'拖入的檔案')});
document.addEventListener('keydown',e=>{if(e.defaultPrevented||document.querySelector('dialog[open]'))return;const typing=/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);if($('viewer').hidden)return;if(typing&&!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End'].includes(e.code))return;if(e.key==='Escape'){e.preventDefault();if(typeof novelPanelOpen==='function'&&novelPanelOpen()){closeNovelPanels();$('stage').focus()}else if($('drawer').classList.contains('open'))toggleDrawer();else if(typeof hostFullscreen!=='undefined'&&hostFullscreen)setHostFullscreen(false);else closeViewer();return}if(e.key==='Enter'&&!e.isComposing&&!e.repeat&&!typing&&!e.target.closest('button,a,[role=button],summary')){e.preventDefault();fullscreen();return}if(!state.current)return;if(state.current.type==='novel'){if(handleNovelKey(e))e.preventDefault();return}let handled=true;if(e.code==='ArrowUp')adjacent(-1);else if(e.code==='ArrowDown')adjacent(1);else if(e.code==='ArrowLeft')state.current.type==='video'?seek(-1):changePage(readsLeft()?1:-1,undefined,false);else if(e.code==='ArrowRight')state.current.type==='video'?seek(1):changePage(readsLeft()?-1:1,undefined,false);else if(e.code==='Home'&&state.current.type==='comic')changePage(0,0);else if(e.code==='End'&&state.current.type==='comic')changePage(0,state.current.pages.length-1);else if(['Minus','NumpadSubtract'].includes(e.code)&&state.current.type==='comic')zoom(-1);else if(['Equal','NumpadAdd'].includes(e.code)&&state.current.type==='comic')zoom(1);else if(e.code==='Space')state.current.type==='video'?toggleVideo():toggleAuto();else if(e.code==='F11'){fullscreen()}else if(e.code==='KeyS'&&state.current.type==='video'&&window.chrome?.webview&&!e.repeat&&!e.ctrlKey&&!e.altKey&&!e.metaKey)toggleSmooth();else handled=false;if(handled){e.preventDefault();const horizontalKey=['ArrowLeft','ArrowRight'].includes(e.code);if(!horizontalKey)showChrome()}});
let stageScrollFrame=0;

$('viewer').addEventListener('pointermove',onViewerPointer,{passive:true});
$('viewer').addEventListener('pointerdown',e=>{
 if(e.target.closest('.dock,.viewer-bar')){
  // Only an actual slider drag can extend the idle timeout.
  if(e.target.matches('input[type=range]')&&e.isPrimary&&e.button===0){
   e.target.setPointerCapture(e.pointerId);
   dragControl=e.target;controlPointer=e.pointerId;
  }
  showChrome();
 }
},true);
for(const type of ['pointerup','pointercancel','lostpointercapture','blur']){
 window.addEventListener(type,releaseControlPointer,type!=='blur');
}

$('viewer').addEventListener('input',showChrome);
$('viewer').addEventListener('keydown',e=>{
 if(e.key==='Tab'||e.target.matches('input[type=number],input[type=text],select'))showChrome();
});
document.addEventListener('fullscreenchange',showChrome);

$('stage').addEventListener('click',viewerStageClick);
$('stage').addEventListener('dblclick',e=>{
 if(e.target.closest('button,input,select,a'))return;
 if(state.current?.type==='video')pictureDoubleClick();
 else if(state.current?.type!=='novel')fullscreen();
});
$('stage').addEventListener('scroll',()=>{if(stageScrollFrame||state.single||state.current?.type!=='comic')return;stageScrollFrame=requestAnimationFrame(()=>{stageScrollFrame=0;if(state.single||state.current?.type!=='comic'||managePageWindow())return;const stage=$('stage');for(const el of stage.children){if(el.dataset.page!==undefined&&el.getBoundingClientRect().bottom>100){const n=Number(el.dataset.page);if(n!==state.page){state.page=n;noteReaderPosition(state.current,n);updatePageLabel();saveProgress(false)}break}}})},{passive:true});
window.addEventListener('beforeunload',()=>{saveProgress(true);persist();revokeURLs()});
// The disk starts on the first page while the mouse button is still down.
let openingDeadline=0;
function prepareOpening(target,hovering){
 openingDeadline=performance.now()+60000;
 const card=!selecting&&$('viewer').hidden&&target?.closest?.('[data-open]'),item=card&&findItemById(activeCatalogue(),card.dataset.open);
 if(!item||item.demo||activeCatalogue().mutating)return;
 fillHoldUntil=performance.now()+700;
 if(item.type==='video'){
  if(!window.prepareCompatibleVideo||!(MPV_ONLY_RE.test(item.path||item.name||item.title)||smoothRoute(item)))return;
  prepareCompatibleVideo(item);clearTimeout(videoAheadTimer);
  videoAheadTimer=setTimeout(function check(){
   if(!$('viewer').hidden)return;
   if(hovering&&restCard?.isConnected&&restCard===card&&performance.now()<openingDeadline){videoAheadTimer=setTimeout(check,1000);return}
   dropCompatibleVideo();
  },2500);
  return;
 }
 if(item.type!=='comic')return;
 const index=startPageIndex(item),page=item.pages[index];
 if(page&&!readerPool.has(page)&&readerBusy<2){
  // Passing over many covers must not pile up full pages: the last two are enough.
  const old=[...readerPool].filter(([,entry])=>entry.prepared&&!entry.loading);
  for(const [key] of old.slice(0,-1))readerPool.delete(key);
  loadReaderImage({page,item,index});const entry=readerPool.get(page);if(entry)entry.prepared=true;restReader();
 }
}
document.addEventListener('pointerdown',e=>{if(e.button===0&&!e.ctrlKey&&!e.shiftKey)prepareOpening(e.target)},{passive:true});
// Resting on a cover for a moment usually means it is about to be opened.
let restCard=null,restTimer=0,shelfScrolledAt=-Infinity,shelfScrollY=0,scrollSense=1,pointerAt=null;
function leaveCard(){clearTimeout(restTimer);restCard=null}
document.documentElement.addEventListener('pointerleave',leaveCard);window.addEventListener('blur',leaveCard);document.addEventListener('visibilitychange',leaveCard);
window.addEventListener('scroll',()=>{
 shelfScrolledAt=performance.now();clearTimeout(restTimer);restCard=null;
 if(scrollY!==shelfScrollY)scrollSense=scrollY>shelfScrollY?1:-1;shelfScrollY=scrollY;
 focusCovers();warmOpenings();
},{passive:true});
document.addEventListener('pointermove',e=>{
 if(e.pointerType==='mouse')pointerAt={x:e.clientX,y:e.clientY};
 if(e.pointerType!=='mouse'||e.buttons||performance.now()-shelfScrolledAt<200)return;
 const card=$('viewer').hidden?e.target.closest?.('#grid [data-open],#resumeGrid [data-open],#flowResumeRow [data-open]'):null;
 if(card===restCard)return;
 clearTimeout(restTimer);restCard=card;
 if(card)warmOpenings(30);
 if(card)restTimer=setTimeout(()=>{if(restCard===card&&card.isConnected)prepareOpening(card,true)},90);
},{passive:true});
document.querySelectorAll('dialog').forEach(dialog=>dialog.addEventListener('close',showChrome));
pressables();demo();
// Expose read-only state summaries and import entry point for offline fixture verification.
window.previewAPI={summary:()=>({kind:state.kind,items:state.items.length,page:state.page,current:state.current?.id,step:state.step,single:state.single}),importFiles,filesFromList};initLibraryFeatures();



let lastReturnAt=-Infinity;
function returnToLibrary(){
 const now=performance.now();
 if(now-lastReturnAt<130)return;
 lastReturnAt=now;
if(typeof mediaActionBusy!=='undefined'&&mediaActionBusy){announce('正在處理檔案，請稍候。');return}const dialogs=document.querySelectorAll('dialog[open]');
 for(const dialog of dialogs)dialog.close();
 $('drawer').classList.remove('open');$('drawer').inert=true;
 if(!$('viewer').hidden)closeViewer();
 else if(!dialogs.length){
  if(selecting){endSelection();render()}
  else upOneLevel();
 }
}
// XBUTTON1 is MouseEvent.button=3. Cancel browser history navigation as well.
for(const type of ['mousedown','mouseup','auxclick'])window.addEventListener(type,event=>{if(event.button!==3)return;event.preventDefault();event.stopImmediatePropagation();if(type==='mousedown')returnToLibrary()},{capture:true});
window.addEventListener('keydown',event=>{if(event.key!=='BrowserBack'&&event.code!=='BrowserBack'&&!(event.altKey&&event.code==='ArrowLeft'))return;event.preventDefault();event.stopImmediatePropagation();returnToLibrary()},{capture:true});

function syncReaderSize(force=false){const input=$('readerSizeInput');input.min=state.single?25:200;input.max=state.single?500:3000;input.step=state.single?.1:1;input.setAttribute('aria-label',state.single?'圖片縮放百分比':'圖片寬度（px）');$('readerSizeUnit').textContent=state.single?'%':'px';if(force||document.activeElement!==input)input.value=state.single?Math.round(state.singleZoom*1000)/10:state.width}
function applyReaderSizeInput(restoreInvalid=false){if(state.current?.type!=='comic')return false;const input=$('readerSizeInput'),value=Number(input.value),min=state.single?25:200,max=state.single?500:3000;if(!input.value.trim()||!Number.isFinite(value)||value<min||value>max){input.setCustomValidity('請輸入 '+min+'～'+max+(state.single?'%':'px'));if(restoreInvalid){input.setCustomValidity('');syncReaderSize(true)}else input.reportValidity();return false}input.setCustomValidity('');if(state.single){state.singleZoom=value/100;applySingleZoom()}else{state.width=Math.round(value);$('stage').style.setProperty('--page-width',state.width+'px')}syncReaderSize(true);persist();showChrome();return true}
$('readerSizeInput').addEventListener('input',()=>{$('readerSizeInput').setCustomValidity('');showChrome()});
$('readerSizeInput').addEventListener('change',()=>applyReaderSizeInput());
$('readerSizeInput').addEventListener('blur',()=>applyReaderSizeInput(true));
$('readerSizeInput').addEventListener('keydown',event=>{event.stopPropagation();if(event.isComposing)return;if(event.key==='Enter'){event.preventDefault();if(applyReaderSizeInput())$('stage').focus()}else if(event.key==='Escape'){event.preventDefault();$('readerSizeInput').setCustomValidity('');syncReaderSize(true);$('stage').focus()}});

$('shelfSort').addEventListener('change',event=>{state.sortMode=event.target.value;state.offset=0;shelfRange='';window.scrollTo(0,0);render();persist()});
