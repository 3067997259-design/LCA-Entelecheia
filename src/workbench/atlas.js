// Original ink-and-wash plates. Coordinates are for a 1000 × 640 illustration,
// never for navigation, line of sight or discovery in the simulation.
const riverPlate = {
  'art-shop':   [193, 237, 275, 139],
  'tea-room':   [747, 242, 841, 141],
  'west-bank':  [206, 427, 287, 347],
  'slow-bend':  [491, 389, 469, 315],
  'wood-bridge':[771, 427, 849, 353],
};
const coastPlate = {
  room:  [214, 240, 309, 155],
  coast: [752, 384, 818, 306],
  swing: [272, 456, 366, 376],
};
const canalPlate = {
  room:         [208, 236, 302, 152],
  stone_bridge: [692, 364, 776, 284],
  canal_bend:   [388, 462, 474, 382],
};
const pinePlate = {
  room:           [208, 244, 302, 160],
  pine_slope:     [524, 396, 610, 316],
  hearth_gallery: [766, 254, 846, 168],
};

// Perimeter folio margin slots keeping safe clearance from top-left map-title,
// top-right directory button, bottom-center map-key, and bottom-right zoom controls.
const MARGIN_SLOTS = [
  [478, 118, 558, 184], // upper-north folio margin
  [704, 122, 620, 188], // north-east folio margin
  [868, 238, 782, 174], // east-upper folio margin
  [848, 488, 764, 422], // south-east folio margin (left of zoom controls)
  [652, 524, 574, 456], // lower-east folio margin (right of map-key)
  [146, 528, 232, 462], // south-west folio margin
  [124, 342, 212, 278], // west folio margin
  [354, 134, 434, 198], // north-west folio margin
  [544, 256, 622, 192], // central-ridge spare slot
];

function selectBasePlate(cartridge) {
  if (cartridge === 'canal_rain_town') return canalPlate;
  if (cartridge === 'pine_snow_campus') return pinePlate;
  if (cartridge === 'minimal' || cartridge === 'coast_town') return coastPlate;
  return riverPlate;
}

function clampCoord(val, min, max) {
  return Math.max(min, Math.min(max, val));
}

function tooClose(ax, ay, bx, by, minDx = 136, minDy = 76) {
  return Math.abs(ax - bx) < minDx && Math.abs(ay - by) < minDy;
}

export function layout(world) {
  const base = selectBasePlate(world.cartridge);
  const coordinates = new Map(Object.entries(base));
  const occupied = [...coordinates.values()].map(([x, y]) => [x, y]);

  let fallbackIdx = 0;
  for (const place of world.places) {
    if (coordinates.has(place.id)) continue;

    // Prefer margin slots closest to an already-placed adjacent anchor so emerged places
    // sit naturally on the corresponding page margin without colliding with existing pins.
    const parentId = (place.adjacentTo || []).find(adjId => coordinates.has(adjId));
    const parentCoord = parentId ? coordinates.get(parentId) : null;

    const rankedSlots = MARGIN_SLOTS
      .map((slot, idx) => {
        const [sx, sy] = slot;
        const dist = parentCoord
          ? Math.hypot(sx - parentCoord[0], sy - parentCoord[1])
          : idx * 60;
        return { slot, idx, dist };
      })
      .sort((a, b) => a.dist - b.dist || a.idx - b.idx);

    let chosen = null;
    for (const cand of rankedSlots) {
      const [sx, sy] = cand.slot;
      if (!occupied.some(([ox, oy]) => tooClose(sx, sy, ox, oy))) {
        chosen = cand.slot;
        break;
      }
    }

    if (!chosen) {
      const col = fallbackIdx % 4;
      const row = Math.floor(fallbackIdx / 4);
      fallbackIdx += 1;
      const fx = clampCoord(168 + col * 214, 128, 856);
      const fy = clampCoord(126 + row * 126, 112, 524);
      chosen = [
        fx,
        fy,
        clampCoord(fx + (fx > 720 ? -78 : 74), 124, 876),
        clampCoord(fy + (fy < 180 ? 64 : -62), 96, 536),
      ];
    }

    occupied.push([chosen[0], chosen[1]]);
    coordinates.set(place.id, chosen);
  }
  return coordinates;
}

