/* Explanatory scene. Only the resident's public geometry is used here. */
(function(root){
'use strict';
root.shopScene=function(v){
 const obj=id=>v.objects.find(o=>o.id===id);
 const sill=obj('i3'),frame=obj('i5'),panel=obj('i6');
 const rain=v.environment==='rain';
 const sky=rain?'#90a8b7':'#b9d7d3';
 const out=[`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 300">
 <defs>
  <linearGradient id="paper" x2="1" y2=".8"><stop stop-color="#f7e8cc"/><stop offset="1" stop-color="#e5c5aa"/></linearGradient>
  <linearGradient id="garden" x2="0" y2="1"><stop stop-color="${sky}"/><stop offset="1" stop-color="#edf0d5"/></linearGradient>
  <g id="jar"><rect x="-14" y="-32" width="28" height="32" rx="6" fill="#a35e45"/><path d="M-14 -25h28v15h-28Z" fill="#ffe7c9"/><rect x="-15" y="-37" width="30" height="8" rx="2" fill="#544838"/></g>
  <g id="wetBook" stroke="#806553" stroke-width="1.3" stroke-linejoin="round">
   <path d="M-52 0L-42 -22H42L52 0V6H-52Z" fill="#456967"/>
   <path d="M-49 1L-40 -24Q-19 -29 0 -21Q19 -29 40 -24L49 1Q20 -3 0 3Q-20 -3 -49 1Z" fill="#fff9e9"/>
   <path d="M0 3V-21M-36 -19L-8 -17M-39 -14L-8 -12M-40 -9L-8 -7M8 -17L35 -19M8 -12L37 -14M8 -7L40 -9" fill="none" stroke="#c8b297"/>
  </g>
 </defs>
 <rect width="800" height="300" fill="url(#paper)"/>
 <path d="M0 235H800V300H0Z" fill="#b48e70"/>
 <path d="M0 230H800" stroke="#90745c" stroke-width="10"/>
 <path d="M0 257H800M0 286H800M50 235L-19 300M219 235L165 300M390 235L371 300M597 235L625 300M743 235L792 300" stroke="#a17b60"/>
 <path d="M42 -8H307V164H42Z" fill="url(#garden)" stroke="#906447" stroke-width="12"/>
 <path d="M49 78Q86 114 164 80Q228 50 301 85V157H49Z" fill="#839b8e" opacity=".55"/>`];
 let seed=13;
 const rand=()=>((seed=seed*16807%2147483647)/2147483647);
 for(let i=0;i<43;i++){
   const x=57+rand()*230,y=116+rand()*28;
   out.push(`<circle cx="${x}" cy="${y}" r="${4+rand()*10}" fill="${i%2?'#658678':'#95a484'}" opacity=".78"/>`);
 }
 if(rain)for(let i=0;i<44;i++)out.push(`<path d="M${55+rand()*241} ${rand()*139}l-4 12" stroke="#f1fdff" stroke-width="1.5"/>`);
 out.push(`<path d="M179 0V162M47 55H303" stroke="#ffefd3" stroke-width="8"/>
 <path d="M37 0H85Q56 71 75 154H32Z M257 0H315V154H271Q310 93 257 0" fill="#f5eddb" opacity=".85"/>
 <path d="M29 151H320L332 162H17Z" fill="#d3a27b"/><path d="M17 162H332V174H17Z" fill="#97664b"/>
 <path d="M28 174H310L537 300H315Z" fill="#ffebbf" opacity=".29"/>
 <ellipse cx="491" cy="273" rx="115" ry="9" fill="#956c50" opacity=".5"/>
 <path d="M387 275L456 43M579 275L511 43M486 266V72" fill="none" stroke="#79503b" stroke-width="14"/>
 <rect x="477" y="14" width="16" height="120" rx="4" fill="#a86e47"/>
 <rect x="428" y="42" width="114" height="16" rx="3" fill="#b9845a"/>
 <rect x="435" y="90" width="100" height="13" fill="#995e3d"/>
 <circle cx="485" cy="50" r="4" fill="#553f37"/>
 <path d="M615 181V279H635V181M767 181V279H787V181" fill="#805339"/>
 <path d="M611 163H800V184H591Z" fill="#bd885d"/><path d="M591 181H800V195H591Z" fill="#6e4a3a"/>
 <rect x="625" y="16" width="132" height="76" fill="#fff1d8" stroke="#b78d6a" stroke-width="5"/>
 <path d="M635 76L653 57L687 68L727 41L746 76Z" fill="#9da18a"/><circle cx="684" cy="40" r="11" fill="#dc966b"/>
 <use href="#jar" x="634" y="168"/><use href="#jar" x="667" y="162"/>
 <path d="M719 152L700 101M729 159L738 100M726 166L720 109M723 159L753 118" stroke="#533d31" stroke-width="5"/>
 <path d="M698 141H748L742 169Q724 175 704 169Z" fill="#4d7471"/>
 <use href="#jar" x="773" y="178"/>`);
 if(frame.checked&&frame.seat==='pair')out.push('<path d="M415 163H449V178H406Z M521 163H555L564 178H521Z" fill="#835232"/>');
 if(frame.checked&&frame.seat==='slope')out.push('<path d="M428 63L516 54L542 152L403 163Z" fill="#ba956a" stroke="#82553f" stroke-width="4"/>');
 if(panel.on==='wall')out.push('<path d="M335 63L379 65L344 249H298Z" fill="#deae77" stroke="#8a6039" stroke-width="4"/>');
 if(panel.on==='i5')out.push('<path d="M393 146H567L584 164H376Z" fill="#e2b47e"/><rect x="376" y="164" width="208" height="9" fill="#835839"/>');
 if(panel.on==='i3')out.push('<rect x="71" y="142" width="212" height="12" fill="#9b6d49"/>');
 if(panel.on==='hand')out.push('<rect x="240" y="215" width="47" height="79" fill="#e0ad79" stroke="#876343" stroke-width="4"/>');
 if(sill.area<4)for(let i=0;i<(4-sill.area);i++)out.push(`<use href="#jar" x="${283-i*52}" y="153"/>`);
 const hand=v.objects.filter(o=>o.kind==='leaf'&&o.on==='hand');
 if(hand.length)out.push('<path d="M0 254Q96 229 228 250L247 300H0Z" fill="#627d76"/><path d="M15 251L234 251" stroke="#a5bab0" stroke-width="3"/>');
 for(const b of v.objects.filter(o=>o.kind==='leaf')){
   const pos=b.on==='i6'?panel.on:b.on;
   const same=v.objects.filter(o=>o.kind==='leaf'&&o.on===b.on);
   const ix=same.indexOf(b);
   const x=pos==='hand'?64+113*ix:pos==='i5'?481:sill.area===2?100:174+(ix-(same.length-1)*.5)*110;
   const y=pos==='hand'?274:pos==='i5'?155:(b.on==='i6'?136:151);
   out.push(`<g transform="translate(${x},${y})">`);
   out.push(b.opened?'<use href="#wetBook"/>':'<rect x="-37" y="-22" width="74" height="30" rx="3" fill="#77503f"/><rect x="-32" y="-16" width="65" height="23" fill="#f9e1b6"/>');
   out.push(`<text x="-12" y="-4" text-anchor="end" font-size="13" fill="#6a463e">${b.name.includes('物件')?b.id:b.id==='i1'?'甲':'乙'}</text>`);
   for(let i=0;i<b.wet;i++)out.push(`<path d="M${10+i*12} -16q-10 12 0 12q10 0 0 -12" fill="#6093b1"/>`);
   out.push('</g>');
 }
 out.push('</svg>');
 return out.join('');
};
})(globalThis);
