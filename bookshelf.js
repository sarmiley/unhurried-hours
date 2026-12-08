// Virtual rows let scrolling browse an arbitrarily large catalogue with bounded DOM.
let shelfItems=[],shelfRange='',shelfScrollFrame=0,shelfGeometry=null,shelfMetricsCache=null;
function measureShelfMetrics(grid,force=false){
 const gridWidth=grid.clientWidth;
 if(!force&&shelfMetricsCache&&shelfMetricsCache.kind===state.kind&&shelfMetricsCache.cover===state.cover&&shelfMetricsCache.gridWidth===gridWidth)return shelfMetricsCache;
 const style=getComputedStyle(grid),tracks=style.gridTemplateColumns.trim().split(/\s+/).filter(track=>track!=='none'),columns=Math.max(1,tracks.length),gap=parseFloat(style.rowGap)||0,columnGap=parseFloat(style.columnGap)||0;
 const width=(gridWidth-columnGap*(columns-1))/columns,sample=grid.querySelector('.book');
 const pitch=(sample?.getBoundingClientRect().height||width*(state.kind==='video'?10/16:4/3)+58)+gap;
 shelfMetricsCache={kind:state.kind,cover:state.cover,gridWidth,columns,gap,pitch};
 return shelfMetricsCache;
}
function renderShelfGrid(list,force=false){
 if(shelfPointerHeld){shelfRenderDeferred=true;return}
 const grid=$('grid');shelfItems=list;
 const {columns,pitch}=measureShelfMetrics(grid,force);
 const totalRows=Math.ceil(list.length/columns),windowRows=Math.max(1,Math.min(Math.floor(240/columns)||1,Math.ceil(innerHeight/Math.max(1,pitch))+6));
 const visibleRow=Math.floor(Math.max(0,64-grid.getBoundingClientRect().top)/Math.max(1,pitch));
 const firstRow=Math.max(0,Math.min(Math.max(0,totalRows-windowRows),visibleRow-2)),start=firstRow*columns,end=Math.min(list.length,start+windowRows*columns),shownRows=Math.ceil((end-start)/columns);
 shelfGeometry={columns,pitch};
 const range=[state.kind,start,end,columns,list.length,Math.round(pitch)].join(':');
 if(!force&&range===shelfRange)return;
 shelfRange=range;state.offset=start;
 grid.style.paddingTop=(firstRow*pitch)+'px';grid.style.paddingBottom=(Math.max(0,totalRows-firstRow-shownRows)*pitch)+'px';
 syncShelfCards(grid,'',list.slice(start,end));
 if(mediaRefs.size>400){
  const live=new Set();
  document.querySelectorAll('img[data-media],img[data-cover],img[data-video],img[data-novel]').forEach(img=>{const key=img.dataset.media||img.dataset.cover||img.dataset.video||img.dataset.novel;if(key)live.add(key)});
  for(const key of mediaRefs.keys())if(!live.has(key))mediaRefs.delete(key);
 }
 if(!force){pressables(grid);syncFavoriteButtons();hydrateMedia(grid)}
}
function scheduleShelfScroll(){if(shelfScrollFrame)return;shelfScrollFrame=requestAnimationFrame(()=>{shelfScrollFrame=0;if($('viewer').hidden)renderShelfGrid(shelfItems)})}
window.addEventListener('scroll',scheduleShelfScroll,{passive:true});
window.addEventListener('resize',()=>{shelfMetricsCache=null;scheduleShelfScroll()});

function focusShelfItem(id){const index=shelfItems.findIndex(item=>item.id===id);if(index<0)return;const grid=$('grid');let button=grid.querySelector(`[data-open="${CSS.escape(id)}"]`);if(!button&&shelfGeometry){const top=grid.getBoundingClientRect().top+scrollY+Math.floor(index/shelfGeometry.columns)*shelfGeometry.pitch-80;window.scrollTo(0,Math.max(0,top));renderShelfGrid(shelfItems);button=grid.querySelector(`[data-open="${CSS.escape(id)}"]`)}if(button){button.scrollIntoView({block:'nearest'});button.focus({preventScroll:true})}}
