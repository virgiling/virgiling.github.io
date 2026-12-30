import assert from 'node:assert/strict';
import postcss,{type AnyNode} from 'postcss';

// Reference palette: independent opaque surfaces, not near-identical paper tints.
export const expectedCalloutBackgrounds: Record<string,string> = {
  note:'#edf2f8', aigc:'#f9edf2', abstract:'#eaf3f2', info:'#eaf3f7', todo:'#eff1f8',
  tip:'#edf4e9', success:'#e9f4ed', question:'#f8f3e4', warning:'#fbf0de',
  failure:'#f8eeee', danger:'#f9e9e7', bug:'#faede5', example:'#f1edf7',
  quote:'#f0f1ed', important:'#f4edf7',
};

/** Inspect actual Vite/Tailwind output, not a mock of the source stylesheet. */
export function verifyStyles(css:string){
  const root=postcss.parse(css);
  root.walkAtRules(rule=>assert.ok(!['apply','theme','source'].includes(rule.name),`Uncompiled Tailwind directive: ${rule.name}`));
  root.walkAtRules(rule=>assert.ok(!/keyframes$/i.test(rule.name),'UI keyframes must not bypass Motion'));
  root.walkDecls(d=>{
    if(/^(animation|transition)(-|$)/.test(d.prop))assert.ok(['none','0s','0ms'].includes(d.value),'Timed CSS must not bypass Motion');
    if(d.prop==='scroll-behavior')assert.notEqual(d.value,'smooth','Native smooth scrolling must not bypass Motion');
  });
  const entries:{selector:string;media:string;declarations:Record<string,string>}[]=[];
  root.walkRules(rule=>{
    let media='';for(let p:AnyNode|undefined=rule.parent;p;p=p.parent)if(p.type==='atrule'&&p.name==='media')media+=p.params;
    const declarations:Record<string,string>={};rule.walkDecls(d=>{declarations[d.prop]=d.value+(d.important?'!important':'');});
    for(const selector of rule.selectors)entries.push({selector,media,declarations});
  });
  function has(selector:string,expected:Record<string,string>,media=''){
    const found=entries.some(e=>e.selector===selector&&(media?e.media.includes(media):!e.media)&&Object.entries(expected).every(([k,v])=>e.declarations[k]===v));
    assert.ok(found,`Compiled CSS contract missing: ${selector} ${media} ${JSON.stringify(expected)}`);
  }
  has(':root',{'--paper':'#faf9f6','--surface':'#fffefb','--ink':'#353a35','--muted':'#687068','--accent':'#486447','--metadata':'#6d756a'});
  has('body',{background:'var(--paper)'});
  has('.internal-link',{background:'var(--soft)','border-radius':'4px',padding:'0 2px','box-decoration-break':'clone'});
  assert.ok(entries.some(e=>/^\.external-link-mark:{1,2}after$/.test(e.selector)&&e.declarations.content==='"↗"'),'External text links need their quiet arrow marker');
  has('a.is-link-underlined',{'text-decoration-color':'#0000','background-size':'100% 2px','box-decoration-break':'clone'});
  assert.ok(!entries.some(e=>e.selector.includes('preview-button')),'Removed inline pin styles returned');
  has('[hidden]',{display:'none!important'});
  has('.sr-only',{position:'absolute',width:'1px',height:'1px',overflow:'hidden','clip-path':'inset(50%)'});
  has('.header-inner',{display:'flex','min-height':'92px'});
  has('.page-intro h1',{'font-size':'42px'});
  has('.article-header>h1',{'font-size':'32px'});
  has('.article-header>h1',{'font-size':'28px'},'560');
  has('.prose h1',{'font-size':'30px'});
  has('.prose h1',{'font-size':'26px'},'560');
  for(const selector of ['.prose h2','.prose h3'])has(selector,{display:'block'},'960');
  has('.prose .heading-anchor',{display:'none'},'960');
  assert.ok(!entries.some(e=>/^\.article h1(?::|$)/.test(e.selector)),'Page-title styles must not match every prose h1');
  has('.friends-section h1',{'font-size':'24px'});
  has('.friend-posts li',{display:'grid','grid-template-columns':'minmax(0,1fr) auto','padding-block':'8px'});
  has('.friend-post-summary',{display:'flex','min-width':'0'});
  has('.friend-post-author',{'max-width':'28%','text-overflow':'ellipsis','white-space':'nowrap'});
  has('.friend-post-title',{'font-size':'15px','text-overflow':'ellipsis','white-space':'nowrap'});
  has('.friend-post-date',{'white-space':'nowrap'});
  has('.article-layout',{display:'grid'});
  has('.article-layout',{display:'block'},'960');
  has('.reading-meta',{'font-family':'var(--hand)','font-size':'18px'});
  has('.reading-meta',{'font-size':'17px'},'560');
  has('.prose',{'font-size':'var(--reading-font-size)','line-height':'1.95'});
  has('.callout',{background:'var(--callout-bg)','--callout-border':'#bbcbdc'});
  has('.callout-title',{color:'var(--callout-color)'});
  for(const [kind,background] of Object.entries(expectedCalloutBackgrounds)){
    const selector=kind==='note'?'.callout':`.callout[data-callout${kind==='important'?'':'-kind'}=${kind}]`;
    has(selector,{'--callout-bg':background});
  }
  has('.prose pre',{'font-size':'14px','line-height':'1.95','border-radius':'9px',background:'#f1f2ec',border:'1px solid #e4e7db'});
  has('.copy-code',{position:'absolute',top:'8px',right:'8px',width:'32px',height:'32px',opacity:'0','pointer-events':'none'});
  for(const selector of ['.code-block:hover .copy-code','.code-block:focus-within .copy-code'])has(selector,{opacity:'1','pointer-events':'auto'});
  assert.ok(!entries.some(e=>/code-toolbar|code-language/.test(e.selector)),'Removed code toolbar styles returned');
  for(const selector of ['.prose del','.prose s'])has(selector,{'text-decoration-line':'line-through','text-decoration-style':'double'});
  has('.prose .csl-entry',{display:'grid','grid-template-columns':'minmax(4em,max-content) minmax(0,1fr)'});
  has('.prose .reference-venue',{color:'var(--muted)'});
  has('.prose img',{'max-width':'100%','height':'auto','object-fit':'contain'});
  has('.prose img[data-image-sized]',{'width':'auto','max-width':'min(100%, var(--image-width,100%))','max-height':'var(--image-height,none)'});
  assert.ok(entries.some(e=>e.selector==='.image-zoom-link.is-image-emphasized'&&e.declarations.transform==='scale(1.02)'),'Image hover zoom must retain its Motion scale target');
  has('.medium-zoom-image--hidden',{'visibility':'hidden'});
  has('.medium-zoom-image--opened',{'z-index':'61'});
  has('.image-zoom-close',{'width':'44px','height':'44px'});
  has('.comments-entry',{display:'flex','flex-direction':'column','align-items':'stretch'});
  has('.giscus-host',{width:'100%'});
  has('.popover',{width:'600px',position:'fixed',display:'flex','flex-direction':'column','max-height':'calc(100dvh - 28px)'});
  has('.popover-top',{'flex-shrink':'0'});
  has('.popover-body',{'overflow':'auto','overscroll-behavior':'contain','min-height':'0','max-height':'65dvh'});
  assert.ok(entries.some(e=>e.selector==='.popover-body'&&e.declarations['max-height']?.includes('dvh')),'Full previews need a viewport-bounded scroll area');
  has('.folder-heading-link',{display:'inline-flex',color:'var(--accent)'});
  has('.folder-heading-name a',{'text-decoration':'none'});
  has('.archive-control',{'min-height':'38px','border-radius':'999px','text-decoration':'none'});
  has('.archive-pagination',{'justify-content':'center','flex-wrap':'nowrap'});
  assert.ok(entries.some(e=>e.selector==='.archive-control.is-card-emphasized'&&e.declarations.transform==='translateY(-2px)'),'Archive controls must retain their Motion lift target');
  has('.folder-link-hint',{display:'inline-flex','font-size':'13px'});
  assert.ok(entries.some(e=>e.selector==='.folder-heading-link.is-emphasized .folder-link-arrow'&&['translateX(3px)','translate(3px)'].includes(e.declarations.transform)),'MoC arrow state must remain after CSS minification');
  for(const selector of ['.tag','.inline-tag']){
    has(selector,{display:'inline-block','border-radius':'9px',background:'#e7eddf',border:'1px solid #cbd8c2','text-decoration':'none','line-height':'1.5'});
    has(selector+':hover',{background:'#d8e4cd','border-color':'#9db28d','text-decoration':'none'});
    has(selector,{'font-size':'15px','padding-block':'4px','padding-inline':'9px'},'560');
  }
  assert.ok(!entries.some(e=>e.selector==='.inline-tag'&&e.declarations['text-decoration-line']==='underline'),'Inline tags must look like badges, not ordinary underlined links');
  assert.ok(!entries.some(e=>e.selector.includes('.inline-tag')&&/:{1,2}before$/.test(e.selector)&&e.declarations.content&&!['none','""',"''"].includes(e.declarations.content)),'Inline tag text already contains its # prefix');
  has('.toc-scroll',{'overscroll-behavior':'contain'});
  has('.toc-entry',{'margin-left':'var(--toc-indent)'});
  has('.toc-child .toc-entry',{'font-size':'12px'});
  has('.toc-child .toc-entry:after',{left:'-6px'});
  has('.outline-dialog .toc-child .toc-entry',{'font-size':'15px'});
  has('.graph',{'max-width':'280px'},'960');
  has('.update-heatmap svg',{'max-width':'280px'});
  has('.graph svg[data-local-graph]',{'touch-action':'none',cursor:'default'});
  has('.graph-local a[data-node-id]',{cursor:'grab'});
  has('.graph-local a.is-dragging',{cursor:'grabbing'});
  has('.graph-local .graph-node-label',{opacity:'var(--graph-label-opacity,0)','pointer-events':'none'});
  has('.graph-local a[aria-current] .graph-node-label',{opacity:'1'});
  assert.ok(!entries.some(e=>e.selector.includes('comments-link')),'Removed comments link styles returned');
  assert.ok(entries.some(e=>e.selector.includes(':focus-visible')&&e.declarations.outline==='2px solid var(--accent)'),'Visible keyboard focus must remain');
  has('.archive-legacy-links a:focus',{'clip-path':'none!important'});
  has('.card-stack',{isolation:'isolate'});
  has('.catalog-item',{display:'grid','grid-template-columns':'minmax(0,1fr) auto'});
  has('.catalog-group-summary',{display:'flex','align-items':'center'});
  has('.catalog-itinerary-stops',{'border-left':'2px solid #cbd8c2'});
}
