/* Purely illustrative view of aggregate stock. Decorative marks are not facts. */
(function(root){
'use strict';
root.riverScene=function(season,n,step,weather) {
  const winter=season==='winter', cold=winter&&weather==='frost';
  const dusk=step==='night', late=step==='archive';
  const tone=winter?['#ecf1f2','#f8e8dc','#b1c8ce','#829da7','#edf3f1','#688b98']:
                     ['#f5eee3','#fae1cc','#bccdbf','#7ea5a2','#dae2c7','#658c8a'];
  let seed=123;
  function rnd(){seed=seed*16807%2147483647;return seed/2147483647;}
  const draw=[];
  const path=(d,fill,stroke='none',w=1,attr='')=>draw.push(`<path d="${d}" fill="${fill}" stroke="${stroke}" stroke-width="${w}" ${attr}/>`);
  const dot=(x,y,r,fill,opacity=1)=>draw.push(`<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" opacity="${opacity}"/>`);
  draw.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 330" aria-hidden="true">
  <defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="${tone[0]}"/><stop offset="1" stop-color="${tone[1]}"/></linearGradient>
  <linearGradient id="water" x2="0.22" y2="1"><stop stop-color="${tone[2]}"/><stop offset="1" stop-color="${tone[5]}"/></linearGradient>
  <linearGradient id="shade"><stop stop-color="${tone[0]}" stop-opacity=".86"/><stop offset="1" stop-color="${tone[0]}" stop-opacity="0"/></linearGradient>
  </defs><rect width="800" height="330" fill="url(#sky)"/>`);
  dot(453,104,32,dusk?'#f7faf6':'#fffbed',.95);
  path('M0 136Q112 83 207 126T377 117Q470 56 554 125T800 108V216H0Z',tone[2],'none',1,'opacity=".45"');
  path('M0 113Q123 89 252 158Q318 179 445 132T631 115T800 113V227H0Z',tone[3],'none',1,'opacity=".52"');
  for(let i=0;i<150;i++){
    const x=rnd()*800,y=184-Math.cos(x*.02)*6,h=7+rnd()*29;
    path(`M${x-7} ${y}l7 -${h}l7 ${h}Z`,tone[5],'none',1,'opacity=".4"');
  }
  path('M0 173Q162 176 314 186T800 178V330H0Z','url(#water)');
  for(let i=0;i<126;i++){
    const y=188+rnd()*143,x=rnd()*795;
    path(`M${x} ${y}q12 -2 ${5+rnd()*49} 0`,'none',i%4?'#f5f3e7':tone[5],.5+rnd(),'opacity=".45"');
  }
  // Repeating arches, posts and rail of the downstream bridge.
  path('M-10 179Q144 146 338 184L338 193Q144 157 -10 188Z','#786d60');
  path('M-10 167Q144 134 338 172','none','#766655',2);
  for(let k=0;k<13;k++){
    const x=4+27*k,y=164+.00059*(x-153)*(x-153);
    path(`M${x} ${y+4}v-19`,'none','#78675c',2.4);
    if(k%3===1) path(`M${x-2} ${y+5}v26m5 -26v26`,'none','#76665b',3);
  }
  path('M800 172C691 174 590 168 544 189C490 210 435 211 419 233C409 252 533 264 636 254Q711 245 800 276Z',winter?'#95a9ab':'#8b9981');
  path('M800 161C702 166 578 165 528 190C485 210 444 207 420 232C483 246 543 249 621 243Q710 232 800 265Z',tone[4]);
  path('M0 273Q52 274 143 308L226 330H0Z',tone[4]);
  for(let k=0;k<74;k++){
    const x=496+rnd()*309, y=207+rnd()*26;
    path(`M${x} ${y}l${rnd()*12-6} -${2+rnd()*9}`,'none','#8b907b',1,'opacity=".58"');
  }
  if(n.tree){
    draw.push('<g transform="translate(48 24) scale(.92 .89)">');
    path('M562 224Q599 217 608 192L603 131L621 134Q614 187 636 203L672 218L619 215L588 226Z','#5c514d');
    const tips=[];
    function branch(x,y,angle,length,width,level){
      const dx=Math.cos(angle)*length,dy=Math.sin(angle)*length;
      const cx=x+dx*.52+(rnd()-.5)*12,cy=y+dy*.47+(rnd()-.5)*9;
      path(`M${x} ${y}Q${cx} ${cy} ${x+dx} ${y+dy}`,'none',level>2?'#594e4c':'#74605a',width,'stroke-linecap="round"');
      if(level===0){tips.push([x+dx,y+dy]);return;}
      const sign=angle<-Math.PI/2?-1:1;
      branch(x+dx,y+dy,angle+sign*(.15+rnd()*.42),length*.72,width*.67,level-1);
      branch(x+dx,y+dy,angle-sign*(.3+rnd()*.43),length*.69,width*.56,level-1);
    }
    for(const [a,l] of [[-2.88,53],[-2.37,63],[-1.78,57],[-1.22,59],[-.72,68],[-.25,54]])
      branch(611,161,a,l,10,4);
    const fraction=n.canopy/(winter?6:4);
    for(const [x,y] of tips){
      const show=rnd()<fraction;
      if(!show)continue;
      dot(x,y,10+rnd()*11,'#eab1af',.52);
      for(let j=0;j<18;j++)dot(x+rnd()*37-18,y+rnd()*26-13,1.8+rnd()*4.2,
        ['#f7c6c5','#ffe8e0','#fff3e7','#e29798'][Math.floor(rnd()*4)],.91);
    }
    draw.push('</g>');
  }
  for(let j=0;j<(late?0:n.bank)*12;j++)dot(497+rnd()*238,205+rnd()*34,1+rnd()*1.9,'#d59091',.78);
  if(n.bend){
    for(let j=0;j<n.bend*81;j++){
      const x=132+rnd()*413;
      dot(x,265+Math.sin(x/82)*20+(rnd()-.5)*(8+21*Math.sin((x-132)/413*Math.PI)),1.2+rnd()*2.8,
          j%3?'#ffdfd8':'#fdadbd',.97);
    }
  }
  if(n.loose&&!late)for(let j=0;j<n.loose*20;j++)dot(rnd()*640,230+rnd()*91,1+rnd()*1.9,j%2?'#ffe2e2':'#eab2b0',.95);
  if(!late&&cold&&(step==='night'||step==='dawn')){
    for(let i=0;i<112;i++)dot(rnd()*800,rnd()*320,.5+rnd()*1.6,'#fffdf8',.81);
  }
  if(dusk)draw.push('<rect width="800" height="330" fill="#263451" opacity=".38"/>');
  draw.push('<path d="M0 0H506V156H0Z" fill="url(#shade)"/></svg>');
  return draw.join('');
};
})(globalThis);
