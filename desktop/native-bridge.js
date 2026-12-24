(function(){
  if(!window.chrome||!window.chrome.webview)return;
  const scans=new Map();
  // A message carrying a folder handle can arrive after the plain messages posted behind it.
  // Batches that get here first wait for their folder instead of being lost.
  const earlyScans=new Map();
  const finishedScans=new Set();
  const fileRequests=new Map();
  window.nativeReadFile=function(page){return new Promise((resolve,reject)=>{const kind=page.mediaKind||state.kind,requestId='file-'+Date.now()+'-'+Math.random().toString(36).slice(2),timer=setTimeout(()=>{fileRequests.delete(requestId);reject(Error('本機檔案讀取逾時'));},15000);fileRequests.set(requestId,{resolve,reject,timer});chrome.webview.postMessage({action:'read-media',kind,path:page.path,rootKey:page.rootKey||libraries[kind].rootKey,requestId});});};
  // One key frame and the length, from the bundled decoder.
  const thumbRequests=new Map();
  window.nativeVideoThumb=function(item,signal){return new Promise((resolve,reject)=>{
    const requestId='thumb-'+Date.now()+'-'+Math.random().toString(36).slice(2),stop=()=>{thumbRequests.delete(requestId);reject(new DOMException('已取消封面工作','AbortError'));};
    if(signal.aborted){stop();return;}
    signal.addEventListener('abort',stop,{once:true});thumbRequests.set(requestId,{resolve,reject,stop});
    chrome.webview.postMessage({action:'video-thumb',kind:'video',path:item.path||item.name,rootKey:item.rootKey||libraries.video.rootKey||'',requestId});
  });};
  // The same from the file itself, without starting a decoder. Resolves to null when only the decoder can help.
  // group: several asked for in one go travel together, and the host reads them in the order they lie
  // on the disk: 'soon' when they are on screen, 'near' when they are close to it, anything else after that.
  const coverBatches={};
  window.nativeVideoCover=function(item,signal,group){return new Promise((resolve,reject)=>{
    const requestId='cover-'+Date.now()+'-'+Math.random().toString(36).slice(2),stop=()=>{thumbRequests.delete(requestId);reject(new DOMException('已取消封面工作','AbortError'));};
    if(signal.aborted){stop();return;}
    signal.addEventListener('abort',stop,{once:true});thumbRequests.set(requestId,{resolve,reject,stop});
    const path=item.path||item.name,rootKey=item.rootKey||libraries.video.rootKey||'';
    if(!group){chrome.webview.postMessage({action:'video-cover',kind:'video',path,rootKey,requestId});return;}
    const name=group+rootKey;
    if(!coverBatches[name]){const items=coverBatches[name]=[];setTimeout(()=>{
      if(coverBatches[name]===items)delete coverBatches[name];
      const wanted=items.filter(one=>thumbRequests.has(one.requestId));
      if(wanted.length)chrome.webview.postMessage({action:'video-covers',kind:'video',rootKey,group:String(group),items:wanted});
    },0);}
    coverBatches[name].push({path,requestId});
  });};
  const lengthRequests=new Map();
  // Reports each length as soon as it is known; resolves to false when it was interrupted.
  window.nativeVideoLengths=function(items,rootKey,found){return new Promise(resolve=>{
    const requestId='lengths-'+Date.now()+'-'+Math.random().toString(36).slice(2);lengthRequests.set(requestId,{items,found,resolve});
    chrome.webview.postMessage({action:'video-lengths',kind:'video',paths:items.map(item=>item.path||item.name),rootKey,requestId});
  });};
  // Where videos lie on the disk, in the order given; null when the disk does not care.
  const placeRequests=new Map();
  window.nativeVideoPlaces=function(items,rootKey){return new Promise(resolve=>{
    const requestId='places-'+Date.now()+'-'+Math.random().toString(36).slice(2);placeRequests.set(requestId,resolve);
    chrome.webview.postMessage({action:'video-places',kind:'video',rootKey,requestId,paths:items.map(item=>item.path||item.name)});
  });};
  // How much the covers already asked for are wanted now: 0 on screen, 1 about to be, 3 gone by.
  window.nativeVideoFocus=function(ranks){chrome.webview.postMessage({action:'video-focus',items:[...ranks].map(([item,rank])=>({path:item.path||item.name,rank}))});};
  // Videos whose opening should be read into memory; replaces the list given before.
  window.nativeWarmVideos=function(items,rootKey){chrome.webview.postMessage({action:'warm-videos',kind:'video',rootKey,items});};
  const fromBase64=text=>Uint8Array.from(atob(text),c=>c.charCodeAt(0));
  window.cancelNativeThumbs=function(){if(!thumbRequests.size&&!lengthRequests.size)return;chrome.webview.postMessage({action:'cancel-video-thumbs'});for(const request of [...thumbRequests.values()])request.stop();for(const request of lengthRequests.values())request.resolve(false);lengthRequests.clear();};
  window.stopNativeScan=function(kind){for(const [id,stream]of scans){if(stream.kind!==kind)continue;stream.done=true;stream.queue.length=0;stream.wake?.();scans.delete(id);finishedScans.add(id);chrome.webview.postMessage({action:'stop-native-scan',kind,scanId:id});}};
  function scanFiles(data,handle){
    stopNativeScan(data.kind);const stream={kind:data.kind,queue:[],done:false,wake:null};scans.set(data.scanId,stream);
    const early=earlyScans.get(data.scanId);earlyScans.delete(data.scanId);if(early){stream.queue.push(...early.batches);stream.done=early.done;}
    return(async function*(){try{while(true){if(!stream.queue.length){if(stream.done)break;await new Promise(resolve=>stream.wake=resolve);stream.wake=null;continue;}const batch=stream.queue.shift();for(const record of batch)yield{...record,rootHandle:handle};chrome.webview.postMessage({action:'scan-ack',kind:data.kind,scanId:data.scanId});}}finally{if(scans.get(data.scanId)===stream){scans.delete(data.scanId);finishedScans.add(data.scanId);chrome.webview.postMessage({action:'stop-native-scan',kind:data.kind,scanId:data.scanId});}}})();
  }
  document.addEventListener('click',function(event){
    const button=event.target.closest('button[data-action]');
    if(!button)return;
    if(button.dataset.action==='folder'||button.dataset.action==='files'){
      event.preventDefault();event.stopImmediatePropagation();
      chrome.webview.postMessage({action:button.dataset.action==='folder'?'choose-folder':'choose-files',kind:state.kind});
    }
  },true);
  chrome.webview.addEventListener('message',async function(event){
    try{
      if(event.data.action==='video-thumb-result'){const pending=thumbRequests.get(event.data.requestId);if(!pending)return;thumbRequests.delete(event.data.requestId);if(event.data.cancelled)pending.stop();else if(event.data.data)pending.resolve({blob:new Blob([Uint8Array.from(atob(event.data.data),c=>c.charCodeAt(0))],{type:'image/jpeg'}),seconds:event.data.seconds});else pending.reject(Object.assign(Error(event.data.missing?'找不到影片檔':'此編碼無法擷取封面'),{missing:Boolean(event.data.missing)}));return}
      if(event.data.action==='video-cover-result'){const d=event.data,pending=thumbRequests.get(d.requestId);if(!pending)return;thumbRequests.delete(d.requestId);if(d.cancelled)pending.stop();else if(d.missing)pending.reject(Object.assign(Error('找不到影片檔'),{missing:true}));else pending.resolve(d.data?{seconds:d.seconds,codec:d.codec,width:d.width,height:d.height,config:fromBase64(d.config),data:fromBase64(d.data)}:null);return}
      if(event.data.action==='video-lengths-result'){const d=event.data,pending=lengthRequests.get(d.requestId);if(!pending)return;d.seconds.forEach((seconds,i)=>{const item=pending.items[d.from+i];if(item)pending.found(item,seconds)});if(d.done){lengthRequests.delete(d.requestId);pending.resolve(!d.cancelled)}return}
      if(event.data.action==='video-places-result'){const resolve=placeRequests.get(event.data.requestId);placeRequests.delete(event.data.requestId);resolve?.(event.data.places?.length?event.data.places:null);return}
      if(event.data.action==='video-peek-result'||event.data.action==='backup-result'){window.flowReply?.(event.data);return}
      if(event.data.action==='host-back'){returnToLibrary();return}
      const objects=Array.from(event.additionalObjects||[]);
      if(event.data.action==='native-file-result'){const pending=fileRequests.get(event.data.requestId);if(pending){clearTimeout(pending.timer);fileRequests.delete(event.data.requestId);if(event.data.success&&objects[0])pending.resolve(objects[0]);else pending.reject(Error(event.data.message||'無法取得本機檔案'));}return;}else if(event.data.action==='native-scan'){
        const stream=scans.get(event.data.scanId);if(stream){stream.queue.push(event.data.records||[]);stream.done=Boolean(event.data.done);stream.wake?.();}else if(!finishedScans.has(event.data.scanId)){const early=earlyScans.get(event.data.scanId)||{batches:[],done:false};early.batches.push(event.data.records||[]);early.done=Boolean(event.data.done);earlyScans.set(event.data.scanId,early);}return;
      }else if(event.data.action==='native-folder'&&objects[0]){
        const handle=objects[0],source=event.data.scanId?scanFiles(event.data,handle):fromHandle(handle,handle.name+'/',event.data.excludedFolder?[event.data.excludedFolder]:[]);
        await importFiles(source,handle.name,{kind:event.data.kind||state.kind,rootHandle:handle,rootKey:event.data.rootKey,rootPath:event.data.rootPath,rotational:event.data.rotational,excludedFolders:event.data.excludedFolder?[event.data.excludedFolder]:[]});
      }else if(event.data.action==='native-files'){
        stopNativeScan(event.data.kind||state.kind);
        async function* files(){for(let index=0;index<objects.length;index++){const handle=objects[index];yield{fileHandle:handle,name:handle.name,path:handle.name,sourcePath:event.data.sourcePaths?.[index]};}}
        await importFiles(files(),'本機檔案',{kind:event.data.kind||state.kind});
      }else if(event.data.action==='native-path-missing')window.handlePathMissing?.(event.data.kind,event.data.path);else if(event.data.action==='native-error')announce('無法開啟：'+event.data.message);
    }catch(error){announce('讀取本機檔案失敗：'+error.message);}
  });
  if(window.restoreAsked!==state.kind)chrome.webview.postMessage({action:'restore-library',kind:state.kind});
  const help=document.querySelector('#help p');
  if(help)help.textContent='慢讀隨映支援本機漫畫、小說（TXT／Word／EPUB）閱讀與影片播放。可直接選取資料夾或貼上路徑；影片以 WebView2 播放，AVI／MKV／TS 等格式在主視窗內以相容核心播放。';
  document.querySelectorAll('#help p').forEach(p=>{
    if(p.textContent.includes('資料夾權限由瀏覽器提供'))p.textContent='可試用示範圖冊，或透過 Windows 視窗選擇本機圖片、影片與資料夾。只讀取你選擇的項目，不會傳到網路。';
  });
})();
