import {dev} from 'astro';
import {createConnection} from 'node:net';
import {resolve} from 'node:path';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';
import {siteConfig} from '../src/site.config';
import {validateGraph} from '../src/runtime/graph-view';
import {hasBiro,biroPath,biroURL,biroStyles} from '../src/fonts';
import {verifyDevGraph} from './dev-graph-contract';
import {DOMParser} from 'linkedom';
import {extractPreviewContent} from '../src/runtime/preview-content';
import {verifyDevMap} from './map-contract';
import {verifyDevExcalidraw} from './excalidraw-contract';

// Programmatic server on a separate port: no browser, no lock-file replacement,
// no content edits. Watch events below are synthetic; the submodule stays clean.
process.env.ASTRO_TELEMETRY_DISABLED='1';
const port=14323,base=siteConfig.base,origin=`http://127.0.0.1:${port}`;
const busy=await new Promise<boolean>(resolve=>{const socket=createConnection({host:'127.0.0.1',port});socket.once('connect',()=>{socket.destroy();resolve(true);});socket.once('error',()=>resolve(false));});
assert.ok(!busy,'Dev verification port is occupied; no existing server will be stopped.');
let vite:any,compilations=0;
const log=console.log;console.log=(...args:unknown[])=>{if(String(args[0]).startsWith('[content]'))compilations++;log(...args);};
const server=await dev({server:{host:'127.0.0.1',port,open:false},integrations:[{name:'notes-test-capture',hooks:{'astro:server:setup':({server})=>{vite=server;}}}]});
async function page(path=base){const response=await fetch(origin+path);assert.equal(response.status,200,path);return response.text();}
try{
  const home=await page();const first=compilations;assert.equal(first,1);
  assert.ok(home.includes(`href="${base}tags/434346"`),'Homepage #CCF must honor the current base');
  await page(base+'tags/434346');
  const parser=new DOMParser() as unknown as globalThis.DOMParser;
  const preview=extractPreviewContent(home,'index.md',new URL(origin+base),'dev-popout',parser);
  assert.equal(preview.container.querySelector('.prose')!.textContent,parser.parseFromString(home,'text/html').querySelector('.prose')!.textContent);
  assert.equal(parser.parseFromString(home,'text/html').querySelector('.preview-button,[data-open-preview]'),null,'Dev HTML must omit inline preview icons');
  const underlineModule=await page(base+'src/runtime/link-underline.ts');assert.ok(underlineModule.includes('backgroundSize')&&underlineModule.includes('external-link-mark'),'Vite must compile the external-only underline controller');
  const previewModule=await page(base+'src/runtime/preview.ts');assert.ok(previewModule.includes('extractPreviewContent'),'Vite must serve the full-preview controller');
  const positionModule=await page(base+'src/runtime/preview-position.ts');assert.ok(positionModule.includes('availableHeight')&&positionModule.includes('crossAxis'),'Vite must compile adaptive preview positioning');
  await page(base+'src/runtime/preview-content.ts');
  const cardMotionModule=await page(base+'src/runtime/card-motion.ts');assert.ok(cardMotionModule.includes('[data-card-motion]:not(.stack-card)'),'Vite must compile the scoped card Motion controller');
  const imageMotionModule=await page(base+'src/runtime/image-motion.ts');assert.ok(imageMotionModule.includes('is-image-emphasized'),'Vite must compile the image hover Motion controller');
  const siteModule=await page(base+'src/runtime/site.ts');assert.ok(siteModule.includes('initCardMotion'),'The real site entry must initialize card motion');
  for(const name of ['initImageMotion','initCodeCopy','initScrollHeader','initLinkUnderline'])assert.ok(siteModule.includes(name),`Site entry must initialize ${name}`);
  await page(base+'src/runtime/code-copy.ts');await page(base+'src/runtime/scroll-header.ts');
  const archiveContinuation=await page(base+'articles/2');
  assert.equal(parser.parseFromString(archiveContinuation,'text/html').querySelectorAll('.folder-frame').length,1,'Dev routing must serve directory continuation pages');
  await Promise.all([page(),page(base+'about'),page(base+'articles')]);assert.equal(compilations,first,'warm/concurrent page requests must reuse content');
  const graph=/data-graph-index="([^"]+)"/.exec(home)![1];
  const graphResponse=await fetch(origin+graph);assert.equal(graphResponse.status,200);validateGraph(await graphResponse.json());assert.equal(compilations,first,'graph fetch must not recompile content');
  console.log(await verifyDevGraph(origin,base));
  console.log(await verifyDevMap(origin,base));
  assert.equal(compilations,first,'Journey and map module requests must reuse the public snapshot');
  const fontCSS=await page(base+'src/styles/site.css?direct'),uiFonts=new Set<string>();
  for(const [,value] of fontCSS.matchAll(/url\(["']?([^\s)"']+-ui[^\s)"']*\.woff2)/g))uiFonts.add(value);
  assert.equal(uiFonts.size,3,'Dev CSS must reference all generated UI subsets');
  const fontResponses:{path:string;status:number;type:string|null;bytes:number}[]=[];
  for(const path of uiFonts){
    // Vite can serve its /src asset URLs at the origin root even with a base.
    // Follow the real CSS, not a guessed prefix; production paths remain strict.
    const address=new URL(path,origin+base+'src/styles/site.css');assert.equal(address.origin,origin);
    const response=await fetch(address),bytes=Buffer.from(await response.arrayBuffer());
    assert.equal(response.status,200);assert.match(response.headers.get('content-type')||'',/font\/woff2/);assert.equal(bytes.subarray(0,4).toString(),'wOF2');
    fontResponses.push({path,status:response.status,type:response.headers.get('content-type'),bytes:bytes.length});
  }
  await mkdir('.astro/reports',{recursive:true});
  await writeFile(`.astro/reports/dev-fonts-${base==='/'?'root':'base'}.json`,JSON.stringify({base,responses:fontResponses},null,2));
  if(hasBiro()){
    assert.ok(home.includes(biroStyles(base)));assert.ok(home.includes('data-biro'));
    const response=await fetch(origin+biroURL(base));assert.equal(response.status,200);assert.equal(response.headers.get('content-type'),'font/woff2');
    assert.deepEqual(Buffer.from(await response.arrayBuffer()),await readFile(biroPath()));
  }
  const environment=vite.environments.prerender||vite.environments.ssr;
  assert.ok(environment?.runner,'Astro rendering environment must be available');
  const module=await environment.runner.import(resolve('src/content/snapshot.ts'));
  const snapshot=await module.getSnapshot();assert.equal(compilations,first,'test must use the same snapshot as HTTP rendering');
  await verifyDevExcalidraw(origin,base,snapshot);
  const note=snapshot.notes.find((n:{source:string;title:string})=>n.source==='index.md'),canary='DEV_ROUTE_CACHE_CANARY';note.title=canary;
  assert.ok((await page()).includes(canary),'seed the cached route props in memory, without editing source files');
  server.watcher.emit('all','change',resolve('content/private/ignored.md'));await delay(150);
  assert.ok((await page()).includes(canary));assert.equal(compilations,first,'ignored paths must not invalidate caches');
  server.watcher.emit('all','change',resolve('content/index.md'));await delay(150);
  const refreshed=await page();assert.ok(!refreshed.includes(canary),'Astro route props must also be invalidated');assert.equal(compilations,first+1);
  await page();assert.equal(compilations,first+1,'new revision should compile only once');
  server.watcher.emit('all','change',resolve('content/Excalidraw/drawing/fixture.excalidraw.md'));await delay(150);
  await page();assert.equal(compilations,first+2,'drawing changes must invalidate content and route caches');
  console.log(JSON.stringify({base,status:'passed',checks:['inline #CCF link and tag route','full article extraction and Vite adaptive preview-position modules','Vite opt-in card Motion module and actual site entry','Vite code-copy, scroll-header and link-underline modules + archive continuation route','no inline preview icons in dev HTML','warm/concurrent cache reuse','actual graph validation','HTTP-served graph dependency import/mount/draw/reset/cleanup','Journey projection + actual Vite map/Motion/Leaflet/CSS dependency compilation','generated UI font CSS/URLs/WOFF2 responses','Biro declaration/binary','ignored-path no-op','content + Astro route cache invalidation','Excalidraw fixture JSON/HTML, lazy modules and drawing watcher'],contentCompilations:compilations}));
}finally{console.log=log;await server.stop();}
