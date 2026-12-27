// Home screenshots at phone and desktop widths, for visual comparison.
//   PLAYWRIGHT_MODULE=<dir> node tests/shots.mjs before|after
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {mkdirSync} from 'node:fs';
import {start} from '../server.mjs';
const mod=process.env.PLAYWRIGHT_MODULE;
const {chromium}=await import(mod?pathToFileURL(join(mod,'index.mjs')).href:'playwright');
const shots=join(import.meta.dirname,'../evidence');mkdirSync(shots,{recursive:true});
const app=await start({port:0,memory:true,delay:0});
const browser=await chromium.launch({channel:process.env.FUBOL_BROWSER||'chrome'});
for(const [width,height] of [[1440,900],[390,844]]){
  const page=await browser.newPage({viewport:{width,height}});
  await page.goto(app.origin+'/');await page.waitForSelector('main');await page.waitForLoadState('networkidle');
  const size=await page.evaluate(()=>({overflow:document.documentElement.scrollWidth-innerWidth,bytes:performance.getEntriesByType('resource').reduce((n,r)=>n+r.encodedBodySize,0),requests:performance.getEntriesByType('resource').length}));
  console.log(width,size);
  await page.screenshot({path:join(shots,`home-${process.argv[2]}-${width}.png`)});
  await page.close();
}
await browser.close();app.server.close();app.server.closeAllConnections();
