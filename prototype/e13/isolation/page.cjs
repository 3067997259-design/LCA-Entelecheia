'use strict';
// Exercise the literal scripts returned by the two local copies. The minimal
// host implements only DOM controls and Blob downloads. No browser profile,
// filesystem-backed downloads, timers for automatic play or other origins.
const assert=require('node:assert/strict');
const vm=require('node:vm');
const { setImmediate:yieldIO }=require('node:timers/promises');

async function loadPage(site) {
  const html=await site.get('/');
  const ids=new Map(),urls=new Map(),downloads=[],handlers=new Map();
  class Element {
    constructor(tag) {
      this.tag=tag;
      this.dataset={};
      this.attrs={};
      this.children=[];
      this.disabled=false;
      this.hidden=false;
      this.textContent='';
    }
    set id(value) { this.elementId=value;ids.set(value,this); }
    get id() {return this.elementId;}
    append(...nodes) {this.children.push(...nodes);}
    replaceChildren(...nodes) {this.children=nodes;}
    setAttribute(k,v) {this.attrs[k]=v;}
    querySelector(tag) {return this.children.find(n=>n.tag===tag);}
    get firstElementChild() {return this.children[0];}
    scrollIntoView() {}
    click() {
      if(this.tag==='a') {
        const blob=urls.get(this.href);
        assert.equal(blob?.type,'application/json');
        downloads.push({name:this.download,blob});
        return;
      }
      assert.equal(this.disabled,false,this.id);
      assert.equal(this.hidden,false,this.id);
      assert.equal(typeof this.onclick,'function',this.id);
      return this.onclick();
    }
  }
  const get=id=>{
    assert.ok(ids.has(id),'missing control '+id);
    return ids.get(id);
  };
  for(const [tagText,tag,id] of html.matchAll(/<([a-z0-9]+)\b[^>]*\bid="([^"]+)"[^>]*>/gi)) {
    const node=new Element(tag);
    node.id=id;
    node.disabled=/\sdisabled\b/.test(tagText);
    node.hidden=/\shidden\b/.test(tagText);
    node.value=tagText.match(/\bvalue="([^"]*)"/)?.[1] || '';
    if(tag==='select') {
      const block=html.slice(html.indexOf(tagText)).split('</select>')[0];
      node.value=block.match(/<option\b[^>]*\bvalue="([^"]*)"/)?.[1];
    }
  }
  if(site.old) {
    get('peek').append(new Element('summary'));
    // An entirely blank synthetic form. Even an accidental read is a failure.
    Object.defineProperty(get('key'),'value',{
      get(){throw Error('credential field accessed');},
      set(v){assert.equal(v,'');}
    });
  }
  let serial=0;
  const context=vm.createContext({
    document:{getElementById:get,createElement:tag=>new Element(tag)},
    AbortController,performance,Blob,innerWidth:1200,
    URL:{
      createObjectURL(blob) {const url='blob:local-'+(++serial);urls.set(url,blob);return url;},
      revokeObjectURL(url) {urls.delete(url);}
    },
    addEventListener:(type,listener)=>handlers.set(type,listener),
    confirm:message=>{assert.match(message,/^清空本页/);return true;},
    fetch:(route,options)=>site.post(route,options),
    setTimeout:(fn,ms)=>{
      // Only the normal export cleanup. All choices are driven by hand.
      assert.ok([3000,5000].includes(ms));
      queueMicrotask(fn);
    }
  },{codeGeneration:{strings:false,wasm:false}});
  vm.runInContext('globalThis.window=globalThis',context);
  const scripts=[...html.matchAll(/<script defer src="([^"]+)"><\/script>/g)].map(m=>m[1]);
  assert.deepEqual(scripts,site.old?['room.js','bench.js']:['/desk.js']);
  for(const name of scripts) {
    const url=name.startsWith('/')?name:'/'+name;
    const code=await site.get(url);
    vm.runInContext(code,context,{filename:name,timeout:3000});
  }
  async function idle() {
    await site.idle();
    await yieldIO();
    await site.idle();
  }
  await idle();
  if(site.old) assert.equal(get('linkLight').textContent,'本机已就绪');
  assert.equal(get('export').disabled,true);
  const click=id=>get(id).click();
  const use=async id=>{await click(id);await idle();};
  const save=async()=>{
    assert.equal(downloads.length,0);
    click('export');
    assert.equal(downloads.length,1);
    const {blob,name}=downloads.pop();
    assert.match(name,site.old?/^E1-comparison-\d+\.json$/:/^E1\.3-desk-\d+\.json$/);
    const body=await blob.text();
    assert.equal(urls.size,0);
    assert.doesNotMatch(body,/"(?:key|endpoint|url|target|authorization|apiKey|privatePlan|secret|hidden|rawError)"\s*:|https?:\/\//i);
    return JSON.parse(body);
  };
  function select(arm) {
    const control=()=>{
      if(!site.old) return get('arm-'+arm);
      assert.ok(['A','B'].includes(arm));
      return get('arms').children[arm==='A'?0:1];
    };
    control().click();
    assert.equal(control().attrs['aria-pressed'],'true');
    if(site.old) assert.ok(get('focus').textContent.startsWith(arm));
    else assert.ok(get('c4-arm').textContent.includes(arm+' 组'));
  }
  return {get,click,use,idle,save,select,hide:()=>handlers.get('pagehide')()};
}
module.exports={loadPage};
