// The desktop host resolves only files in the selected library/registered picker.
// The picture is a native panel placed over #nativeVideoSlot; this file owns where it goes
// and routes everything the user does on it back to the normal viewer controls.
let compatibleSession=null,hostFullscreen=false,nativeObserver=null,lastSurface='',lastSurfaceAt=0;
function nativePost(message){if(window.chrome?.webview)chrome.webview.postMessage(message)}
function nativeCommand(command,value){if(compatibleSession&&command.startsWith('seek'))compatibleSession.keep=0;if(compatibleSession)nativePost({action:'compatible-video-command',session:compatibleSession.session,command,value})}
function endNativeSurface(){nativeObserver?.disconnect();nativeObserver=null;$('viewer').classList.remove('native-video')}
function stopCompatibleVideo(){if(compatibleSession){nativePost({action:'stop-compatible-video',session:compatibleSession.session});compatibleSession=null}endNativeSurface()}
function setHostFullscreen(value){hostFullscreen=value;$('viewer').classList.toggle('host-fullscreen',value);nativePost({action:'toggle-host-fullscreen',value})}
function leaveNativeMode(){if(hostFullscreen)setHostFullscreen(false)}
function syncNativeSurface(){
 const session=compatibleSession,slot=$('nativeVideoSlot');if(!session||!slot)return;
 const box=slot.getBoundingClientRect(),drawer=$('drawer');let left=box.left,right=box.right;
 if(drawer.classList.contains('open')){if(drawer.classList.contains('drawer-left'))left=Math.max(left,drawer.offsetWidth);else right=Math.min(right,innerWidth-drawer.offsetWidth)}
 // HTML cannot be drawn above the native panel, so it steps aside for dialogs and panels.
 const visible=!$('viewer').hidden&&!document.querySelector('dialog[open],.novel-panel.open')&&right-left>0&&box.height>0;
 const rect={action:'compatible-video-rect',session:session.session,x:left,y:box.top,width:Math.max(0,right-left),height:box.height,dpr:devicePixelRatio,visible};
 const key=JSON.stringify(rect);if(key===lastSurface)return;lastSurface=key;lastSurfaceAt=performance.now();nativePost(rect);
}
function showNativeClock(){
 const session=compatibleSession;if(!session)return;
 // A joined transport stream grows its length while it plays.
 $('videoSeek').max=Math.max(session.duration||0,session.time||0)||1;
 if(!seekDragging){$('videoSeek').value=session.time;$('videoClock').textContent=clock(session.time)+' / '+clock(session.duration)}
}
function continueCompatibleVideo(direction){const list=$('drawer').classList.contains('open')?drawerItems():getSortedCatalogueItems(libraries.video,state.sortMode),index=list.findIndex(item=>item.id===state.current?.id),next=list[index+direction];if(index>=0&&next)openItem(next.id);else closeViewer();}
function openCompatibleVideo(item){
 if(!window.chrome?.webview||item!==state.current)return false;
 if(compatibleSession?.id===item.id)return true;
 stopCompatibleVideo();
 const cat=libraries.video,path=item.path||item.name,saved=state.progress[item.id]||{};
 let start=saved.ended?0:saved.time||0;
 // Transport stream lengths are estimates, so being near one does not mean the file was finished.
 if(!/\.(ts|m2ts|mts)$/i.test(path)&&saved.duration&&start>=saved.duration-3)start=0;
 const session=compatibleSession={id:item.id,start,keep:0,session:'native-'+Date.now()+'-'+Math.random().toString(36).slice(2),time:start,duration:saved.duration||0,paused:false,muted:false,bucket:Math.floor(start/5)};
 if(video){video.pause();video.removeAttribute('src');video.load();video=null}
 const slot=document.createElement('div');slot.id='nativeVideoSlot';$('stage').replaceChildren(slot);$('viewer').classList.add('native-video');
 showNativeClock();syncVolume();syncPlay();
 lastSurface='';nativeObserver=new ResizeObserver(syncNativeSurface);nativeObserver.observe(slot);
 syncNativeSurface();
 nativePost({action:'play-compatible-video',kind:'video',path,rootKey:cat.rootKey||'',session:session.session,start,volume:(state.volume??1)*100,speed:state.speed,smooth:Boolean(state.smooth)});
 // HTML fullscreen cannot show the panel's controls; carry the user over to window fullscreen.
 if(document.fullscreenElement)document.exitFullscreen().then(()=>setTimeout(()=>{if(compatibleSession===session)setHostFullscreen(true)},120)).catch(()=>{});
 return true;
}
function compatibleVideoEnded(item){
 leaveNativeMode();
 const box=document.createElement('div'),text=document.createElement('p'),again=document.createElement('button');
 box.className='native-ended';box.setAttribute('role','status');text.textContent='相容播放核心已結束';
 again.id='replayCompatible';again.className='primary';again.textContent='重新播放';again.onclick=()=>openCompatibleVideo(item);
 box.append(text,again);$('stage').replaceChildren(box);showChrome();
}
function handleNativeInput(data){
 if(data.type==='key'){const code=data.value;$('stage').dispatchEvent(new KeyboardEvent('keydown',{code,key:code==='Space'?' ':code==='NumpadEnter'?'Enter':code,bubbles:true,cancelable:true}));return}
 // Resizing the panel under a resting pointer also reports movement.
 if(data.value==='move'){if(performance.now()-lastSurfaceAt>500)showChrome();return}
 if($('viewer').contains(document.activeElement))document.activeElement.blur?.();
 if(data.value==='click'){toggleVideo();showChrome()}else if(data.value==='dblclick')fullscreen();
}
if(window.chrome?.webview)chrome.webview.addEventListener('message',event=>{
 const data=event.data,session=compatibleSession;
 if(data.action==='host-fullscreen'){hostFullscreen=Boolean(data.value);$('viewer').classList.toggle('host-fullscreen',hostFullscreen);syncNativeSurface();return}
 if(!session||data.session!==session.session||state.current?.id!==session.id)return;
 if(data.action==='compatible-video-input'){handleNativeInput(data);return}
 if(data.action!=='compatible-video-state')return;
 if(data.event!=='error'){if(Number.isFinite(data.time))session.time=data.time;if(data.duration>0)session.duration=data.duration}
 if(typeof data.paused==='boolean'&&data.paused!==session.paused){session.paused=data.paused;syncPlay()}
 showNativeClock();
 const terminal=['ended','closed','error'].includes(data.event);
 const had=Boolean(state.progress[session.id]),entry={time:session.time,duration:session.duration};
 // Only a real end of file marks a video as finished.
 if(data.event==='ended')entry.ended=true;
 // A resume that could not be reached keeps the saved position until playback passes it or the user seeks.
 if(data.event==='resume-unreachable')session.keep=session.start;
 if(session.keep&&(data.event==='ended'||session.time>=session.keep))session.keep=0;
 if(data.event!=='error'&&!session.keep){state.progress[session.id]=entry;if(!had)progressVersion++}
 const bucket=Math.floor(session.time/5);
 if(terminal)persist();else if(bucket!==session.bucket){session.bucket=bucket;schedulePersist()}
 if(data.event==='resume-unreachable')announce('這個檔案的時間戳不連續，無法直接回到上次位置，從頭播放。');
 if(data.message)announce(data.message);
 if(terminal){
   const item=state.current;compatibleSession=null;endNativeSurface();
   if(data.event==='closed')compatibleVideoEnded(item);else if(data.event==='ended'&&state.autoplay)continueCompatibleVideo(1);else closeViewer();
 }
});
(function(){
 const watch=new MutationObserver(syncNativeSurface);
 for(const element of [...document.querySelectorAll('dialog'),$('drawer'),$('viewer'),$('novelToc'),$('novelType')])if(element)watch.observe(element,{attributes:true,attributeFilter:['open','class','style','hidden']});
 window.addEventListener('resize',syncNativeSurface);
})();
