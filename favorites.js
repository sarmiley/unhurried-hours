let favoriteState={comic:{},video:{},novel:{}},favoriteVersion=0;const favoriteButtonRefs=new Map();
try{const stored=JSON.parse(localStorage.getItem('player-favorites-v1')||'{}');for(const kind of ['comic','video','novel'])if(stored[kind]&&typeof stored[kind]==='object')favoriteState[kind]=stored[kind]}catch{}
function normalizeFavoritePath(path){const slash=String.fromCharCode(92),value=path.split('/').join(slash),unc=value.startsWith(slash+slash);return(unc?slash+slash:'')+value.split(slash).filter(Boolean).join(slash).toLowerCase()}
function favoriteKey(item){
 const cat=libraries[item.type];
 if(item.sourcePath){if(!item._favSrcKey)item._favSrcKey=normalizeFavoritePath(item.sourcePath);return item._favSrcKey}
 const ctx=(cat.rootPath||'')+'\0'+(cat.rootKey||cat.rootName||'');
 if(item._favKey&&item._favCtx===ctx)return item._favKey;
 let key;
 if(cat.rootPath){let relative=item.type==='comic'?item.folder:item.path||item.name;if(relative===cat.rootName)relative='';else if(relative.startsWith(cat.rootName+'/'))relative=relative.slice(cat.rootName.length+1);key=normalizeFavoritePath(cat.rootPath+(relative?'\\'+relative:''))}
 else key=(cat.rootKey||cat.rootName||'local')+'|'+item.id;
 item._favKey=key;item._favCtx=ctx;return key;
}
function isFavorite(item){return Boolean(favoriteState[item.type]?.[favoriteKey(item)])}
function saveFavorites(){try{localStorage.setItem('player-favorites-v1',JSON.stringify(favoriteState))}catch{announce('收藏已暫存，但目前無法儲存到磁碟。')}}
function favoriteButton(item){favoriteButtonRefs.set(item.type+'|'+item.id,item);const selected=isFavorite(item),title=folderDisplay(item).title;return `<button class="favorite-toggle icon" data-favorite-id="${escapeHTML(item.id)}" data-favorite-kind="${item.type}" aria-pressed="${selected}" aria-label="${selected?'取消收藏':'加入我的最愛'}：${escapeHTML(title)}" title="${selected?'取消收藏':'加入我的最愛'}">${icon('star')}</button>`}
function syncFavoriteButtons(){
 const current=$('favoriteCurrent');
 if(state.current){favoriteButtonRefs.set(state.current.type+'|'+state.current.id,state.current);current.dataset.favoriteId=state.current.id;current.dataset.favoriteKind=state.current.type;current.disabled=false}
 else{delete current.dataset.favoriteId;current.disabled=true}
 const live=new Set();
 document.querySelectorAll('[data-favorite-id]').forEach(button=>{
  const key=button.dataset.favoriteKind+'|'+button.dataset.favoriteId;live.add(key);
  const item=favoriteButtonRefs.get(key);if(!item)return;
  const yes=isFavorite(item),label=(yes?'取消收藏':'加入我的最愛')+'：'+folderDisplay(item).title;
  if(button.getAttribute('aria-pressed')!==String(yes))button.setAttribute('aria-pressed',yes);
  if(button.getAttribute('aria-label')!==label)button.setAttribute('aria-label',label);
  const tip=yes?'取消收藏':'加入我的最愛';if(button.title!==tip)button.title=tip;
 });
 for(const key of favoriteButtonRefs.keys())if(!live.has(key))favoriteButtonRefs.delete(key);
}
function toggleFavorite(item){setFavorite(item.type,favoriteKey(item),!isFavorite(item))}
function setFavorite(kind,key,yes){if(yes)favoriteState[kind][key]=true;else delete favoriteState[kind][key];favoriteVersion++;saveFavorites();if(state.filter==='favorites')state.offset=0;render();syncFavoriteButtons();announce(yes?'已加入我的最愛':'已取消收藏')}
function relocateFavorites(kind,source,destination){relocateCollections(kind,source,destination);if(!source||!destination)return;const from=normalizeFavoritePath(source),to=normalizeFavoritePath(destination);let changed=false;for(const [key,value]of Object.entries(favoriteState[kind]))if(value&&(key===from||key.startsWith(from+'\\'))){favoriteState[kind][to+key.slice(from.length)]=true;changed=true}if(changed){favoriteVersion++;saveFavorites()}}
document.addEventListener('click',event=>{const button=event.target.closest('[data-favorite-id]');if(!button)return;event.preventDefault();event.stopImmediatePropagation();const item=favoriteButtonRefs.get(button.dataset.favoriteKind+'|'+button.dataset.favoriteId);if(item)toggleFavorite(item)},{capture:true});
