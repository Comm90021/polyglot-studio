// Fresh, temporary CI Windows installation only. No WebView debugging setting ships in the application.
const { chromium } = require('playwright-core');
const {setTimeout: delay} = require('node:timers/promises');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {spawn} = require('node:child_process');
const path = require('node:path');
const {once} = require('node:events');
const net = require('node:net');

async function test() {
  fs.mkdirSync('win-smoke', {recursive:true});
  const server=net.createServer();
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const port=server.address().port;
  server.close();
  const install=process.argv[2];
  const app=spawn(path.join(install,'polyglot-studio.exe'),[],{
    cwd:install, windowsHide:false,
    env:{...process.env, WEBVIEW2_USER_DATA_FOLDER:path.join(process.env.RUNNER_TEMP,'fresh-profile'),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-port='+port+' --no-first-run --disable-background-networking --disable-gpu --force-renderer-accessibility'}
  });
  let browser, page;
  const screenshot = name=>page.screenshot({path:'win-smoke/'+name+'.png', timeout:12000});
  try {
    let last;
    console.log('Testing installed app', app.pid, 'port', port);
    for(let n=0;n<90;n++) {
      if(app.exitCode!==null)throw Error('Test installation exited with code '+app.exitCode);
      if(n===12 || n===40) {
        require('node:child_process').execFileSync('powershell.exe',['-NoProfile','-Command',
          "Get-Process -Name polyglot-studio,msedgewebview2 -ErrorAction SilentlyContinue | Format-Table Id,Name,MainWindowTitle,Responding; Get-CimInstance Win32_Process -Filter \"Name='msedgewebview2.exe'\" | ForEach-Object { if ($_.CommandLine -match '--remote-debugging-port=(\\d+)'){Write-Output $Matches[0]} }; Get-ChildItem -LiteralPath $env:APPDATA\\com.comm90021.polyglotstudio -ErrorAction SilentlyContinue | Select-Object Name,Length; exit 0"
        ],{stdio:'inherit',windowsHide:true});
      }
      try{
        browser=await chromium.connectOverCDP('http://127.0.0.1:'+port,{timeout:1800});break;
      }catch(e){last=e;await delay(800)}
    }
    if(!browser)throw last;
    for(let n=0;n<40&&!page;n++){
      page=browser.contexts().flatMap(c=>c.pages()).find(p=>p.url().includes('tauri.localhost'));
      if(!page)await delay(500);
    }
    if(!page)throw Error('No desktop app WebView');
    page.setDefaultTimeout(23000);
    page.on('pageerror', e=>console.log('WebView:',e.message));
    await page.locator('.ds-step').first().waitFor();
    assert.equal(await page.locator('.ds-step').count(),4);
    assert.equal(await page.locator('[data-go=grammar]').count(),1);
    console.log('Fresh install, no study pack imported:',await page.locator('.ds-step strong').allTextContents());
    await screenshot('01-home');
    await page.locator('[data-go=grammar]').click();
    await page.locator('[data-lv=""]').click();
    assert.match(await page.locator('.gr-count').innerText(),/^842 /);
    await screenshot('02-grammar');
    console.log('Grammar: 842 cards');
    const home=async()=>{
      await page.locator('.sidebar [data-route=dashboard]').first().click();
      await page.locator('.ds-step').first().waitFor();
    };
    await home();
    await page.locator('.ds-step[data-go=read]').click();
    await page.locator('.ds-questions').waitFor();
    await screenshot('03-read');
    await home();
    await page.locator('.ds-step[data-go=listen]').click();
    await page.locator('.ds-player audio').waitFor();
    await page.waitForFunction(()=>document.querySelector('.ds-player audio')?.duration > 0);
    console.log('Local recording duration (s):',await page.locator('.ds-player audio').evaluate(el=>el.duration));
    await screenshot('04-listen');
    await home();
    await page.locator('.ds-step[data-go=talk]').click();
    await page.locator('[data-voice]').waitFor({state:'attached'});
    await screenshot('05-kaiwa');
    await home();
    await page.locator('.ds-step[data-go=words]').click();
    await page.locator('[data-show]').click();
    await page.locator('[data-backside]').waitFor();
    await screenshot('06-words');
    await home();
    await page.locator('.ds-head [data-level=N2]').click();
    await page.locator('.ds-head [data-level=N2][aria-pressed=true]').waitFor();
    await page.locator('.ds-step[data-go=read]').click();
    await page.locator('.ds-questions').waitFor();
    await screenshot('07-n2');
    console.log('Windows smoke OK: N1/N2 reading, audio loaded, Kaiwa, vocabulary and 842 grammar cards.');
  }catch(e){
    if(page){
      console.log('Last visible UI:',(await page.locator('body').innerText({timeout:3000}).catch(()=>'' )).slice(0,550));
      await screenshot('failure').catch(()=>{});
    }
    throw e;
  }finally{
    if(browser)await browser.close().catch(()=>{});
    if(app.exitCode===null)app.kill();
  }
}
test().catch(e=>{console.error(e);process.exitCode=1;});
