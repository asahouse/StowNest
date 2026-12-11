import { chromium } from '@playwright/test';
import { execSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const ADB='C:/Users/Benjamin/AppData/Local/Android/Sdk/platform-tools/adb.exe';
const OUT='C:/Users/Benjamin/orca/workspaces/StowNest/b-group-keyboard-safe-area/docs/qa/artifacts/20261211-b-group-ime-device';
const sh=(c)=>execSync(`"${ADB}" ${c}`,{encoding:'buffer',maxBuffer:64*1024*1024}).toString('utf8');
const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
function pid(){const u=sh('shell cat /proc/net/unix');const m=/webview_devtools_remote_(\d+)/.exec(u);return m?m[1]:null;}
async function attach(){for(let i=0;i<10;i++){const p=pid();if(p){try{sh('forward --remove-all');sh(`forward tcp:9222 localabstract:webview_devtools_remote_${p}`);
 const b=await chromium.connectOverCDP('http://127.0.0.1:9222',{noDefaults:true});const c=b.contexts()[0];const pg=c.pages()[0]??(await c.waitForEvent('page',{timeout:15000}));await pg.waitForTimeout(700);return{browser:b,page:pg};}catch(e){console.log('[attach]',String(e).split('\n')[0]);}}await sleep(2500);}throw new Error('attach failed');}
async function desc(){try{const r=await fetch('http://127.0.0.1:9222/json/list');const l=await r.json();return JSON.parse(l[0].description??'{}');}catch{return{};}}
const shot=(n)=>{const b=execSync(`"${ADB}" exec-out screencap -p`,{maxBuffer:64*1024*1024});writeFileSync(`${OUT}/screens/${n}.png`,b);return n;};
const M=`(()=>{const q=(s)=>document.querySelector(s);
 const R=(s)=>{const e=q(s);if(!e)return null;const b=e.getBoundingClientRect();return{x:+b.x.toFixed(1),y:+b.y.toFixed(1),w:+b.width.toFixed(1),h:+b.height.toFixed(1),bottom:+b.bottom.toFixed(1)};};
 const root=document.documentElement;const kbH=Number.parseFloat(getComputedStyle(root).getPropertyValue('--kb-h').trim())||0;
 const sc=(()=>{const s=q('[data-kb-scroll]');if(!s)return null;const pad=Number.parseFloat(getComputedStyle(s).paddingBottom)||0;return{contentH:s.scrollHeight-pad,clientH:s.clientHeight,scrollTop:s.scrollTop};})();
 return {w:window.innerWidth,h:window.innerHeight,dpr:window.devicePixelRatio,fsScaleAttr:root.dataset.fsScale,
  textBodyFont:q('.text-body')?getComputedStyle(q('.text-body')).fontSize:null,bodyFont:getComputedStyle(document.body).fontSize,
  dataKb:root.getAttribute('data-kb'),kbH,kbTop:+(window.innerHeight-kbH).toFixed(1),tabBarCount:document.querySelectorAll('[data-testid="tab-bar"]').length,
  bar:R('[data-kb-bar]'),barVsKbTop:(()=>{const b=q('[data-kb-bar]');return b?+(b.getBoundingClientRect().bottom-(window.innerHeight-kbH)).toFixed(2):null;})(),
  input:R('[data-testid="item-edit-name"]'),inputAboveKb:(()=>{const b=q('[data-testid="item-edit-name"]');return b?+((window.innerHeight-kbH)-b.getBoundingClientRect().bottom).toFixed(2):null;})(),
  cancelRect:R('[data-kb-cancel]'),saveRect:R('[data-kb-save]'),
  gridCols:(()=>{const e=q('[data-testid="item-edit-quantity"]');const g=e?.parentElement?.parentElement;return g?getComputedStyle(g).gridTemplateColumns:null;})(),
  hasIconField:!!q('[data-testid="item-edit-icon"]'),hasMoreFields:!!q('[data-testid="item-edit-more-fields"]'),hasMoveSubmit:!!q('[data-testid="item-move-submit"]'),
  hasDeleteBtn:!!q('[data-testid="item-delete-btn"]'),hasInCardSave:!!q('[data-testid="item-edit-save"]'),
  sheetOpen:!!q('[data-testid="item-lifecycle-sheet"]'),unsavedConfirm:!!q('[data-unsaved-confirm]'),scroller:sc};})()`;
const r={};
sh('shell settings put system font_scale 1.3'); sh('shell wm size 360x688'); sh('shell wm density 160');
sh('shell am force-stop com.stownest.app'); sh('shell am start -n com.stownest.app/.MainActivity');
await sleep(6500);
let {browser,page}=await attach();
r.viewport=await page.evaluate(M); r.devDesc=await desc();
await page.getByTestId('tab-inventory').click(); await sleep(1200);
await page.locator('[data-testid^="item-edit-btn-"]').first().click(); await sleep(1200);
r.sheet=await page.evaluate(M);
const box=await page.locator('[data-testid="item-edit-name"]').boundingBox();
const d=await desc(); const off=Number(d.screenY??0); const dpr=await page.evaluate(()=>window.devicePixelRatio);
const tapX=Math.round((box.x+box.width/2)*dpr), tapY=Math.round((box.y+box.height*0.25)*dpr)+off;
sh(`shell input tap ${tapX} ${tapY}`);
r.tap={tapX,tapY,off,dpr,box};
await sleep(1800);
r.imeUp=await page.evaluate(M);
if (r.imeUp.kbH === 0) { // 兜底：用 label 中心再点一次
  const lb=await page.locator('[data-testid="item-edit-name"]').evaluateHandle((el)=>el.closest('label'));
  const lbBox=await lb.asElement().boundingBox();
  const ty=Math.round((lbBox.y+lbBox.height/2)*dpr)+off;
  sh(`shell input tap ${Math.round((lbBox.x+lbBox.width/2)*dpr)} ${ty}`);
  r.tap2={ty}; await sleep(1800); r.imeUp=await page.evaluate(M);
}
r.shotKeyboard=shot('12b-compact-130-640css-keyboard');
r.logcat=sh('logcat -d -v time');
await browser.close();
sh('shell settings put system font_scale 1.0'); sh('shell wm size reset'); sh('shell wm density reset');
sh('shell am force-stop com.stownest.app'); sh('shell am start -n com.stownest.app/.MainActivity');
await sleep(6000);
({browser,page}=await attach());
r.restored={state:await page.evaluate(M),wmSize:sh('shell wm size').trim(),wmDensity:sh('shell wm density').trim(),fontScale:sh('shell settings get system font_scale').trim()};
r.restored.shot=shot('14b-restored-fs100-default');
await browser.close();
writeFileSync(`${OUT}/logs/phase-compact-640css.json`,JSON.stringify(r,null,2));
console.log(JSON.stringify({viewport:{w:r.viewport.w,h:r.viewport.h,fs:r.viewport.fsScaleAttr,textBody:r.viewport.textBodyFont},devDesc:r.devDesc,tap:r.tap,imeUp:{kbH:r.imeUp.kbH,kbTop:r.imeUp.kbTop,bar:r.imeUp.bar,barVsKb:r.imeUp.barVsKbTop,input:r.imeUp.input,inputAboveKb:r.imeUp.inputAboveKb,cancel:r.imeUp.cancelRect,save:r.imeUp.saveRect,gridCols:r.imeUp.gridCols,hasIcon:r.imeUp.hasIconField,hasMore:r.imeUp.hasMoreFields,hasMove:r.imeUp.hasMoveSubmit,hasDelete:r.imeUp.hasDeleteBtn,hasInCardSave:r.imeUp.hasInCardSave,tabBar:r.imeUp.tabBarCount,scroller:r.imeUp.scroller},restored:{wmSize:r.restored.wmSize,wmDensity:r.restored.wmDensity,fontScale:r.restored.fontScale,w:r.restored.state.w,h:r.restored.state.h,fs:r.restored.state.fsScaleAttr}},null,2));
