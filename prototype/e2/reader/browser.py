"""Optional offline smoke + exhaustive display checks. Opens a fresh temporary profile."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
from playwright.sync_api import sync_playwright

base=Path(__file__).resolve().parent
dest=base.parents[2]/'runs'/'e22-reader'
dest.mkdir(parents=True,exist_ok=True)
source=base/'index.html'
url=source.as_uri()
edition=json.loads((base/'edition.json').read_text(encoding='utf-8'))
parser=argparse.ArgumentParser()
parser.add_argument('--browser',required=True,type=Path)
args=parser.parse_args()
if not __debug__:
    raise RuntimeError('Do not disable checks.')
if not args.browser.is_file():
    raise ValueError('Specify a local Chromium executable.')

# Exercise public controls through the rendered DOM. No server, devtools port or user profile.
def main():
    errors=[]
    blocked=[]
    def guard(route):
        if route.request.url==url:
            return route.continue_()
        blocked.append(route.request.resource_type)
        route.abort()
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=str(args.browser),headless=True,timeout=15000,
            args=['--disable-background-networking','--disable-component-update','--disable-default-apps',
                  '--no-first-run','--disable-sync','--host-resolver-rules=MAP * ~NOTFOUND'])
        try:
            context=browser.new_context(service_workers='block',offline=True,locale='zh-CN')
            context.route('**/*',guard)
            page=context.new_page()
            page.set_default_timeout(5000)
            page.on('pageerror',lambda error:errors.append(str(error)))
            page.on('console',lambda msg:errors.append(msg.text) if msg.type=='error' else None)
            page.goto(url)
            assert not errors,errors
            assert page.locator('#cases option').count()==252
            sizes=[]
            for width in edition['widths']:
                page.set_viewport_size({'width':width,'height':870 if width<500 else 960})
                page.evaluate('scrollTo(0,0)')
                page.evaluate("() => new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))")
                page.screenshot(path=dest/f'cover-{width}.png')
                page.locator('#timeline').scroll_into_view_if_needed()
                page.evaluate("document.querySelector('#timeline').scrollIntoView()")
                page.evaluate("() => new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))")
                page.screenshot(path=dest/f'event-{width}.png')
                page.locator('#filter').click()
                page.locator('#show-same').check()
                for key in ['hydrology-17-none-ordinary','trading-43-all-restore','scarcity-107-visitor-ordinary','scarcity-17-presentation-quiet']:
                    page.locator('#cases').select_option(value=key)
                    clipped=page.evaluate("""() => {
                      for(const d of document.querySelectorAll('details'))d.open=true
                      return [...document.querySelectorAll('body,main,.panel,.chooser,button,.line,.track,.title,.scope,.decision,.edge,#current,#filters,#sites,#facets')].filter(
                        x=>x.clientWidth>0&&x.scrollWidth>x.clientWidth+1
                      ).map(el=>[el.tagName,el.className,el.scrollWidth,el.clientWidth])
                    }""")
                    assert not clipped,(key,width,clipped[:5])
                    page.evaluate("for(const d of document.querySelectorAll('details'))d.open=false")
                page.locator('#cases').select_option(index=0)
                page.locator('#show-same').uncheck()
                page.locator('#filter').click()
                page.locator('#variants button').nth(1).click()
                assert '删因自由' in page.locator('#variants [aria-pressed=true]').inner_text()
                page.locator('.tick').nth(5).click()
                page.locator('#forward').click()
                assert page.locator('#moment').inner_text()=='第 6 段'
                page.locator('#back').click()
                assert page.locator('#moment').inner_text()=='第 5 段'
                page.locator('.band').first.click()
                page.locator('.step').first.click()
                assert page.locator('#moment').inner_text()=='第 1 段'
                page.locator('.point').nth(2).click()
                assert '删因固定' in page.locator('#variants [aria-pressed=true]').inner_text()
                page.locator('#next').click()
                assert page.locator('#comparison').is_hidden()
                page.locator('#prev').click()
                assert page.locator('#comparison').is_visible()
                sizes.append(width)
            assert '选项变化' in page.locator('#matrix').inner_text()
            page.locator('#inspect').click()
            assert page.locator('#cases').input_value()=='scarcity-107-none-ordinary'
            assert page.locator('#remove').input_value()=='r1'
            page.locator('#filter').click()
            page.locator('[name=domain]').select_option('scarcity')
            page.locator('[name=outcome]').select_option('effect')
            assert page.locator('#nothing').is_visible()
            page.locator('#show-all').click()
            assert page.locator('#cases option').count()==252
            for name,value in [('domain','scarcity'),('kind','ordinary'),('seed','107'),('change','none'),('outcome','extra')]:
                page.locator('[name='+name+']').select_option(value)
            assert page.locator('#cases option').count()==1
            assert page.locator('#remove').input_value()=='r1'
            assert '未找到' in page.locator('#causes').inner_text()
            page.locator('#remove').select_option(value='r2')
            assert '属于补充' in page.locator('#causes').inner_text()
            assert '条件不符' in page.locator('#matrix').inner_text()
            page.locator('#reset').click()
            page.locator('#filter').click()
            page.locator('#show-same').check()
            summary=page.evaluate((base/'exercise.js').read_text(encoding='utf-8'))
            assert not errors,errors[:5]
            assert not blocked,blocked
            assert page.url==url
            receipt=dict(browser=browser.version,offline=True,sha256=sha256(source.read_bytes()).hexdigest(),
                widths=sizes,pageErrors=len(errors),externalRequests=len(blocked),**summary)
            (dest/'browser.json').write_text(json.dumps(receipt,indent=2)+'\n',encoding='utf-8')
            print(json.dumps(receipt))
        finally:
            browser.close()

if __name__=='__main__':
    main()
