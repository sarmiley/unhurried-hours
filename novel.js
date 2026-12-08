// Novel library: TXT / Word (.docx) / EPUB parsing and a chapter-based reading surface.
// Loaded after app.js so top-level bindings may use $, state and the library helpers.
const NOVEL_DEFAULTS={fontSize:20,lineHeight:1.9,measure:36,paraGap:.7,family:'sans',theme:'night',vertical:false,indent:true,autoSpeed:40};
const NOVEL_FONTS={sans:"'Microsoft JhengHei UI','Microsoft JhengHei','Segoe UI Variable',sans-serif",serif:"'Noto Serif TC','Source Han Serif TC','PMingLiU','MingLiU',serif",kai:"'DFKai-SB','BiauKai','KaiTi','STKaiti',serif"};
const NOVEL_FORMAT_LABEL={txt:'TXT',docx:'WORD',epub:'EPUB'};
const CHAPTER_LINE_RE=/^(?:第\s*[0-9０-９零〇一二三四五六七八九十百千萬万两兩]+\s*[章節节回卷集部篇話话幕]|序章|序幕|序言|序|楔子|引子|前言|尾聲|尾声|終章|终章|後記|后记|番外|外傳|外传|插話|插话|間章|间章|最終話|最终话|prologue|epilogue|chapter\s*\d+|プロローグ|エピローグ)(?:[\s:：、.．\-—–_（(]|$)/i;
const COMMON_HAN=new Set('的一是不了人我在有他這个们中来上大为和国到以说时要就出会也你对生能而子那得于着下自之年过发后作里們個來為國說時會對於著過發後裡她妳没沒看道麼么还還样樣开開');
const novel={book:null,item:null,chapter:0,token:0,auto:false,autoFrame:0,autoLast:0,autoPos:0,cache:new Map(),scrollFrame:0,userMoved:false};
state.novelPrefs={...NOVEL_DEFAULTS,...(libraries.novel.settings.novel||{})};

function isNovel(name){return /\.(txt|docx|epub)$/i.test(name||'')}
function novelExt(item){const m=/\.([^./\\]+)$/.exec(item?.name||item?.path||'');return m?m[1].toLowerCase():'txt'}
function novelPrefs(){return state.novelPrefs||(state.novelPrefs={...NOVEL_DEFAULTS})}
function novelHue(text){let h=7;for(const c of String(text))h=(h*31+c.codePointAt(0))>>>0;return h%360}
function novelPercent(item){const p=state.progress[item.id];return p&&Number.isFinite(p.percent)?Math.round(p.percent*100):null}
function novelCardMeta(item){const pct=novelPercent(item),folder=(item.folder||'').split('/').pop();return (NOVEL_FORMAT_LABEL[novelExt(item)]||'TXT')+(folder?' · '+folder:'')+(pct!==null?' · 已讀 '+pct+'%':'')}
function novelCover(item){
 if(!item.mediaId)item.mediaId='media'+(++mediaSerial);mediaRefs.set(item.mediaId,item);
 const ext=novelExt(item),title=escapeHTML(folderDisplay(item).title);
 return `<span class="novel-cover" style="--hue:${novelHue(item.title)}" aria-hidden="true"><span class="novel-cover-band"></span><span class="novel-cover-title">${title}</span><span class="novel-cover-format">${NOVEL_FORMAT_LABEL[ext]||'TXT'}</span></span><img class="novel-cover-img ${item.thumbURL?'ready':''}" data-novel="${item.mediaId}" src="${item.thumbURL||placeholder}" alt="" decoding="async">`;
}
function novelHasCover(item){return Boolean(item)&&novelExt(item)==='epub'&&!item.coverFailed}

/* ---------- ZIP (DOCX / EPUB containers): central directory + per-entry reads ---------- */
async function zipOpen(blob){
 const size=blob.size,tailLength=Math.min(size,65557);
 const tail=new DataView(await blob.slice(size-tailLength).arrayBuffer());
 let end=-1;for(let i=tailLength-22;i>=0;i--)if(tail.getUint32(i,true)===0x06054b50){end=i;break}
 if(end<0)throw Error('檔案不是有效的 Word／EPUB 格式，可能已損毀。');
 const count=tail.getUint16(end+10,true),directorySize=tail.getUint32(end+12,true),directoryOffset=tail.getUint32(end+16,true);
 const dir=new DataView(await blob.slice(directoryOffset,directoryOffset+directorySize).arrayBuffer());
 const entries=new Map(),lower=new Map(),utf8=new TextDecoder();let p=0;
 for(let n=0;n<count&&p+46<=dir.byteLength;n++){
  if(dir.getUint32(p,true)!==0x02014b50)break;
  const nameLength=dir.getUint16(p+28,true),extraLength=dir.getUint16(p+30,true),commentLength=dir.getUint16(p+32,true);
  const name=utf8.decode(new Uint8Array(dir.buffer,dir.byteOffset+p+46,nameLength));
  const entry={name,method:dir.getUint16(p+10,true),compressed:dir.getUint32(p+20,true),offset:dir.getUint32(p+42,true)};
  entries.set(name,entry);lower.set(name.toLowerCase(),entry);p+=46+nameLength+extraLength+commentLength;
 }
 async function bytes(name){
  const entry=entries.get(name)||lower.get(String(name).toLowerCase());if(!entry)return null;
  const head=new DataView(await blob.slice(entry.offset,entry.offset+30).arrayBuffer());
  if(head.getUint32(0,true)!==0x04034b50)throw Error('壓縮內容損毀：'+name);
  const start=entry.offset+30+head.getUint16(26,true)+head.getUint16(28,true),raw=blob.slice(start,start+entry.compressed);
  if(entry.method===0)return new Uint8Array(await raw.arrayBuffer());
  if(entry.method!==8)throw Error('不支援的壓縮方式：'+name);
  return new Uint8Array(await new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
 }
 return {entries,bytes,async text(name){const b=await bytes(name);return b?decodeMarkup(b):null}};
}
function decodeMarkup(bytes){if(bytes[0]===0xFF&&bytes[1]===0xFE)return new TextDecoder('utf-16le').decode(bytes);if(bytes[0]===0xFE&&bytes[1]===0xFF)return new TextDecoder('utf-16be').decode(bytes);return new TextDecoder('utf-8').decode(bytes)}
function zipDir(path){const i=path.lastIndexOf('/');return i<0?'':path.slice(0,i)}
function zipResolve(base,ref){
 ref=String(ref||'').split('#')[0].split('?')[0];try{ref=decodeURIComponent(ref)}catch{}
 if(!ref)return '';if(ref.startsWith('/'))return ref.slice(1);
 const parts=base?base.split('/'):[];for(const seg of ref.split('/')){if(seg==='..')parts.pop();else if(seg&&seg!=='.')parts.push(seg)}return parts.join('/');
}
function xmlDocument(text,type='application/xml'){const doc=new DOMParser().parseFromString(text||'',type);if(doc.getElementsByTagName('parsererror').length&&type!=='text/html')return null;return doc}
function imageType(path){const ext=(/\.([^.]+)$/.exec(path)?.[1]||'').toLowerCase();return {jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',gif:'image/gif',webp:'image/webp',svg:'image/svg+xml',bmp:'image/bmp',avif:'image/avif'}[ext]||'application/octet-stream'}

/* ---------- Plain text ---------- */
function decodeNovelText(bytes){
 if(bytes[0]===0xEF&&bytes[1]===0xBB&&bytes[2]===0xBF)return new TextDecoder('utf-8').decode(bytes.subarray(3));
 if(bytes[0]===0xFF&&bytes[1]===0xFE)return new TextDecoder('utf-16le').decode(bytes.subarray(2));
 if(bytes[0]===0xFE&&bytes[1]===0xFF)return new TextDecoder('utf-16be').decode(bytes.subarray(2));
 let zeroOdd=0,zeroEven=0;const probe=Math.min(bytes.length,4000);for(let i=0;i<probe;i++)if(!bytes[i])i%2?zeroOdd++:zeroEven++;
 if(zeroOdd>probe*.2)return new TextDecoder('utf-16le').decode(bytes);if(zeroEven>probe*.2)return new TextDecoder('utf-16be').decode(bytes);
 try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes)}catch{}
 const sample=bytes.subarray(0,Math.min(bytes.length,240000));let best=null;
 // Score legacy Chinese encodings by common-character hits; mis-decodes give rare glyphs and U+FFFD.
 for(const encoding of ['big5','gb18030']){let score=0;for(const ch of new TextDecoder(encoding).decode(sample)){if(ch==='�')score-=4;else if(COMMON_HAN.has(ch))score++}if(!best||score>best.score)best={encoding,score}}
 return new TextDecoder(best.encoding).decode(bytes);
}
function cleanLine(line){return line.replace(/^[\s　﻿]+|[\s　]+$/g,'')}
function isChapterLine(text){return text.length<=40&&CHAPTER_LINE_RE.test(text)}
function chunkParagraphs(paras,size=12000){const chapters=[];let current=[],length=0;for(const text of paras){current.push(text);length+=text.length;if(length>=size){chapters.push(current);current=[];length=0}}if(current.length)chapters.push(current);return chapters}
function splitLongChapters(chapters){const out=[];for(const ch of chapters){const total=ch.paras.reduce((n,t)=>n+t.length,0);if(total<=90000){out.push(ch);continue}chunkParagraphs(ch.paras,45000).forEach((paras,i)=>out.push({title:i?ch.title+'（'+(i+1)+'）':ch.title,paras}))}return out}
function buildTextBook(text,item){
 const chapters=[];let current={title:'卷首',paras:[]},chars=0;
 for(const raw of text.split(/\r\n|\r|\n/)){const line=cleanLine(raw);if(!line)continue;chars+=line.length;if(isChapterLine(line)){if(current.paras.length||chapters.length)chapters.push(current);current={title:line,paras:[]}}else current.paras.push(line)}
 if(current.paras.length||!chapters.length)chapters.push(current);
 let list=chapters;
 if(list.length<2){const all=list.flatMap(ch=>ch.paras);list=chunkParagraphs(all).map((paras,i)=>({title:'第 '+(i+1)+' 段',paras,quiet:true}))}
 list=splitLongChapters(list);
 if(!list.length)list=[{title:'（空白）',paras:['這個檔案沒有可顯示的文字。']}];
 return {title:item.title,format:'txt',chars,chapters:list.map(ch=>({title:ch.title,paras:ch.paras,quiet:ch.quiet}))};
}

/* ---------- Word (.docx) ---------- */
const WORD_NS='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
function wordAttr(el,name){return el?.getAttributeNS(WORD_NS,name)??el?.getAttribute('w:'+name)??null}
function wordChild(el,name){if(!el)return null;for(const c of el.children)if(c.localName===name)return c;return null}
function wordOn(el){if(!el)return false;const v=wordAttr(el,'val');return v===null||!/^(0|false|off|none)$/i.test(v)}
async function parseDocx(file,item){
 const zip=await zipOpen(file),xml=await zip.text('word/document.xml');
 if(!xml)throw Error('找不到 Word 內文。舊版 .doc 請先在 Word 另存成 .docx。');
 const doc=xmlDocument(xml);if(!doc)throw Error('Word 內文格式無法解析。');
 const styles={};const stylesXML=await zip.text('word/styles.xml');const sdoc=stylesXML&&xmlDocument(stylesXML);
 if(sdoc)for(const s of sdoc.getElementsByTagNameNS(WORD_NS,'style')){const id=wordAttr(s,'styleId');const name=(wordAttr(wordChild(s,'name'),'val')||'').toLowerCase();const outline=wordChild(wordChild(s,'pPr'),'outlineLvl');styles[id]={name,outline:outline?Number(wordAttr(outline,'val')):null}}
 const headingLevel=p=>{const pPr=wordChild(p,'pPr'),outline=wordChild(pPr,'outlineLvl');if(outline)return Number(wordAttr(outline,'val'))+1;const id=wordAttr(wordChild(pPr,'pStyle'),'val');if(!id)return 0;const style=styles[id]||{},name=style.name||id.toLowerCase();if(name==='title')return 1;const m=/^(?:heading|標題|标题)\s*(\d)/i.exec(name)||/^(?:heading|標題|标题)\s*(\d)/i.exec(id);if(m)return Number(m[1]);if(Number.isFinite(style.outline)&&style.outline!==null)return style.outline+1;return 0};
 const blocks=[];let chars=0;
 for(const p of doc.getElementsByTagNameNS(WORD_NS,'p')){
  let skip=false;for(let a=p.parentElement;a;a=a.parentElement)if(a.localName==='Fallback'||(a.localName==='p'&&a.namespaceURI===WORD_NS)){skip=true;break}if(skip)continue;
  let html='',text='';
  for(const r of p.getElementsByTagNameNS(WORD_NS,'r')){
   let inRuby=false;for(let a=r.parentElement;a&&a!==p;a=a.parentElement)if(a.localName==='rt'){inRuby=true;break}if(inRuby)continue;
   const rPr=wordChild(r,'rPr'),bold=wordOn(wordChild(rPr,'b')),italic=wordOn(wordChild(rPr,'i'));let run='';
   for(const c of r.children){if(c.localName==='t'){run+=escapeHTML(c.textContent);text+=c.textContent}else if(c.localName==='tab'){run+='　';text+=' '}else if(c.localName==='br'||c.localName==='cr'){if(wordAttr(c,'type')!=='page')run+='<br>'}}
   if(!run)continue;if(bold)run='<strong>'+run+'</strong>';if(italic)run='<em>'+run+'</em>';html+=run;
  }
  text=cleanLine(text);if(!text)continue;chars+=text.length;
  html=html.replace(/^(?:\s|　|<br>)+/,'');
  blocks.push({level:headingLevel(p),html,text});
 }
 const levels=[...new Set(blocks.map(b=>b.level).filter(Boolean))].sort((a,b)=>a-b);
 let splitLevel=0;for(const level of levels){if(blocks.filter(b=>b.level&&b.level<=level).length>=2){splitLevel=level;break}}
 const isHead=b=>splitLevel?(b.level&&b.level<=splitLevel):isChapterLine(b.text);
 const chapters=[];let current=null;
 for(const b of blocks){
  if(isHead(b)){if(current&&(current.html||chapters.length))chapters.push(current);current={title:b.text,html:`<h2>${b.html}</h2>`,ownHeading:true};continue}
  if(!current)current={title:'卷首',html:'',ownHeading:true};
  current.html+=b.level?`<h3>${b.html}</h3>`:`<p>${b.html}</p>`;
 }
 if(current)chapters.push(current);
 let list=chapters;
 if(list.length<2){const paras=blocks.map(b=>b.level?`<h3>${b.html}</h3>`:`<p>${b.html}</p>`);list=chunkParagraphs(paras,24000).map((items,i)=>({title:'第 '+(i+1)+' 段',html:items.join(''),ownHeading:true,quiet:true}))}
 if(!list.length)list=[{title:'（空白）',html:'<p>這份 Word 文件沒有可顯示的文字。</p>',ownHeading:true}];
 return {title:item.title,format:'docx',chars,chapters:list};
}

/* ---------- EPUB ---------- */
async function epubPackage(zip){
 const container=xmlDocument(await zip.text('META-INF/container.xml'));
 const opfPath=container?.getElementsByTagNameNS('*','rootfile')[0]?.getAttribute('full-path');
 if(!opfPath)throw Error('EPUB 缺少 container.xml，無法找到內容。');
 const opf=xmlDocument(await zip.text(opfPath));if(!opf)throw Error('EPUB 內容清單無法解析。');
 const base=zipDir(opfPath),manifest=new Map();
 for(const it of opf.getElementsByTagNameNS('*','item'))manifest.set(it.getAttribute('id'),{id:it.getAttribute('id'),href:zipResolve(base,it.getAttribute('href')),type:it.getAttribute('media-type')||'',props:it.getAttribute('properties')||''});
 return {opf,base,manifest};
}
function epubCoverPath(pkg){
 const items=[...pkg.manifest.values()],images=items.filter(i=>i.type.startsWith('image/'));
 let hit=images.find(i=>/\bcover-image\b/.test(i.props));
 if(!hit){const meta=[...pkg.opf.getElementsByTagNameNS('*','meta')].find(m=>m.getAttribute('name')==='cover');if(meta)hit=pkg.manifest.get(meta.getAttribute('content'));if(hit&&!hit.type.startsWith('image/'))hit=null}
 if(!hit)hit=images.find(i=>/cover/i.test(i.id+' '+i.href))||images[0];
 return hit?.href||null;
}
async function extractEpubCover(file){const zip=await zipOpen(file),pkg=await epubPackage(zip),path=epubCoverPath(pkg);if(!path)throw Error('沒有封面');const data=await zip.bytes(path);if(!data)throw Error('沒有封面');return new Blob([data],{type:imageType(path)})}
async function parseEpub(file,item){
 const zip=await zipOpen(file),pkg=await epubPackage(zip),{opf,manifest}=pkg;
 const meta=name=>opf.getElementsByTagNameNS('*',name)[0]?.textContent.trim()||'';
 const spine=opf.getElementsByTagNameNS('*','spine')[0];
 const toc=new Map();
 // EPUB 3 navigation document first, then the EPUB 2 NCX.
 const nav=[...manifest.values()].find(i=>/\bnav\b/.test(i.props));
 if(nav){const doc=xmlDocument(await zip.text(nav.href),'application/xhtml+xml')||xmlDocument(await zip.text(nav.href),'text/html');const navs=doc?[...doc.getElementsByTagNameNS('*','nav')]:[];const tocNav=navs.find(n=>/toc/.test(n.getAttribute('epub:type')||n.getAttributeNS('http://www.idpf.org/2007/ops','type')||''))||navs[0];if(tocNav)for(const a of tocNav.getElementsByTagNameNS('*','a')){const href=zipResolve(zipDir(nav.href),a.getAttribute('href'));const title=a.textContent.replace(/\s+/g,' ').trim();if(href&&title&&!toc.has(href))toc.set(href,title)}}
 if(!toc.size){const ncxItem=manifest.get(spine?.getAttribute('toc'))||[...manifest.values()].find(i=>i.type==='application/x-dtbncx+xml');if(ncxItem){const doc=xmlDocument(await zip.text(ncxItem.href));if(doc)for(const point of doc.getElementsByTagNameNS('*','navPoint')){const src=point.getElementsByTagNameNS('*','content')[0]?.getAttribute('src'),label=point.getElementsByTagNameNS('*','text')[0]?.textContent.replace(/\s+/g,' ').trim();const href=zipResolve(zipDir(ncxItem.href),src);if(href&&label&&!toc.has(href))toc.set(href,label)}}}
 const chapters=[];let lastTitle='';
 for(const ref of spine?spine.getElementsByTagNameNS('*','itemref'):[]){
  const entry=manifest.get(ref.getAttribute('idref'));if(!entry||!/html|xml/.test(entry.type))continue;
  const named=toc.get(entry.href);const index=chapters.length;
  const title=named||(index===0?'封面':lastTitle?lastTitle+'（續）':'第 '+(index+1)+' 節');if(named)lastTitle=named;
  chapters.push({title,href:entry.href,ownHeading:true,quiet:!named});
 }
 if(!chapters.length)throw Error('EPUB 沒有可閱讀的章節。');
 return {title:meta('title')||item.title,author:meta('creator'),lang:meta('language')||'zh-Hant',format:'epub',zip,urls:new Map(),chapters};
}
const EPUB_KEEP=new Set(['p','h1','h2','h3','h4','h5','h6','br','hr','em','i','strong','b','u','s','sub','sup','small','ruby','rt','rp','rb','blockquote','ul','ol','li','table','thead','tbody','tfoot','tr','td','th','figure','figcaption','pre','code','dl','dt','dd','q','cite']);
const EPUB_BLOCK=new Set(['div','section','article','aside','header','footer','main','nav','center','body']);
const EPUB_DROP=new Set(['script','style','link','meta','title','head','noscript','iframe','object','embed','form','input','button','textarea','select','audio','video','canvas','template','math']);
async function epubImage(book,path){
 if(book.urls.has(path))return book.urls.get(path);
 const data=await book.zip.bytes(path);if(!data){book.urls.set(path,null);return null}
 const url=URL.createObjectURL(new Blob([data],{type:imageType(path)}));book.urls.set(path,url);return url;
}
async function sanitizeEpub(source,target,book,base){
 for(const node of [...source.childNodes]){
  if(node.nodeType===3){target.append(node.nodeValue);continue}
  if(node.nodeType!==1)continue;
  const tag=node.localName.toLowerCase();
  if(EPUB_DROP.has(tag))continue;
  if(tag==='img'||tag==='image'){
   const ref=node.getAttribute('src')||node.getAttributeNS('http://www.w3.org/1999/xlink','href')||node.getAttribute('xlink:href')||node.getAttribute('href');
   const url=ref&&!/^(?:https?:|data:|javascript:)/i.test(ref)?await epubImage(book,zipResolve(base,ref)):null;
   if(url){const img=document.createElement('img');img.src=url;img.alt=node.getAttribute('alt')||'';img.decoding='async';target.append(img)}
   continue;
  }
  if(tag==='svg'){const wrap=document.createElement('div');wrap.className='novel-figure';for(const im of node.getElementsByTagNameNS('*','image'))await sanitizeEpub({childNodes:[im]},wrap,book,base);if(wrap.childNodes.length)target.append(wrap);continue}
  const el=EPUB_KEEP.has(tag)?document.createElement(tag):EPUB_BLOCK.has(tag)?document.createElement('div'):null;
  if(el){await sanitizeEpub(node,el,book,base);target.append(el)}else await sanitizeEpub(node,target,book,base);
 }
}
async function epubChapterHTML(book,chapter){
 const text=await book.zip.text(chapter.href);if(text===null)throw Error('找不到章節檔案');
 const doc=xmlDocument(text,'application/xhtml+xml')||new DOMParser().parseFromString(text,'text/html');
 const body=doc.body||doc.getElementsByTagNameNS('*','body')[0]||doc.documentElement;
 const holder=document.createElement('div');await sanitizeEpub(body,holder,book,zipDir(chapter.href));
 return holder.innerHTML;
}

async function parseNovelFile(file,item){
 const ext=novelExt(item);
 if(ext==='epub')return parseEpub(file,item);
 if(ext==='docx')return parseDocx(file,item);
 return buildTextBook(decodeNovelText(new Uint8Array(await file.arrayBuffer())),item);
}
async function loadNovelCover(item,kind){
 if(item.thumbURL)return item.thumbURL;
 if(!novelHasCover(item))throw Error('沒有封面');
 const rootKey=libraries[kind].rootKey||'session',hasMeta=item.size!=null&&item.mtime!=null;
 if(hasMeta){const cached=await cacheGet('thumbs','n|'+rootKey+'|'+item.id+'|'+item.size+'|'+item.mtime);if(cached?.blob){const url=URL.createObjectURL(cached.blob);activeURLs.add(url);return keepThumb(item,url)}if(cached?.failed)throw Error('沒有封面')}
 const file=await resolveFile(item);item.size=file.size;item.mtime=file.lastModified;
 const key='n|'+rootKey+'|'+item.id+'|'+file.size+'|'+file.lastModified;
 if(item.rootHandle)item.file=null;
 let blob;
 try{const image=await extractEpubCover(file);blob=(typeof createImageBitmap==='function'&&await createCoverThumbnailBlob(image).catch(()=>null))||image}
 catch(error){await cachePut('thumbs',key,{key,failed:true,time:Date.now()});throw error}
 await cachePut('thumbs',key,{key,blob,time:Date.now()});trimThumbs();
 const url=URL.createObjectURL(blob);activeURLs.add(url);return keepThumb(item,url);
}

/* ---------- Reader ---------- */
function stage(){return $('stage')}
function novelVertical(){return Boolean(novelPrefs().vertical)}
function novelScrollMax(){const s=stage();return novelVertical()?Math.max(0,s.scrollWidth-s.clientWidth):Math.max(0,s.scrollHeight-s.clientHeight)}
function novelFrac(){const s=stage(),max=novelScrollMax();if(max<2)return 0;return Math.max(0,Math.min(1,(novelVertical()?Math.abs(s.scrollLeft):s.scrollTop)/max))}
function setNovelFrac(frac){const s=stage(),max=novelScrollMax();if(novelVertical())s.scrollLeft=-frac*max;else s.scrollTop=frac*max}
function applyNovelPrefs(){
 const p=novelPrefs(),s=stage();
 s.style.setProperty('--novel-size',p.fontSize+'px');s.style.setProperty('--novel-leading',p.lineHeight);s.style.setProperty('--novel-measure',p.measure);s.style.setProperty('--novel-gap',p.paraGap+'em');s.style.setProperty('--novel-font',NOVEL_FONTS[p.family]||NOVEL_FONTS.sans);
 s.dataset.novelTheme=p.theme;s.classList.toggle('novel-vertical',Boolean(p.vertical));s.classList.toggle('novel-indent',Boolean(p.indent));
 $('viewer').dataset.novelTheme=p.theme;syncNovelTypePanel();
}
function clearNovelStage(){const s=stage();s.classList.remove('novel-stage','novel-vertical','novel-indent');delete s.dataset.novelTheme;delete $('viewer').dataset.novelTheme;for(const prop of ['--novel-size','--novel-leading','--novel-measure','--novel-gap','--novel-font'])s.style.removeProperty(prop)}
function stopNovel(){
 if(!window.__novelReady)return;// app.js startup calls stopViewer before this module initializes
 stopNovelAuto();closeNovelPanels();novel.token++;
 const book=novel.book;if(book?.urls){for(const url of book.urls.values())if(url)URL.revokeObjectURL(url);book.urls.clear()}
 novel.book=null;novel.item=null;novel.chapter=0;clearNovelStage();
}
function novelProgress(){
 const book=novel.book;if(!book||novel.item!==state.current)return null;
 const frac=Math.round(novelFrac()*10000)/10000,n=book.chapters.length;
 return {chapter:novel.chapter,frac,chapters:n,percent:Math.round(Math.min(1,(novel.chapter+frac)/n)*10000)/10000};
}
function updateNovelLabels(){
 const book=novel.book;
 if(!book){$('viewerCount').textContent='排版中…';$('novelLabel').textContent='–';$('novelPercent').textContent='';return}
 const n=book.chapters.length,pct=Math.round(Math.min(1,(novel.chapter+novelFrac())/n)*100);
 $('viewerCount').textContent=`第 ${novel.chapter+1} / ${n} 章 · ${pct}%`;
 $('novelLabel').textContent=`${novel.chapter+1} / ${n}`;$('novelPercent').textContent=pct+'%';
 const seek=$('novelSeek');seek.max=n;seek.disabled=n<2;if(document.activeElement!==seek)seek.value=novel.chapter+1;seek.setAttribute('aria-valuetext',`第 ${novel.chapter+1} 章：${book.chapters[novel.chapter].title}`);
 $('novelSeek').closest('.novel-progress').style.setProperty('--novel-fill',(n>1?novel.chapter/(n-1)*100:100)+'%');
 document.querySelector('[data-action="novel-prev"]').disabled=novel.chapter<=0;document.querySelector('[data-action="novel-next"]').disabled=novel.chapter>=n-1;
}
async function openNovel(item){
 stopNovel();
 const token=novel.token,s=stage();novel.item=item;
 $('viewer').classList.remove('single');s.classList.remove('video-stage');s.classList.add('novel-stage');applyNovelPrefs();
 s.innerHTML='<div class="novel-status" role="status">正在排版…</div>';updateNovelLabels();
 try{
  let book=novel.cache.get(item.id);
  if(book)novel.cache.delete(item.id);
  else{const file=await resolveFile(item);if(token!==novel.token)return;book=await parseNovelFile(file,item);if(item.rootHandle)item.file=null}
  if(token!==novel.token)return;
  if(book.format==='epub')book.urls=book.urls||new Map();
  novel.cache.set(item.id,book);while(novel.cache.size>3)novel.cache.delete(novel.cache.keys().next().value);
  novel.book=book;$('novelTocMeta').textContent=book.chapters.length.toLocaleString()+' 章'+(book.chars?' · 約 '+formatChars(book.chars):'')+(book.author?' · '+book.author:'');novel.tocDirty=true;
  const saved=state.progress[item.id],chapter=Math.min(Math.max(0,saved?.chapter||0),book.chapters.length-1);
  await renderNovelChapter(chapter,saved?.chapter===chapter?saved.frac||0:0);
 }catch(error){
  if(token!==novel.token)return;
  s.innerHTML=`<div class="novel-status novel-error" role="alert"><strong>無法開啟這本小說</strong><p>${escapeHTML(error.message||String(error))}</p><button data-action="exit-viewer">返回書庫</button></div>`;pressables(s);updateNovelLabels();
 }
}
function formatChars(n){return n>=10000?(Math.round(n/1000)/10).toLocaleString()+' 萬字':n.toLocaleString()+' 字'}
async function renderNovelChapter(index,frac=0){
 const book=novel.book;if(!book)return;const token=novel.token;
 index=Math.max(0,Math.min(book.chapters.length-1,index));
 const ch=book.chapters[index];let body;
 try{body=ch.paras?ch.paras.map(t=>`<p>${escapeHTML(t)}</p>`).join(''):ch.href?await epubChapterHTML(book,ch):ch.html}
 catch(error){body=`<p class="novel-note">此章節無法讀取：${escapeHTML(error.message)}</p>`}
 if(token!==novel.token||novel.book!==book)return;
 const n=book.chapters.length,s=stage();novel.chapter=index;novel.userMoved=false;
 s.innerHTML=`<article class="novel-page" lang="${escapeHTML(book.lang||'zh-Hant')}"><header class="novel-chapter-head"><span class="novel-kicker">${escapeHTML(book.title)}<span aria-hidden="true"> · </span>${index+1} / ${n}</span>${ch.ownHeading||ch.quiet?'':`<h2>${escapeHTML(ch.title)}</h2>`}</header><div class="novel-body">${body}</div><nav class="novel-chapter-nav" aria-label="章節切換">${index>0?'<button data-action="novel-prev-inline">上一章</button>':'<span></span>'}${index<n-1?`<button class="primary" data-action="novel-next-inline">下一章<span class="novel-next-title">${escapeHTML(book.chapters[index+1].title)}</span></button>`:'<span class="novel-end">全書完</span>'}</nav></article>`;
 cancelAnimationFrame(novel.scrollAnim);novel.scrollTarget=null;
 if(ch.quiet&&ch.href){const heading=s.querySelector('.novel-body h1,.novel-body h2,.novel-body h3')?.textContent.replace(/\s+/g,' ').trim();if(heading&&heading.length<=60){ch.title=heading;ch.quiet=false;novel.tocDirty=true}}
 pressables(s);setNovelFrac(frac);updateNovelLabels();syncNovelToc();saveProgress(false);
 const images=[...s.querySelectorAll('.novel-body img')];
 if(images.length&&frac>0){await Promise.race([Promise.allSettled(images.map(img=>img.decode())),new Promise(r=>setTimeout(r,1500))]);if(token===novel.token&&novel.chapter===index&&!novel.userMoved){setNovelFrac(frac);updateNovelLabels()}}
}
function novelChapter(delta,{toEnd=false}={}){
 const book=novel.book;if(!book)return false;const next=novel.chapter+delta;
 if(next<0||next>=book.chapters.length){announce(delta>0?'已是最後一章':'已是第一章');return false}
 renderNovelChapter(next,toEnd?1:0);return true;
}
function novelPage(direction){
 const s=stage(),vertical=novelVertical(),size=(vertical?s.clientWidth:s.clientHeight)-120,frac=novelFrac(),max=novelScrollMax();
 if(direction>0&&(max<2||frac>.995))return novelChapter(1);
 if(direction<0&&(max<2||frac<.005))return novelChapter(-1,{toEnd:true});
 novel.userMoved=true;animateNovelScroll(direction*size);
 return true;
}
// Chromium ignores behavior:'smooth' inside vertical-rl scrollers, so page turns animate by hand.
function animateNovelScroll(distance,duration=200){
 const s=stage(),vertical=novelVertical(),max=novelScrollMax(),from=vertical?Math.abs(s.scrollLeft):s.scrollTop,to=Math.max(0,Math.min(max,(novel.scrollTarget??from)+distance));
 cancelAnimationFrame(novel.scrollAnim);novel.scrollTarget=to;
 const apply=pos=>{if(vertical)s.scrollLeft=-pos;else s.scrollTop=pos};
 if(matchMedia('(prefers-reduced-motion: reduce)').matches||duration<=0){apply(to);novel.scrollTarget=null;return}
 const start=performance.now();
 const step=now=>{const t=Math.min(1,(now-start)/duration),eased=1-Math.pow(1-t,3);apply(from+(to-from)*eased);if(t<1)novel.scrollAnim=requestAnimationFrame(step);else novel.scrollTarget=null};
 novel.scrollAnim=requestAnimationFrame(step);
}
function novelLine(direction){novel.userMoved=true;animateNovelScroll(direction*novelPrefs().fontSize*novelPrefs().lineHeight*2,120)}
function handleNovelKey(e){
 if(e.code==='ArrowLeft'){novelChapter(-1);return true}
 if(e.code==='ArrowRight'){novelChapter(1);return true}
 if(e.code==='ArrowDown'){novelLine(1);return true}
 if(e.code==='ArrowUp'){novelLine(-1);return true}
 if(e.code==='PageDown'||(e.code==='Space'&&!e.shiftKey)){novelPage(1);return true}
 if(e.code==='PageUp'||(e.code==='Space'&&e.shiftKey)){novelPage(-1);return true}
 if(e.code==='Home'){novel.userMoved=true;setNovelFrac(0);return true}
 if(e.code==='End'){novel.userMoved=true;setNovelFrac(1);return true}
 if(['Equal','NumpadAdd'].includes(e.code)){setNovelPref('fontSize',novelPrefs().fontSize+1);return true}
 if(['Minus','NumpadSubtract'].includes(e.code)){setNovelPref('fontSize',novelPrefs().fontSize-1);return true}
 if(e.code==='KeyT'){toggleNovelPanel('toc');return true}
 if(e.code==='F11'){fullscreen();return true}
 return false;
}

/* Auto scroll keeps sub-pixel position and continues into the next chapter. */
function stopNovelAuto(){novel.auto=false;cancelAnimationFrame(novel.autoFrame);const b=$('novelAuto');if(b){b.innerHTML=icon('play');b.setAttribute('aria-label','開始自動捲動');b.setAttribute('aria-pressed','false')}}
function toggleNovelAuto(){
 if(novel.auto){stopNovelAuto();return}
 if(!novel.book)return;novel.auto=true;novel.autoLast=0;novel.autoPos=novelVertical()?Math.abs(stage().scrollLeft):stage().scrollTop;
 const b=$('novelAuto');b.innerHTML=icon('pause');b.setAttribute('aria-label','停止自動捲動');b.setAttribute('aria-pressed','true');
 const tick=now=>{
  if(!novel.auto)return;
  if(novel.autoLast&&!document.hidden&&!novel.turning){
   const s=stage(),vertical=novelVertical(),current=vertical?Math.abs(s.scrollLeft):s.scrollTop,max=novelScrollMax();
   if(Math.abs(current-novel.autoPos)>3)novel.autoPos=current;
   novel.autoPos+=(now-novel.autoLast)/1000*novelPrefs().autoSpeed;
   if(novel.autoPos>=max-1){
    if(novel.chapter<novel.book.chapters.length-1){novel.turning=true;renderNovelChapter(novel.chapter+1,0).finally(()=>{novel.turning=false;novel.autoPos=0})}
    else{setNovelFrac(1);stopNovelAuto();announce('已讀到最後');return}
   }else if(vertical)s.scrollLeft=-novel.autoPos;else s.scrollTop=novel.autoPos;
  }
  novel.autoLast=now;novel.autoFrame=requestAnimationFrame(tick);
 };
 novel.autoFrame=requestAnimationFrame(tick);
}

/* Panels: table of contents (left) and typography (above the dock). */
function closeNovelPanels(){for(const id of ['novelToc','novelType']){const panel=$(id);if(!panel)continue;panel.classList.remove('open');panel.inert=true}$('novelTocButton')?.setAttribute('aria-expanded','false');$('novelTypeButton')?.setAttribute('aria-expanded','false')}
function novelPanelOpen(){if(!window.__novelReady)return false;return Boolean(document.querySelector('.novel-panel.open'))}
function toggleNovelPanel(which){
 const id=which==='toc'?'novelToc':'novelType',panel=$(id),open=!panel.classList.contains('open');
 closeNovelPanels();if(!open){stage().focus();return}
 if(which==='toc'){if(!novel.book)return;$('novelTocSearch').value='';novel.tocDirty=true;syncNovelToc(true)}else syncNovelTypePanel();
 panel.classList.add('open');panel.inert=false;$(which==='toc'?'novelTocButton':'novelTypeButton').setAttribute('aria-expanded','true');showChrome();
 if(which==='toc')($('novelTocList').querySelector('.active')||$('novelTocSearch')).focus({preventScroll:true});else panel.querySelector('button,input')?.focus();
}
function syncNovelToc(scroll=false){
 const book=novel.book,list=$('novelTocList');if(!book||!list)return;
 const query=$('novelTocSearch').value.trim().toLocaleLowerCase();
 if(novel.tocDirty||novel.tocQuery!==query){
  novel.tocDirty=false;novel.tocQuery=query;
  list.innerHTML=book.chapters.map((ch,i)=>query&&!ch.title.toLocaleLowerCase().includes(query)?'':`<button class="novel-toc-item" data-novel-chapter="${i}"><span class="num">${i+1}</span><span class="name">${escapeHTML(ch.title)}</span></button>`).join('')||'<p class="muted small novel-toc-empty">沒有符合的章節</p>';
  pressables(list);
 }
 list.querySelectorAll('[data-novel-chapter]').forEach(b=>{const i=Number(b.dataset.novelChapter),active=i===novel.chapter;b.classList.toggle('active',active);b.classList.toggle('read',i<novel.chapter);if(active)b.setAttribute('aria-current','true');else b.removeAttribute('aria-current')});
 if(scroll)list.querySelector('.active')?.scrollIntoView({block:'center'});
}
function syncNovelTypePanel(){
 const p=novelPrefs();if(!$('novelType'))return;
 $('novelSizeOut').textContent=p.fontSize;$('novelLineHeight').value=p.lineHeight;$('novelLineOut').textContent=Number(p.lineHeight).toFixed(1);
 $('novelMeasure').value=p.measure;$('novelMeasureOut').textContent=p.measure+' 字';$('novelParaGap').value=p.paraGap;$('novelGapOut').textContent=Number(p.paraGap).toFixed(1);
 $('novelVertical').checked=Boolean(p.vertical);$('novelIndent').checked=Boolean(p.indent);$('novelAutoSpeed').value=p.autoSpeed;
 document.querySelectorAll('button[data-novel-family]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.novelFamily===p.family));
 document.querySelectorAll('button[data-novel-theme]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.novelTheme===p.theme));
}
const NOVEL_LIMITS={fontSize:[14,40],lineHeight:[1.3,2.8],measure:[16,64],paraGap:[0,2],autoSpeed:[5,600]};
function setNovelPref(key,value){
 const p=novelPrefs();
 if(NOVEL_LIMITS[key]){value=Number(value);if(!Number.isFinite(value))return;value=Math.max(NOVEL_LIMITS[key][0],Math.min(NOVEL_LIMITS[key][1],value))}
 if(p[key]===value){syncNovelTypePanel();return}
 const frac=novel.book?novelFrac():0;p[key]=value;applyNovelPrefs();
 if(novel.book&&key!=='autoSpeed'){setNovelFrac(frac);updateNovelLabels()}
 persist();
}

$('novelTocSearch').addEventListener('input',()=>syncNovelToc());
$('novelSeek').addEventListener('input',e=>{const book=novel.book;if(!book)return;const i=Number(e.target.value)-1;$('novelLabel').textContent=`${i+1} / ${book.chapters.length}`;e.target.title=book.chapters[i]?.title||'';showChrome()});
$('novelSeek').addEventListener('change',e=>{if(novel.book)renderNovelChapter(Number(e.target.value)-1,0)});
$('novelLineHeight').addEventListener('input',e=>setNovelPref('lineHeight',Math.round(Number(e.target.value)*10)/10));
$('novelMeasure').addEventListener('input',e=>setNovelPref('measure',Number(e.target.value)));
$('novelParaGap').addEventListener('input',e=>setNovelPref('paraGap',Math.round(Number(e.target.value)*10)/10));
$('novelVertical').addEventListener('change',e=>{stopNovelAuto();setNovelPref('vertical',e.target.checked)});
$('novelIndent').addEventListener('change',e=>setNovelPref('indent',e.target.checked));
$('novelAutoSpeed').addEventListener('change',e=>{const n=Number(e.target.value);if(!Number.isFinite(n)||n<5||n>600){e.target.value=novelPrefs().autoSpeed;announce('請輸入 5～600');return}setNovelPref('autoSpeed',n)});
for(const id of ['novelToc','novelType'])$(id).addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();toggleNovelPanel(id==='novelToc'?'toc':'type')}else e.stopPropagation()});
document.addEventListener('click',event=>{
 const b=event.target.closest('button');if(!b)return;
 if(b.dataset.novelChapter!==undefined){renderNovelChapter(Number(b.dataset.novelChapter),0);if(innerWidth<900)closeNovelPanels();return}
 if(b.dataset.novelFamily){setNovelPref('family',b.dataset.novelFamily);return}
 if(b.dataset.novelTheme){setNovelPref('theme',b.dataset.novelTheme);return}
 if(b.dataset.novelStep){const [key,delta]=b.dataset.novelStep.split(':');setNovelPref(key,novelPrefs()[key]+Number(delta));return}
 const actions={'novel-prev':()=>novelChapter(-1),'novel-next':()=>novelChapter(1),'novel-prev-inline':()=>novelChapter(-1),'novel-next-inline':()=>novelChapter(1),'novel-toc':()=>toggleNovelPanel('toc'),'novel-type':()=>toggleNovelPanel('type'),'novel-auto':toggleNovelAuto,'novel-reset-type':()=>{const frac=novel.book?novelFrac():0;state.novelPrefs={...NOVEL_DEFAULTS};applyNovelPrefs();if(novel.book){setNovelFrac(frac);updateNovelLabels()}persist();announce('已恢復預設排版')}};
 actions[b.dataset.action]?.();
});
// Light-dismiss the typography panel; the table of contents stays until closed.
document.addEventListener('pointerdown',e=>{const panel=$('novelType');if(panel.classList.contains('open')&&!panel.contains(e.target)&&!e.target.closest('#novelTypeButton,[data-action="settings"]')){panel.classList.remove('open');panel.inert=true;$('novelTypeButton').setAttribute('aria-expanded','false')}},true);
$('stage').addEventListener('scroll',()=>{if(state.current?.type!=='novel'||!novel.book||novel.scrollFrame)return;novel.scrollFrame=requestAnimationFrame(()=>{novel.scrollFrame=0;if(state.current?.type!=='novel'||!novel.book)return;updateNovelLabels();saveProgress(false)})},{passive:true});
$('stage').addEventListener('wheel',e=>{if(state.current?.type!=='novel')return;novel.userMoved=true;if(!novelVertical()||e.ctrlKey||Math.abs(e.deltaX)>Math.abs(e.deltaY))return;e.preventDefault();const unit=e.deltaMode===1?novelPrefs().fontSize*1.5:e.deltaMode===2?stage().clientWidth:1;stage().scrollLeft-=e.deltaY*unit},{passive:false});
$('stage').addEventListener('pointerdown',()=>{if(state.current?.type==='novel')novel.userMoved=true},{passive:true});
window.previewAPI.novel=()=>({open:Boolean(novel.book),title:novel.book?.title,format:novel.book?.format,chapter:novel.chapter,chapters:novel.book?.chapters.length||0,titles:novel.book?.chapters.slice(0,8).map(c=>c.title),frac:novel.book?novelFrac():0,prefs:{...novelPrefs()}});
pressables();
window.__novelReady=true;
