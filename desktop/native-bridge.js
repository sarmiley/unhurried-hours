(function(){
  if(!window.chrome||!window.chrome.webview)return;
  const scans=new Map();
  const fileRequests=new Map();
  window.nativeReadFile=function(page){return new Promise((resolve,reject)=>{const kind=page.mediaKind||state.kind,requestId='file-'+Date.now()+'-'+Math.random().toString(36).slice(2),timer=setTimeout(()=>{fileRequests.delete(requestId);reject(Error('本機檔案讀取逾時'));},15000);fileRequests.set(requestId,{resolve,reject,timer});chrome.webview.postMessage({action:'read-media',kind,path:page.path,rootKey:page.rootKey||libraries[kind].rootKey,requestId});});};
  window.stopNativeScan=function(kind){for(const [id,stream]of scans){if(stream.kind!==kind)continue;stream.done=true;stream.queue.length=0;stream.wake?.();scans.delete(id);chrome.webview.postMessage({action:'stop-native-scan',kind,scanId:id});}};
  function scanFiles(data,handle){
    stopNativeScan(data.kind);const stream={kind:data.kind,queue:[],done:false,wake:null};scans.set(data.scanId,stream);
    return(async function*(){try{while(true){if(!stream.queue.length){if(stream.done)break;await new Promise(resolve=>stream.wake=resolve);stream.wake=null;continue;}const batch=stream.queue.shift();for(const record of batch)yield{...record,rootHandle:handle};chrome.webview.postMessage({action:'scan-ack',kind:data.kind,scanId:data.scanId});}}finally{if(scans.get(data.scanId)===stream){scans.delete(data.scanId);chrome.webview.postMessage({action:'stop-native-scan',kind:data.kind,scanId:data.scanId});}}})();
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
      const objects=Array.from(event.additionalObjects||[]);
      if(event.data.action==='native-file-result'){const pending=fileRequests.get(event.data.requestId);if(pending){clearTimeout(pending.timer);fileRequests.delete(event.data.requestId);if(event.data.success&&objects[0])pending.resolve(objects[0]);else pending.reject(Error(event.data.message||'無法取得本機檔案'));}return;}else if(event.data.action==='native-scan'){
        const stream=scans.get(event.data.scanId);if(stream){stream.queue.push(event.data.records||[]);stream.done=Boolean(event.data.done);stream.wake?.();}return;
      }else if(event.data.action==='native-folder'&&objects[0]){
        const handle=objects[0],source=event.data.scanId?scanFiles(event.data,handle):fromHandle(handle,handle.name+'/',event.data.excludedFolder?[event.data.excludedFolder]:[]);
        await importFiles(source,handle.name,{kind:event.data.kind||state.kind,rootHandle:handle,rootKey:event.data.rootKey,rootPath:event.data.rootPath,excludedFolders:event.data.excludedFolder?[event.data.excludedFolder]:[]});
      }else if(event.data.action==='native-files'){
        stopNativeScan(event.data.kind||state.kind);
        async function* files(){for(let index=0;index<objects.length;index++){const handle=objects[index];yield{fileHandle:handle,name:handle.name,path:handle.name,sourcePath:event.data.sourcePaths?.[index]};}}
        await importFiles(files(),'本機檔案',{kind:event.data.kind||state.kind});
      }else if(event.data.action==='native-path-missing')window.handlePathMissing?.(event.data.kind,event.data.path);else if(event.data.action==='native-error')announce('無法開啟：'+event.data.message);
    }catch(error){announce('讀取本機檔案失敗：'+error.message);}
  });
  chrome.webview.postMessage({action:'restore-library',kind:state.kind});
  const help=document.querySelector('#help p');
  if(help)help.textContent='慢讀隨映支援本機漫畫、小說（TXT／Word／EPUB）閱讀與影片播放。可直接選取資料夾或貼上路徑；影片以 WebView2 播放，AVI／MKV／TS 等格式在主視窗內以相容核心播放。';
  document.querySelectorAll('#help p').forEach(p=>{
    if(p.textContent.includes('資料夾權限由瀏覽器提供'))p.textContent='可試用示範圖冊，或透過 Windows 視窗選擇本機圖片、影片與資料夾。只讀取你選擇的項目，不會傳到網路。';
  });
})();
