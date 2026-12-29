import {readdir,readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,relative} from 'node:path';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {parse} from 'parse5';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {imageSize} from 'image-size';
import {siteConfig} from '../src/site.config';
import {mapDirectoryMocs} from '../src/content/directory-moc';
import {verifyStyles} from './styles-contract';
import {validateGraph} from '../src/runtime/graph-view';
import {hasBiro,biroPath,biroURL,legacyBiroBytes} from '../src/fonts';
import {createRequire} from 'node:module';
import {readMapData,groupPoints,type MapData} from '../src/maps/types';
const root=resolve('dist'),base=siteConfig.base,siteOrigin=new URL(siteConfig.site).origin,files:string[]=[];
async function walk(dir:string){for(const entry of await readdir(dir,{withFileTypes:true})){const path=resolve(dir,entry.name);if(entry.isDirectory())await walk(path);else files.push(relative(root,path));}}
await walk(root);const all=new Set(files),html=new Map<string,{ids:Set<string>;links:{value:string;kind:string}[]}>();
const initialCSS=new Set<string>(),maps=new Map<string,MapData>();
const leafletRequire=createRequire(import.meta.resolve('astro-leaflet/leaflet'));
const leafletSprites=new Map(await Promise.all(['layers','layers-2x','marker-icon'].map(async name=>{
  const bytes=await readFile(leafletRequire.resolve(`leaflet/dist/images/${name}.png`));
  return [name,createHash('sha256').update(bytes).digest('hex')] as const;
})));
// Follow static JS imports as well as entry tags; shared Motion chunks are not free.
const moduleGraph=await build({entryPoints:files.filter(f=>f.endsWith('.js')).map(f=>resolve(root,f)),bundle:true,write:false,metafile:true,outdir:'/tmp/notes-verify-unused',logLevel:'silent'});
const jsImports=new Map(Object.entries(moduleGraph.metafile!.inputs).map(([path,input])=>[resolve(path),input.imports.filter(i=>!i.external&&i.kind==='import-statement').map(i=>resolve(i.path))]));
const mapImports=new Map(Object.entries(moduleGraph.metafile!.inputs).map(([path,input])=>[resolve(path),input.imports.filter(i=>!i.external&&['import-statement','dynamic-import'].includes(i.kind)).map(i=>resolve(i.path))]));
let publicGraph:any;
const localGraphs:{file:string;ids:Set<string>;current:string}[]=[];
const usedHan=new Set<number>();
const archiveEntries=new Set<string>(),archiveMocs:{source:string;href:string;root:string}[]=[],archiveIndexes:{source:string;href:string;folder:string}[]=[];
const commentTitles=new Map<string,string>();
const attributes=(node:any)=>Object.fromEntries((node.attrs||[]).map((a:{name:string;value:string})=>[a.name,a.value]));
const errors:string[]=[],stats={pages:0,localLinks:0,internalTextLinks:0,externalTextLinks:0,initialJsGzipMax:0,cssGzip:0,cssGzipMaxPage:0,cssGzipTotal:0,deferredCssGzip:0,mapJsGzip:0,leafletSpriteBytes:0,journeyPoints:0,journeyPlaces:0,fontBytes:0,searchGzip:0,searchMetaGzip:0,searchBodyGzip:0,graphGzip:0,archiveMocLinks:0,archiveIndexLinks:0};
const gzipSizeCache=new Map<string,number>();
async function cachedGzipSize(path:string){
  const hit=gzipSizeCache.get(path);
  if(hit!==undefined)return hit;
  const size=gzipSync(await readFile(path)).length;
  gzipSizeCache.set(path,size);
  return size;
}
function output(path:string){
  if(!path.startsWith(base))return undefined;let local=decodeURIComponent(path.slice(base.length));
  if(!local)return 'index.html';
  if(local.endsWith('/'))return all.has(local+'index.html')?local+'index.html':undefined;
  return [local,local+'.html',local+'/index.html'].find(f=>all.has(f));
}
for(const file of files){
  assert.ok(!/(^|\/)(?:content|private|\.git|\.obsidian|\.claudian)(?:\/|$)/.test(file),`Forbidden output path ${file}`);
  assert.ok(!/\.(?:md|base|canvas|bib|csl|map|ttf|otf)$/i.test(file),`Forbidden raw source ${file}`);
  const buffer=await readFile(resolve(root,file));
  if(file.endsWith('.css'))stats.cssGzipTotal+=gzipSync(buffer).length;
  if(file.endsWith('.woff2'))stats.fontBytes+=buffer.length;
  if(/^_astro\/.*\.(?:png|jpe?g|gif|webp|avif)$/i.test(file)){
    // These are unchanged vendor CSS sprites, not optimized article images.
    const sprite=/^_astro\/(layers-2x|layers|marker-icon)\.[\w-]+\.png$/.exec(file)?.[1];
    assert.ok(sprite&&leafletSprites.get(sprite)===createHash('sha256').update(buffer).digest('hex'),`Unexpected generated image: ${file}`);
    stats.leafletSpriteBytes+=buffer.length;
  }
  if(file.startsWith('data/search-')){
    const gz=gzipSync(buffer).length;
    stats.searchGzip+=gz;
    if(file.startsWith('data/search-body-'))stats.searchBodyGzip+=gz;
    else stats.searchMetaGzip+=gz;
  }
  if(file.startsWith('data/graph-')){
    stats.graphGzip+=gzipSync(buffer).length;
    const graph=validateGraph(JSON.parse(buffer.toString()));publicGraph=graph;
    for(const node of graph.nodes)if(!output(node.url))errors.push(`${file}: missing graph route ${node.url}`);
  }
  if(!/\.(?:html|json|js|css|xml)$/.test(file))continue;
  const source=buffer.toString();assert.ok(!source.includes('/Users/'),'Absolute local path leaked');assert.ok(!source.includes('sourceMappingURL=data:'),'Inline sourcemap');
  if(!file.endsWith('.html'))continue;
  const doc=parse(source),ids=new Set<string>(),links:{value:string;kind:string}[]=[],scripts:string[]=[],pageStyles:string[]=[];let inlineJs='',favicons=0,friendTitles=0;
  let pageTitle='',hasComments=false;const ogTitles:string[]=[];
  const friendPage=file==='link.html'&&source.includes('id="friend-circle"');
  const archivePage=/^articles(?:\/\d+)?\.html$/.test(file);
  let archiveCards=0,archiveFrames=0,archivePagers=0,archiveFramePosition=-1,archivePagerPosition=-1,position=0,sidebarPosition=-1,discussionPosition=-1;
  function visit(node:any,skipFontText=false){
    skipFontText ||= ['script','style','pre','code','kbd','samp'].includes(node.tagName);
    if(node.nodeName==='#text'&&!skipFontText)for(const char of node.value)if(/\p{Script=Han}/u.test(char))usedHan.add(char.codePointAt(0)!);
    const attrs=attributes(node),classes=(attrs.class||'').split(/\s+/);
    position++;
    if(classes.includes('sidebar'))sidebarPosition=position;
    if(classes.includes('reading-discussion'))discussionPosition=position;
    if(classes.includes('copy-code'))errors.push(`${file}: copy buttons must be added only when JavaScript is active`);
    if(classes.includes('preview-button')||'data-open-preview' in attrs)errors.push(`${file}: removed inline preview pin returned`);
    if(classes.includes('internal-link')){
      stats.internalTextLinks++;
      if(node.tagName!=='a'||new URL(attrs.href||'',siteConfig.site).origin!==siteOrigin)errors.push(`${file}: internal text-link marker must stay on a same-origin anchor`);
    }
    if(classes.includes('external-link-mark')){
      stats.externalTextLinks++;const target=new URL(attributes(node.parentNode).href||'',siteConfig.site);
      if(node.tagName!=='span'||node.parentNode?.tagName!=='a'||attrs['aria-hidden']!=='true'||node.childNodes.length||!['http:','https:'].includes(target.protocol)||target.origin===siteOrigin)errors.push(`${file}: external marker must be an empty, decorative child of an off-site HTTP(S) link`);
    }
    if(classes.some((c:string)=>['code-toolbar','code-language'].includes(c)))errors.push(`${file}: removed code toolbar returned`);
    if(node.tagName==='meta'&&attrs.property==='og:image'&&attrs.content!==new URL(base+'favicon.png',siteConfig.site).href)errors.push(`${file}: sharing image must reuse the configured favicon`);
    if(node.tagName==='title'&&node.parentNode?.tagName==='head')pageTitle=node.childNodes.map((child:{value?:string})=>child.value||'').join('');
    if(node.tagName==='meta'&&attrs.property==='og:title')ogTitles.push(attrs.content);
    if(friendPage){
      if(classes.includes('article-header'))errors.push(`${file}: redundant article header on friend page`);
      if(node.tagName==='h1'){
        friendTitles++;
        if(attrs.id!=='page-title'||node.childNodes.map((child:any)=>child.value||'').join('')!=='近况')errors.push(`${file}: expected only the recent-activity heading`);
      }
    }
    if(archivePage){
      if(attrs['data-note'])archiveCards++;
      if(classes.includes('folder-frame')){archiveFrames++;archiveFramePosition=position;if(!attrs['data-folder-root'])errors.push(`${file}: root archive frame must be omitted`);}
      if(classes.includes('archive-pagination')){archivePagers++;archivePagerPosition=position;}
      const source=attrs['data-note']||attrs['data-directory-moc']||attrs['data-directory-index'];
      if(source){if(archiveEntries.has(source))errors.push(`${file}: duplicate archive representation ${source}`);archiveEntries.add(source);}
      if('data-directory-moc' in attrs){
        let parent=node.parentNode,folder='';
        while(parent){const a=attributes(parent);if('data-folder-root' in a){folder=a['data-folder-root'];break;}parent=parent.parentNode;}
        const heading=node.parentNode?.tagName==='h2'||node.parentNode?.parentNode?.tagName==='h2';
        if(node.tagName!=='a'||!heading||!folder)errors.push(`${file}: MoC must be a native top-level heading link`);
        archiveMocs.push({source:attrs['data-directory-moc'],href:attrs.href,root:folder});
      }
      if('data-directory-index' in attrs){
        let parent=node.parentNode,folder='';
        while(parent){const a=attributes(parent);if('data-folder-path' in a){folder=a['data-folder-path'];break;}parent=parent.parentNode;}
        const heading=/^h[3-6]$/.test(node.parentNode?.tagName||'')||/^h[3-6]$/.test(node.parentNode?.parentNode?.tagName||'');
        if(node.tagName!=='a'||!heading||!folder)errors.push(`${file}: directory index must be a native subdirectory heading link`);
        archiveIndexes.push({source:attrs['data-directory-index'],href:attrs.href,folder});
      }
    }
    if(classes.includes('comments-link'))errors.push(`${file}: removed Discussions link returned`);
    if(classes.some((c:string)=>['graph-local-controls','local-graph-help','graph-node-list','graph-hint','graph-fallback'].includes(c)))errors.push(`${file}: removed graph lists/controls/help`);
    if(node.tagName==='img'){
      if('data-image-optimized' in attrs||attrs.srcset||attrs.sizes)errors.push(`${file}: image must use its original URL, not generated variants`);
      if(attrs.src?.startsWith(base+'_astro/'))errors.push(`${file}: image was rewritten to an Astro asset`);
      if(/\|\d+(?:x\d+)?$/.test(attrs.alt||''))errors.push(`${file}: unresolved OFM image dimensions`);
    }
    if(node.tagName==='link'&&attrs.rel==='modulepreload'&&attrs.href)scripts.push(attrs.href);
    if(node.tagName==='link'&&attrs.rel==='stylesheet'&&attrs.href){const target=output(attrs.href);if(target){initialCSS.add(target);pageStyles.push(target);}}
    if('data-preview' in attrs&&node.tagName==='a'&&attrs.href){
      const previewURL=new URL(attrs.href,siteConfig.site);
      if(previewURL.pathname===base+'404'||previewURL.pathname===base+'404.html')errors.push(`${file}: previewable link ${attrs['data-preview']} resolved to 404`);
    }
    if('data-map' in attrs){
      const map=readMapData(attrs['data-map']);
      if(file!=='journey.html'||maps.has(file))errors.push(`${file}: unexpected or duplicate discovery map`);
      maps.set(file,map);stats.journeyPoints+=map.points.length;stats.journeyPlaces+=groupPoints(map.points).length;
      if(node.tagName!=='section')errors.push(`${file}: map needs an accessible section`);
    }
    if(node.tagName==='link'&&attrs.rel==='icon'){
      favicons++;
      if(attrs.href!==base+'favicon.png'||attrs.type!=='image/png')errors.push(`${file}: favicon must use the base-aware original PNG`);
    }
    const discussion=new URL('/'+(file==='index.html'?'':file.replace(/index\.html$/,'').replace(/\.html$/,'')),siteConfig.site).href;
    if('data-comments' in attrs){hasComments=true;const config=JSON.parse(attrs['data-config']);if(config.enabled!==true||'term' in config)errors.push(`${file}: comments must use the Open Graph title, not a custom URL term`);}
    if(attrs.name==='giscus:backlink'&&attrs.content!==discussion)errors.push(`${file}: comments backlink points to a preview URL`);
    if(classes.includes('comments-status')&&(!('hidden' in attrs)||(node.childNodes||[]).some((n:any)=>n.value?.trim())))errors.push(`${file}: comments show placeholder engineering text`);
    if('data-local-graph' in attrs){
      const ids=new Set<string>(),current:string[]=[],box=attrs.viewBox.split(/\s+/).map(Number);
      function graphNode(n:any){
        const a=attributes(n);
        if(a['data-node-id']){if(ids.has(a['data-node-id']))errors.push(`${file}: duplicate local node`);ids.add(a['data-node-id']);if(a['aria-current']==='page')current.push(a['data-node-id']);}
        if((a.class||'').split(/\s+/).includes('current-node')&&(Number(a.cx)!==box[0]+box[2]/2||Number(a.cy)!==box[1]+box[3]/2))errors.push(`${file}: current note is not centred`);
        n.childNodes?.forEach(graphNode);
      }
      graphNode(node);if(current.length!==1)errors.push(`${file}: local graph must have one current note`);
      localGraphs.push({file,ids,current:current[0]});
    }
    if(node.tagName==='html'&&('data-biro' in attrs)!==hasBiro())errors.push(`${file}: font availability mismatch`);
    const hoverPage=file==='updates.html'||file==='link.html'||file.startsWith('tags/'),motionCard=classes.includes('note-card')||classes.includes('friend-card');
    if('data-control-motion' in attrs&&(!archivePage||!classes.includes('archive-control')||attrs['aria-disabled']))errors.push(`${file}: floating motion must stay on enabled archive controls`);
    if(archivePage&&classes.includes('archive-control')&&!attrs['aria-disabled']&&!('data-control-motion' in attrs))errors.push(`${file}: enabled archive controls need shared Motion`);
    if('data-card-motion' in attrs&&(!hoverPage||classes.includes('stack-card')||!motionCard))errors.push(`${file}: card hover motion must stay on updates/tag/friend cards, never archive stacks`);
    if(hoverPage&&motionCard&&!('data-card-motion' in attrs))errors.push(`${file}: expected opt-in card hover motion`);
    if(attrs.id){if(ids.has(attrs.id))errors.push(`${file}: duplicate id ${attrs.id}`);ids.add(attrs.id);}
    if(node.tagName==='script'){
      if(attrs.src)scripts.push(attrs.src);
      else if(attrs.type!=='application/json')inlineJs+=(node.childNodes||[]).map((n:{value?:string})=>n.value||'').join('');
    }
    for(const attr of ['href','src','data-search-index','data-search-body','data-graph-index'])if(attrs[attr]&&!['canonical','alternate'].includes(attrs.rel)&&!attrs[attr].startsWith('data:'))links.push({value:attrs[attr],kind:attr});
    for(const attr of Object.keys(attrs))if(attr.startsWith('on'))errors.push(`${file}: inline event handler`);
    if(node.tagName==='iframe')errors.push(`${file}: unsolicited iframe`);
    node.childNodes?.forEach((child:any)=>visit(child,skipFontText));
  }
  visit(doc);html.set(file,{ids,links});stats.pages++;
  if(archivePage&&(archiveCards>siteConfig.archive.pageSize||archiveFrames>1))errors.push(`${file}: archive slice exceeds the configured article limit or mixes frames`);
  if(archivePage&&(archivePagers>1||(archivePagers===1&&archivePagerPosition>=archiveFramePosition)))errors.push(`${file}: archive must have a single pager above its frame`);
  if(sidebarPosition>=0&&discussionPosition<=sidebarPosition)errors.push(`${file}: mobile comments must follow the complete sidebar`);
  const suffix=' · '+siteConfig.brand.name,title=pageTitle.endsWith(suffix)?pageTitle.slice(0,-suffix.length):pageTitle;
  if(ogTitles.length!==1||!title||ogTitles[0]!==title)errors.push(`${file}: Open Graph title must equal the page title without site branding or filename suffixes`);
  if(hasComments){
    const previous=commentTitles.get(ogTitles[0]);
    if(previous)errors.push(`${file}: duplicate comment title ${JSON.stringify(ogTitles[0])} also used by ${previous}`);
    else commentTitles.set(ogTitles[0],file);
  }
  if(favicons!==1)errors.push(`${file}: expected one favicon link`);
  if(friendPage&&friendTitles!==1)errors.push(`${file}: expected exactly one recent-activity h1`);
  let scriptSize=inlineJs?gzipSync(inlineJs).length:0;
  const initial=new Set<string>();
  function include(path:string){if(initial.has(path))return;initial.add(path);for(const child of jsImports.get(path)||[])include(child);}
  for(const script of scripts){assert.ok(!/^https?:/.test(script),'No unsolicited remote scripts');const target=output(script);if(target)include(resolve(root,target));}
  for(const path of initial)scriptSize+=await cachedGzipSize(path);
  stats.initialJsGzipMax=Math.max(stats.initialJsGzipMax,scriptSize);
  let pageCss=0;
  for(const cssFile of new Set(pageStyles))pageCss+=await cachedGzipSize(resolve(root,cssFile));
  stats.cssGzipMaxPage=Math.max(stats.cssGzipMaxPage,pageCss);
}
for(const file of initialCSS)stats.cssGzip+=await cachedGzipSize(resolve(root,file));
stats.deferredCssGzip=stats.cssGzipTotal-stats.cssGzip;
const mapModules=new Set<string>();
function includeMap(path:string){if(mapModules.has(path))return;mapModules.add(path);for(const child of mapImports.get(path)||[])includeMap(child);}
// Include both lazy layers, route bootstraps and every static/dynamic descendant.
for(const file of files)if(/^_astro\/(?:map-view|maps|(?:MapView|Leaflet)\.astro_astro_type_script_index_0_lang)\.[\w-]+\.js$/.test(file))includeMap(resolve(root,file));
for(const file of initialCSS)assert.ok(!(await readFile(resolve(root,file),'utf8')).includes('.leaflet-pane'),'Leaflet CSS must remain visibility-loaded, not route-hoisted');
for(const path of mapModules)stats.mapJsGzip+=gzipSync(await readFile(path)).length;
assert.ok(!maps.size||mapModules.size,'A rendered map needs its deferred viewer module');
for(const [file,map] of maps)for(const point of map.points){
  if(!publicGraph.nodes.some((node:{id:string;url:string})=>node.id==='page:'+point.id&&node.url===point.url))errors.push(`${file}: map point is outside public discovery data`);
  if(!output(point.url))errors.push(`${file}: missing map article ${point.url}`);
}
const publicPages: {source:string;url:string;title:string;publish:true;unlisted:boolean}[]=publicGraph.nodes.filter((n:any)=>n.type==='page').map((n:any)=>({source:n.id.slice(5),url:n.url,title:n.label,publish:true,unlisted:false}));
const expectedMocs=new Set(mapDirectoryMocs(publicPages,archiveMocs.map(({root})=>({path:root,title:root}))).flatMap(d=>d.moc?[d.moc.source]:[]));
const archiveExpected=new Set(publicPages.filter(n=>n.source.includes('/')||expectedMocs.has(n.source)).map(n=>n.source));
if(archiveExpected.size!==archiveEntries.size||[...archiveExpected].some(source=>!archiveEntries.has(source)))errors.push('Archive must represent each discoverable directory page or mapped MoC exactly once, omitting standalone root pages');
for(const moc of archiveMocs){
  const page=publicGraph.nodes.find((n:any)=>n.id==='page:'+moc.source);
  const key=(s:string)=>s.replace(/^\d+[-_ ]+/,'').normalize('NFC').toLowerCase();
  if(!page||page.url!==moc.href||key(moc.source.split('/').at(-1)!.replace(/-toc\.md$/i,''))!==key(moc.root))errors.push(`Invalid archive MoC mapping for ${moc.root}`);
}
for(const idx of archiveIndexes){
  const page=publicGraph.nodes.find((n:any)=>n.id==='page:'+idx.source);
  if(!page||page.url!==idx.href||idx.source!==idx.folder+'/index.md')errors.push(`Invalid archive directory index mapping for ${idx.folder}`);
}
stats.archiveMocLinks=archiveMocs.length;
stats.archiveIndexLinks=archiveIndexes.length;
for(const local of localGraphs){
  // An unlisted current page is deliberately absent from discovery data; that
  // branch is covered with synthetic fixtures, not a fabricated public node.
  if(!publicGraph?.nodes.some((n:any)=>n.id===local.current))continue;
  const expected=new Set([local.current]);
  for(const edge of publicGraph.edges){if(edge.from===local.current)expected.add(edge.to);if(edge.to===local.current)expected.add(edge.from);}
  if(expected.size!==local.ids.size||[...expected].some(id=>!local.ids.has(id)))errors.push(`${local.file}: local graph is not the strict one-hop neighbourhood`);
}
for(const [file,page] of html){
  const pageURL=new URL(base+(file==='index.html'?'':file.replace(/index\.html$/,'').replace(/\.html$/,'')),'https://local.invalid');
  for(const {value} of page.links){
    let parsed:URL;try{parsed=new URL(value,pageURL);}catch{errors.push(`${file}: malformed URL`);continue;}
    if(parsed.origin!=='https://local.invalid')continue;
    const target=output(parsed.pathname);stats.localLinks++;
    if(!target){errors.push(`${file}: missing target ${value}`);continue;}
    if(parsed.hash&&html.has(target)){
      let id:string;try{id=decodeURIComponent(parsed.hash.slice(1));}catch{continue;}
      if(id&&!html.get(target)!.ids.has(id))errors.push(`${file}: missing fragment ${value}`);
    }
  }
}
assert.ok(stats.internalTextLinks>0&&stats.externalTextLinks>0,'Published prose must retain both internal and external link affordances');
const favicon=await readFile(resolve(root,'favicon.png'));
assert.deepEqual(favicon,await readFile('public/favicon.png'),'Build must preserve the original favicon bytes');
const icon=imageSize(favicon);assert.equal(icon.type,'png');assert.equal(icon.width,32);assert.equal(icon.height,32);
if(hasBiro()){
  const font=output(biroURL(base));assert.ok(font,'Local build must include the supplied Biro font');
  assert.deepEqual(await readFile(resolve(root,font)),await readFile(biroPath()),'Build must preserve the supplied font bytes');
}
verifyStyles((await Promise.all(files.filter(f=>f.endsWith('.css')).map(f=>readFile(resolve(root,f),'utf8')))).join('\n'));
// CSS public-font URLs must also honor a non-root base.
for(const file of files.filter(f=>f.endsWith('.css'))){const text=await readFile(resolve(root,file),'utf8');for(const match of text.matchAll(/url\(["']?([^\s)"']+)/g)){if(match[1].startsWith('data:'))continue;const target=new URL(match[1],'https://local.invalid'+base+file);if(!output(target.pathname))errors.push(`${file}: missing CSS resource ${match[1]}`);}}
// Collect budget failures alongside route failures so the saved report stays complete.
if(stats.initialJsGzipMax>20*1024)errors.push(`Initial JS exceeds budget: ${stats.initialJsGzipMax}`);
if(stats.cssGzip>14*1024)errors.push(`Shared/route CSS exceeds budget: ${stats.cssGzip}`);
if(stats.deferredCssGzip>8*1024)errors.push(`Deferred map CSS exceeds budget: ${stats.deferredCssGzip}`);
if(stats.mapJsGzip>80*1024)errors.push(`Deferred map JS exceeds budget: ${stats.mapJsGzip}`);
// The author's explicit original-Biro choice is accounted separately, not
// hidden. Complete coverage is now a sharded archive, not the old three files;
// enforce separate UI, per-shard and total archive budgets below.
const biroBytes=hasBiro()?(await readFile(biroPath())).length:0;
assert.ok(biroBytes<=legacyBiroBytes,`Biro exceeds its recorded source size: ${biroBytes}`);
const fontManifest=JSON.parse(await readFile('src/fonts/generated/manifest.json','utf8'));
const generatedFonts=fontManifest.fonts.flatMap((font:any)=>font.files);
const hanCoverage=new Set(fontManifest.fonts.find((font:any)=>font.id==='notes-cjk').files.flatMap((file:any)=>file.codepoints));
const unsupportedHan=[...usedHan].filter(cp=>!hanCoverage.has(cp)).map(cp=>'U+'+cp.toString(16).toUpperCase());
Object.assign(stats,{hanCodepoints:usedHan.size,unsupportedHan});
if(unsupportedHan.length)console.warn(`[fonts] Source font lacks ${unsupportedHan.length} rendered Han codepoints; system fallback remains necessary.`);
const uiFontBytes=generatedFonts.filter((font:any)=>font.ui).reduce((sum:number,font:any)=>sum+font.bytes,0);
assert.ok(uiFontBytes<=256*1024,`UI font subsets exceed budget: ${uiFontBytes}`);
assert.ok(generatedFonts.every((font:any)=>font.bytes<=128*1024),'A font shard exceeds 128 KiB');
assert.ok(stats.fontBytes-biroBytes<=8*1024*1024,'Complete OFL font archive exceeds 8 MiB; not a first-page download budget');
assert.equal(stats.fontBytes-biroBytes,generatedFonts.reduce((sum:number,font:any)=>sum+font.bytes,0),'Only current generated OFL fonts may be emitted');
const emittedFontHashes=new Set(await Promise.all(files.filter(f=>f.endsWith('.woff2')).map(async file=>createHash('sha256').update(await readFile(resolve(root,file))).digest('hex'))));
for(const font of generatedFonts)assert.ok(emittedFontHashes.has(font.sha256),`Missing or modified emitted font ${font.file}`);
Object.assign(stats,{uiFontBytes,fontShardBytesMax:Math.max(...generatedFonts.map((font:any)=>font.bytes))});
await mkdir('.astro/reports',{recursive:true});
await writeFile(`.astro/reports/astro-${base==='/'?'root':'base'}.json`,JSON.stringify({base,stats,errors},null,2));
if(errors.length){console.error(errors.slice(0,80).join('\n'));throw new Error(`${errors.length} static verification errors`);}
console.log(JSON.stringify({base,...stats,status:'passed'},null,2));