export function drawPlate(cartridge, westBlossom = false) {
  let seed = cartridge === 'canal_rain_town' ? 241907 : cartridge === 'pine_snow_campus' ? 319501 : 186205;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const n = a => Math.round(a * 10) / 10;
  const many = (count, make) => Array.from({length: count}, (_, i) => make(i)).join('');
  const sample = list => list[Math.floor(rnd() * list.length)];
  const group = (x, y, scale, inner, rotate = 0) => `<g transform="translate(${x} ${y}) rotate(${rotate}) scale(${scale})">${inner}</g>`;
  const path = (d, fill = 'none', stroke = '#546459', w = 1.2) => `<path d="${d}" fill="${fill}" stroke="${stroke}" stroke-width="${w}"/>`;
  const dot = (x, y, rx, ry, fill, stroke = 'none', w = 1) => `<ellipse cx="${n(x)}" cy="${n(y)}" rx="${rx}" ry="${ry}" fill="${fill}" stroke="${stroke}" stroke-width="${w}"/>`;
  const isSnow = cartridge === 'pine_snow_campus';
  const isCanal = cartridge === 'canal_rain_town';
  const minimal = cartridge === 'minimal' || cartridge === 'coast_town';
  const wood = '#765338', ink = '#374e4b', mud = '#a3996d';
  const groundBase = isSnow ? '#eef0e8' : isCanal ? '#e6e4cf' : '#ebe4c8';
  const hillTone = isSnow ? '#d9e0dc' : isCanal ? '#cbd4b4' : '#d5d6af';
  const lowerTone = isSnow ? '#dde3dc' : isCanal ? '#c9d2af' : '#d1d4a7';

  const west = 'M352 -30 C348 67 436 99 408 176 S286 293 351 389 Q393 454 493 445 C567 439 614 382 643 416 C690 466 504 537 508 679';
  const east = 'M478 -30 C458 48 576 95 539 190 C516 247 443 279 468 307 C502 342 575 284 633 282 Q749 276 783 359 C840 471 668 555 689 679';
  const shore = 'M-26 590 Q151 546 297 557 T530 483 Q579 414 678 366 C789 283 811 215 871 153 T1039 75';
  const mountainBrook = 'M860 -20 Q790 110 835 245 T930 510 L1020 660';
  const channel = minimal ? `${shore} V700 H-26Z` :
    isSnow ? 'M842 -20 Q775 112 820 248 T912 518 L964 660 H1018 L948 504 Q860 356 852 242 T882 -20Z' :
    `${west} H689 C668 555 840 471 783 359 Q749 276 633 282 C575 284 502 342 468 307 C443 279 516 247 539 190 C576 95 458 48 478 -30Z`;
  const banks = minimal ? shore : isSnow ? mountainBrook : west + ' ' + east;
  const paper = `<defs>
    <linearGradient id="sea" x1=".1" y1="0" x2=".65" y2="1">
      <stop stop-color="${isSnow ? '#a9c1c9' : '#9ebbb7'}"/><stop offset=".5" stop-color="${isSnow ? '#bfd3d8' : '#aecac0'}"/><stop offset="1" stop-color="#85abae"/>
    </linearGradient>
    <pattern id="field" width="11" height="13" patternUnits="userSpaceOnUse" patternTransform="rotate(36)">
      <path d="M0 3h11M0 6h7" stroke="#8f966c" fill="none" stroke-width=".65" opacity=".52"/>
    </pattern>
    <pattern id="tiles" width="6" height="10" patternUnits="userSpaceOnUse" patternTransform="skewX(-18)">
      <path d="M0 0V10M2 0v10M1 5h5" stroke="#29474a" opacity=".65" fill="none" stroke-width=".85"/>
      <path d="M4 1v8" stroke="#f4ebca" opacity=".55" stroke-width="1"/>
    </pattern>
    <pattern id="flow" width="45" height="18" patternUnits="userSpaceOnUse">
      <path d="M0 7q6 -3 13 0t13 0m12 5h7M14 12q5 -2 10 0" stroke="#e2eee0" opacity=".75" fill="none" stroke-width=".8"/>
      <path d="M4 5q5 -1 9 0M28 11l5 -.5M21 14h13" stroke="#5f8c8e" opacity=".7" stroke-width=".65"/>
    </pattern>
    <filter id="grain" x="0%" y="0%" width="100%" height="100%">
      <feTurbulence type="fractalNoise" baseFrequency=".74" numOctaves="3" seed="4" stitchTiles="stitch"/>
      <feColorMatrix type="saturate" values="0"/>
    </filter>
    <clipPath id="water"><path d="${channel}"/></clipPath>
  </defs>`;

  function pine(x, y, s = 1) {
    const green = sample(isSnow ? ['#517165','#5d7b6f','#49675d','#6a8478'] : ['#79947b','#81947a','#738d74','#658271','#91a084']);
    const highlight = isSnow ? '#f8faf5' : '#d6d8ae';
    const trunk = path('M-2 0L0 -41 2 0Z', wood, ink, .8);
    const limbs = many(4, i => {
      const k = 14 - 2 * i, base = -7 - i * 9;
      return group(0, base, k/14,
        path('M-14 0Q-6 -6 0 -22Q5 -8 13 -1L8 -2L10 1L2 -1L-4 2L-3 -1L-10 1Z', green, '#4d6c5e', 1)
        + path('M0 -14L-4 -5 M2 -8L7 -3 M0 -11L3 -5 M-1 -3V1', 'none', '#405e51', .9)
        + path('M-9 -4L-3 -12 M-5 -5L-2 -9', 'none', highlight, isSnow ? 2.1 : 1.4));
    });
    return group(x,y,s, dot(4,1,12,3,'#72826645')+trunk+limbs, n(rnd()*8-4));
  }

  function tree(x, y, s = 1, tint = 'green') {
    const palette = tint === 'blossom'
      ? ['#b8746a','#d08c7a','#e7a699','#efc6b8','#ffe5cf']
      : tint === 'apricot'
      ? ['#c48865','#dfa780','#e0ac7c','#efd09d','#edd5a6']
      : tint === 'gold' ? ['#ab9d56','#c1b464','#cbc07a','#daca8b','#e8d895']
      : ['#718a65','#8fa372','#a8b481','#bec28a','#cdd09e'];
    const foliage = many(9, i => {
      const dx = [-8, 7, 12, -13, -3, 8, -7, 3, -1][i];
      const dy = [-16, -18, -24, -22, -27, -31, -33, -38, -35][i];
      return group(dx,dy,n(.83+rnd()*.38), path('M-8 2Q-12 -1 -8 -4Q-9 -9 -2 -8Q2 -13 6 -6Q12 -5 9 0Q12 4 5 6Q1 10 -2 6Q-8 9 -8 2Z',palette[Math.floor(i/2)],'#637454',.85)
        + path('M-6 1l2 3m1 -1l2 2m3 -3l2 1M-4 -5l4 -1','none','#f6e8b9',1.1));
    });
    return group(x,y,s,dot(3,1,19,4,'#75875d3d')+foliage
      +path('M-2 1L-1 -9 -9 -19 -1 -13 0 -25 2 -14 10 -22 2 -10 3 1Z','#927b51',wood,.9));
  }
  function woodlot(x,y,wx,wy,count,scale) {
    return Array.from({length:count},() => [n(x+rnd()*wx),n(y+rnd()*wy)])
      .sort((a,b)=>a[1]-b[1]).map(([a,b]) => (isSnow || rnd()>.6) ? pine(a,b,n(scale*(.76+rnd()*.65))) :
        tree(a,b,n(scale*(.72+rnd()*.52)), rnd()>.82?'gold':'green')).join('');
  }
  function rock(x,y,s) {
    return group(x,y,s,path('M-10 0Q-8 -7 -3 -7L3 -10 10 -6 12 -1 4 1 -7 1Z',sample(['#c9bc98','#b4b096','#a5ab98']), '#68786e',1)
      +path('M-4 -5L1 -6 4 -1M6 -6l2 4','none','#f7ebc8',1.1));
  }
  function fence(x,y,num,s,angle) {
    return group(x,y,s, `<g stroke="${wood}" stroke-width="2"><path d="M0 -4h${num*11}M0 -9h${num*11}"/>`+
      many(num+1,i => path(`M${i*11} 0v-13h2v13Z`,'#c5a478',wood,.8))+'</g>',angle);
  }
  const route = d => path(d,'none',isSnow ? '#b8c0bc' : '#b7ab86',17) + path(d,'none',isSnow ? '#fbfcf8' : '#f5e9c7',15)
    + `<path d="${d}" fill="none" stroke="#aa9671" stroke-width="1.5" stroke-dasharray="2 9"/>`;
  const stream = path(banks,'none',isSnow ? '#b6c3be' : '#a2a781',35) + path(banks,'none',isSnow ? '#edf1ec' : '#e8dbb4',26)
    + path(banks,'none','#918a66',13) + path(banks,'none','#d6c59e',11) + path(channel,'url(#sea)','#587e79',2)
    + path(channel,'url(#flow)','none')
    + `<g clip-path="url(#water)">` + [11,20,31].map(t=>path(banks,'none','#e2e9d070',t)).join('')
    + [7,13,24,36].map(t=>`<path d="${banks}" transform="translate(0 ${-t})" stroke="#678e89" fill="none" stroke-width=".85" stroke-dasharray="49 3 15 3"/>`).join('') + '</g>';
  function house(x,y,s,kind) {
    const tea = kind === 'tea', shop = kind === 'shop';
    const roof = isSnow ? '#e8edea' : kind === 'cottage' ? '#9f7960' : tea ? '#607875' : '#63777a';
    const red = tea ? '#9f4d35' : '#9c582f';
    const tiled = d => path(d,roof,ink,1.8)+(isSnow ? '' : path(d,'url(#tiles)',ink,.6));
    const shingle = 'M-70 -51L-43 -92Q-12 -85 50 -91Q49 -73 75 -53Q13 -43 -70 -51Z';
    return group(x,y,s,
      dot(7,4,82,11,'#8a816143')+
      path('M-59 -54H54V-3L-58 -1Z','#f2e3c0',wood,1.8)+
      path('M54 -55L71 -69V-17L54 -3Z','#c2ad85',wood,1.5)+
      path('M-64 0L58 -3 78 -17V-11L57 3  -64 6Z','#aa9776',ink,1.4)+
      many(9,i=>path(`M${-53+i*13} -52l1 49`,'none',wood,i%3===0?2.6:.8))+
      [-47,17].map(dx=>group(dx,-15,1,
        path('M0 -21H29V0H0Z',isSnow ? '#d9a45b' : '#6a8280',wood,1.6)+
        many(5,i=>path(`M${2+i*6} -20V0`,'none','#dfcca1',1.2))+
        path('M0 -14H29M0 -6H29','none',wood,1))).join('')+
      path('M-14 -2V-34H11V-3Z','#5c5944',wood,1.3)+
      path('M-12 -2V-32H-1V-2Z','#987550',wood,1)+
      many(4,i=>path(`M${-11+3*i} -27v23`,'none','#e2c08e',.8))+
      tiled(shingle)+
      path('M-74 -51Q-13 -44 77 -53L76 -49Q5 -41 -72 -47ZM-46 -94Q-8 -88 52 -94L52 -89Q0 -84 -46 -90Z','#526565',ink,1.2)+
      path('M-47 -94q-3 1 -6 -6m104 6q5 0 7 -5 M-73 -50q-4 0 -5 -6m154 4q4 0 6 -6','none',ink,3)+
      tiled('M-57 -43H57L69 -33Q0 -30 -65 -31Z')+
      path('M-66 -31Q-5 -28 68 -33','none',ink,2.5)+
      (tea || shop ? group(0,-31,1,many(4,i=>path(`M${-17+9*i} 0v11l8 -1v-10Z`, i===1?'#f2d4a6':red,wood,.7))
       +path('M-13 3v4m17 -4v4M12 3v3','none','#f2e8c5',1.1)):'')+
      (tea?[-53,53].map(dx=>group(dx,-25,1,
        path('M0 -6V12','none',ink,1)+dot(0,1,4.3,6.3,'#be6746',wood)+path('M-3 -1h6M-3 3h6','none','#eed2ab',.8))).join(''):'')+
      (shop?group(-63,12,1,path('M-9 0L2 -31 10 0M3 -31L-2 0','none',wood,2.2)+path('M-8 -23H9L12 -7H-10Z','#fff5d8',ink)+path('M-8 -10l6 -7 3 4 3 -2 6 5Z','#85a69b',ink,.7)+dot(5,-19,1.6,1.6,'#bb5a3c')):'')+
      (tea?fence(-66,10,4,1,0)+fence(20,10,4,1,-2):''));
  }

  function bridge(bx = 721, by = 398, stoneStyle = false) {
    return group(bx,by,1,
      path('M-105 -8Q-38 -40 97 -8L111 10Q23 -2 -104 14Z','#49757755','none')+
      many(7,i=>path(`M${-91+i*29} -11v34m5 -34v34`,'none',stoneStyle ? '#5c6b68' : wood,2))+
      path('M-107 -8Q-4 -46 106 -8V6Q0 -25 -107 6Z',stoneStyle ? '#9aa39b' : '#a17853',ink,1.4)+
      path('M-109 -21Q0 -60 102 -22L108 0Q-4 -36 -104 2Z',stoneStyle ? '#d8ddd4' : '#dbc698',stoneStyle ? ink : wood,1.3)+
      many(27,i=>{const x=-106+i*8;return path(`M${x} ${n(-40+x*x*.00178)}l4 20`,'none',stoneStyle ? '#7c867f' : '#81654a',.9)})+
      [-19,2].map(d=>group(0,d,1,
        path('M-106 -14Q4 -55 106 -14 M-106 -6Q0 -45 106 -6','none',stoneStyle ? '#5e6b66' : '#895734',2.4)+
        many(9,i=>{const x=-104+26*i;return group(x,n(-21+x*x*.00189),1,path('M-1 2v-21h3V2Z',stoneStyle ? '#8c9690' : '#a26741',ink,.8)+dot(.5,-19,2.5,1.8,stoneStyle ? '#e8ece4' : '#ddba80',ink,.8))}))).join(''), -11);
  }

  function boat(x,y,s,turn) {
    return group(x,y,s, path('M-39 4q34 8 75 -2 M-20 10h21 M-42 -4h11 M32 -4h17','none','#f1ecd0',1.5)
      +path('M-42 -9Q-6 0 43 -8Q32 11 -23 7Q-32 6 -42 -9Z','#976548',ink,1.3)
      +path('M-21 -6q3 -17 13 -16h17q9 1 11 15Z','#dfc695',wood)
      +path('M-18 -6q3 -12 8 -12q6 3 7 12Z','#4a5b58',ink)
      +path('M-3 -21q5 3 6 14m2 -14q5 4 6 14m-37 3l20 17','none',wood,1.2)
      +path('M-42 -9Q0 0 43 -8','none','#e4bd81',1.8)
      +dot(25,-16,2.4,2.5,wood)+path('M24 -12l-3 7h9l-3 -7Z','#796247',ink)+path('M26 -13l26 17','none',wood,1.5),turn);
  }
  function willow(x,y,s) {
    return group(x,y,s,
      path('M-5 1Q9 -29 -8 -65L0 -41L19 -62Q2 -29 5 1Z','#8e7753',wood,2)
      +many(21,i=>{
        const dx=n((i-10)*4),dy=n(-68 + Math.abs(dx)*.66),len=n(rnd()*22+20);
        return path(`M2 -42Q${dx} ${dy-30} ${dx} ${dy+len}m2 -15l-5 9m5 -20l-5 12`,'none',sample(['#889c66','#677d52','#7c9556','#b3b873']),2.2);
      }));
  }
  function umbrella(x,y,s) {
    return group(x,y,s,path('M0 -38V0','none',wood,2)+dot(2,0,21,3,'#81735541')
      +path('M-25 -30Q-20 -40 0 -43Q21 -39 25 -30Q2 -21 -25 -30Z','#bd6546',wood)
      +many(8,i=>path(`M0 -43L${-21+i*6} ${n(-26-((i-3.5)**2)*.25)}`,'none','#e5b783',.8))
      +path('M-17 -13H17M-11 -12V0M11 -12V0','none',wood,2.5)+dot(0,-14,6,2,'#fff3cc',mud));
  }
  function compass(x,y) {
    return group(x,y,.92,
      dot(0,0,35,35,'#f4edd494',ink,1)
      +dot(0,0,31,31,'none','#8e815e',.8)+dot(0,0,25,25,'none','#8e815e',.6)
      +many(32,i=>group(0,0,1,path(i%4?'M0 -31v3':'M0 -35v8','none',ink,.8),i*11.25))
      +many(8,i=>group(0,0,i%2?.52:1,path('M0 -42L6 -6 0 0Z',i===0?'#1d3844':ink,ink,.9)
        +path('M0 -42L-6 -6 0 0Z','#f5eed6',ink,.9),i*45))
      +dot(0,0,4,4,'#c7ac69',ink)
      +'<text x="0" y="-48" font-family="Georgia,serif" font-size="15" fill="#334744" text-anchor="middle">N</text>');
  }
  function ridge(x,y,s) {
    return group(x,y,s,path('M-96 0L-71 -19 -54 -23 -34 -43 -29 -39 -6 -74 4 -71 20 -48 27 -53 47 -29 56 -27 88 0Z',isSnow ? '#e3e8e6' : '#d0cda9','#9a9d7d',1)
      +path('M-79 -13L-54 -23 -59 -17 -35 -36 -40 -29 -7 -71 -9 -56 2 -50 -18 -27 -13 -40 -26 -27 -29 -19 -58 -7Z',isSnow ? '#b8c8c5' : '#a6b198','none')
      +many(13,i=>path(`M${n(2+i*3)} ${n(-62+i*3.6)}l-16 26`,'none','#8b997c',.8))
      +path('M-88 0Q-37 -21 -3 -10Q54 -16 91 2L35 11 -59 8Z',isSnow ? '#eff3f0' : '#d4d3ad','none'));
  }
  const terrain = path('M0 0H1000V640H0Z',groundBase,'none')+
    path('M-8 113Q129 64 207 88T389 122L647 73Q755 163 886 86L1020 70V-10H-12Z',hillTone,'none')+
    path('M0 294Q128 226 199 269T411 277L352 487Q176 446 -8 521Z','#c0c99365','none')+
    path('M-8 634Q236 481 416 479T795 507Q920 573 1010 497V665H-8Z',lowerTone,'none')+
    many(11,i=>group(-18, i*6,1,path('M0 73Q130 -4 261 30T558 45Q744 -8 927 26T1059 20','none','#a29f7759',1)))+
    many(8,i=>group(0,i*6,1,path('M-14 601Q147 508 230 552T465 531T746 573Q857 584 1029 470','none','#788a6b4d',.95)))+
    many(320,()=>{const x=n(rnd()*1000),y=n(110+rnd()*545);
      return path(`M${x} ${y}l-1 -3m2 3l2 -4m0 4l3 -1`,'none',sample(['#7a8a674a','#8c966599','#aeac7067']),.85);})+
    ridge(62,69,.8)+ridge(139,72,1.2)+ridge(236,63,.9)+ridge(696,87,1.3)+ridge(806,74,.8)+ridge(875,47,.8)+
    woodlot(10,53,286,36,22,.76)+woodlot(593,45,279,52,24,.85)+
    (minimal || isSnow ? woodlot(364,60,150,39,16,.85)+woodlot(440,287,160,70,16,.92) : '')+
    route('M-14 348C71 351 125 249 190 252Q278 261 293 158L335 -15')+
    route('M-6 184Q98 214 160 209Q236 210 245 274T191 405Q137 487 221 533Q290 561 408 677')+
    route('M291 641Q277 511 405 501T593 436Q714 390 821 373T1014 292')+
    route('M997 477C931 523 807 401 826 337T720 215Q630 177 593 -20')+
    route('M725 225Q798 248 879 209T1030 208')+
    (minimal || isSnow ? route('M204 232Q278 131 416 146T718 216M435 142Q544 117 563 -6') : '')+
    house(70,124,.42,'cottage')+house(110,115,.31,'house')+house(312,86,.4,'cottage')+
    woodlot(-8,122,51,95,10,.71)+woodlot(300,120,33,81,8,.83)+
    fence(21,268,6,1.3,-17)+fence(315,254,5,1,103)+
    woodlot(1,283,83,29,9,.83)+woodlot(26,412,78,50,11,.94)+
    woodlot(12,487,74,23,6,.85)+woodlot(111,527,57,44,8,1)+
    woodlot(251,505,73,29,8,.77)+woodlot(411,585,94,82,19,.92)+
    (minimal || isSnow ? '' : house(330,583,.43,'cottage')+house(395,564,.58,'cottage'))+
    woodlot(319,596,77,48,9,.71)+woodlot(573,230,43,41,7,.79)+
    house(637,132,.39,'house')+house(585,113,.31,'cottage')+
    woodlot(849,75,111,78,11,.93)+woodlot(938,233,58,69,8,.88)+
    woodlot(934,361,75,59,9,.93)+house(888,451,.42,'cottage')+
    house(937,476,.54,'house')+woodlot(797,542,214,108,31,1.1)+
    (minimal?
      path('M188 570C344 480 271 321 436 303Q489 301 515 331Q569 405 660 388L680 371Q549 360 536 303Q477 240 392 283C292 320 301 494 156 576Z','url(#sea)','#879c86',1.7)
      +house(507,207,.58,'cottage')+house(663,204,.36,'house')+woodlot(615,225,86,35,9,.78)
      +fence(605,414,19,1,-40):'');
  const landmarkLayer = minimal ?
    path('M547 483Q633 446 688 373T829 230L838 244Q761 307 705 389T555 501Z','#bdb79b',ink,1.5)+
    many(30,i=>rock(556+i*9,n(494-i*8+Math.sin(i*.2)*9),n(rnd()*.65+.43)))+
    group(839,242,1,path('M-15 4L-7 -52H7L16 4Z','#f6eccd',ink,1.4)+
      path('M-11 -18H11L9 -32H-9Z','#b06145',ink,.9)+
      path('M-10 -52V-64H10V-52ZM-14 -51H14','none',ink,2.5)+
      path('M-12 -64L0 -74L12 -64Z','#b6663f',ink)+dot(0,-57,4.5,4,'#f2d889')+path('M-3 3v-12h6V3Z',ink,ink))+
    boat(767,535,1.1,-7)+boat(912,362,.76,13)+
    group(237,399,1.18,path('M-40 2L-26 -56 24 -56 41 1M-13 -55L-7 -18 13 -18 10 -53','none',wood,3.5)+
      path('M-32 -56H32M-13 -17H18','none','#563823',5)+path('M-19 -55L-31 2M29 -49L32 0','none',wood,1.3))+
    willow(160,403,1.55)+woodlot(344,289,93,59,9,.89)
    : isSnow ?
      house(756,222,1.12,'tea')+
      woodlot(355,330,220,115,24,1.05)+
      fence(458,430,10,1,-18)+
      many(16,i=>rock(480+i*14,n(430-i*6+Math.sin(i*.5)*4),n(.35+rnd()*.45)))
    : isCanal ?
      bridge(682,352,true)+boat(452,312,.8,-16)+boat(598,548,.56,-28)+
      willow(286,303,1.22)+willow(220,425,1.32)+willow(778,288,1.05)+
      house(748,214,.92,'tea')+fence(792,282,7,1,-12)
    : bridge()+boat(432,287,.78,-19)+boat(615,573,.5,-31)+
      path('M300 368l49 19 -8 14 -49 -19Z','#be9969',wood,1.5)+
      many(8,i=>path(`M${300+i*6} ${369+i*2.35}l-7 13`,'none',wood,.95))+
      many(18,i=>rock(333+i*7,375+i*4+n(3*Math.sin(i*.4)),n(.27+rnd()*.44)))+
      willow(286,303,1.14)+willow(147,395,1.35)+willow(166,375,.83)+
      umbrella(846,220,1)+umbrella(885,255,.75)+
      tree(661,202,1.15,'apricot')+tree(630,226,.96,'gold')+
      house(745,210,1.05,'tea')+tree(813,228,.76)+
      fence(830,287,8,1,-15)+woodlot(873,287,58,42,7,.84);
  const birds = many(9,i=>{
    const x=560+(i%3)*32+(i>4?251:0), y=135+i*15+(i>4?285:0);
    return group(x,y,n(.38+rnd()*.45),path('M-12 -3Q-5 -5 0 2Q4 -6 14 -6Q5 -4 0 6Q-4 -1 -12 -3Z',ink,ink,.55),n(-12+rnd()*24));});
  return `<svg viewBox="0 0 1000 640" xmlns="http://www.w3.org/2000/svg" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      ${paper}${terrain}${stream}${landmarkLayer}
      ${isSnow ? pine(129,198,1.35)+pine(108,232,1.02) : tree(129,194,1.38,'gold')+tree(113,228,.9)}
      ${house(196,207,1.07,minimal || isSnow || isCanal ? 'cottage' : 'shop')}
      ${isSnow ? pine(274,218,.88) : tree(274,215,.71)+tree(272,241,.59,'apricot')}${fence(85,240,6,.91,-6)}
      ${birds}${compass(77,555)}
      ${westBlossom&&!minimal&&!isSnow?tree(98,398,1.51,'blossom'):''}
      <rect width="1000" height="640" opacity=".27" filter="url(#grain)" style="mix-blend-mode:multiply"/>
    </svg>`;
}
