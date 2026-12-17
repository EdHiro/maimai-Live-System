'use strict';
const centerKinds=new Map([['中央百分比（自动）','auto'],['中央目标差值（倒扣）','border'],['中央达成率（倒扣）','loss'],['中央达成率（累加）','earned'],['中央 DX 分（累加）','dx']]);
const borderRanks=new Map([['S',970000],['S+',980000],['SS',990000],['SS+',995000],['SSS',1000000],['SSS+',1005000]]);
function inferRank(value,ceiling){
  if(!Number.isFinite(value)||!Number.isFinite(ceiling))return null;
  return [...borderRanks].find(([,goal])=>Math.abs(ceiling-goal-value)<=1)?.[0]??null;
}
const centerWidth=192,centerHeight=36;
function centerDigits(label,mode){
  const value=String(label).trim().replace(/[%％]$/,'').replace(/[−－]/g,'-').replace('＋','+');
  if(mode==='dx'){
    if(!/^\d{1,6}$/.test(value))throw Error('请输入 DX 整数分数');
  }else if(!/^[+-]?\d{1,3}\.\d{4}$/.test(value) || Math.abs(Number(value))>101)throw Error('达成率需保留四位小数，如 +1.0000');
  return value.replace(/[.+-]/g,'');
}
function centerLayout(label,mode){
  const digits=centerDigits(label,mode);
  if(mode==='dx')return {hasDot:false,prefix:digits,suffix:''};
  const value=String(label).trim().replace(/[%％]$/,'').replace(/[−－]/g,'-').replace('＋','+').replace(/^[+-]/,'');
  const [prefix,suffix]=value.split('.');
  return {hasDot:true,prefix,suffix};
}
// Rectify bright numerals on a dark field, then separate glyphs by column
// projection. The decimal point is excluded by height, not read as a zero.
function extractDigits(pixels,w=centerWidth,h=centerHeight,threshold=.53,cache={}){
  const luma=cache.luma??=lumaField(pixels);
  const hist=cache.hist??=new Uint32Array(256);
  if(cache.bg==null)for(let i=0;i<luma.length;i++)hist[luma[i]]++;
  function percentile(p){
    let count=0;
    for(let i=0;i<256;i++){count+=hist[i];if(count>=p*luma.length)return i;}
    return 255;
  }
  const bg=cache.bg??=percentile(.12),bright=cache.bright??=percentile(.96);
  if(bright-bg<35)return [];
  const cut=bg+(bright-bg)*threshold, columns=new Uint16Array(w);
  for(let i=0;i<luma.length;i++)if(luma[i]>=cut)columns[i%w]++;
  const boxes=[];let sign='';
  for(let x=0;x<w;){
    if(columns[x]<2){x++;continue;}
    const left=x;
    while(x<w && columns[x]>=2)x++;
    let top=h,bottom=-1;
    for(let i=left;i<x;i++)for(let y=0;y<h;y++)if(luma[y*w+i]>=cut){
      top=Math.min(top,y);bottom=Math.max(bottom,y);
    }
    const height=bottom-top+1,width=x-left;
    if(!boxes.length && width>=w*.026 && (top+bottom)/2>h*.24 && (top+bottom)/2<h*.78){
      // Sign glyphs can be as tall as the digits. Check the middle bar
      // and the narrow vertical stroke instead of classifying '+' as '1'.
      if(width>=height*1.75 && height<h*.36){sign='-';continue;}
      const bars=columns.slice(left,x);
      const narrow=bars[Math.floor(width*.12)]<height*.43 && bars[Math.floor(width*.88)]<height*.43;
      if(narrow && width>=height*.6 && bars[Math.floor(width/2)]>=height*.8 &&
        luma[Math.floor((top+bottom)/2)*w+left+1]>=cut){sign='+';continue;}
    }
    if(height>=h*.40 && width>=2)boxes.push({left,top,width,height});
  }
  const masks=boxes.map(box=>{
    let bits='';
    for(let y=0;y<18;y++)for(let x=0;x<12;x++){
      const ix=box.left+Math.floor((x+.5)*box.width/12),iy=box.top+Math.floor((y+.5)*box.height/18);
      bits+=luma[iy*w+ix]>=cut?'1':'0';
    }
    return bits;
  });
  masks.sign=sign;
  return masks;
}
// The cabinet draws arced digits over glow and note rings, so a global
// threshold follows the background instead of the strokes. Subtract a local
// mean first, then split by ink groups and the decimal point.
function lumaField(pixels){
  const out=new Uint8Array(pixels.length/3);
  for(let i=0,k=0;i<pixels.length;i+=3,k++)out[k]=Math.round(.3*pixels[i]+.6*pixels[i+1]+.1*pixels[i+2]);
  return out;
}
function contrastField(luma,w,h,radius){
  const integral=new Float64Array((w+1)*(h+1));
  for(let y=0;y<h;y++){
    let row=0;
    for(let x=0;x<w;x++){
      row+=luma[y*w+x];
      integral[(y+1)*(w+1)+x+1]=integral[y*(w+1)+x+1]+row;
    }
  }
  const field=new Float32Array(w*h);
  for(let y=0;y<h;y++){
    const y0=Math.max(0,y-radius),y1=Math.min(h,y+radius+1);
    for(let x=0;x<w;x++){
      const x0=Math.max(0,x-radius),x1=Math.min(w,x+radius+1);
      const sum=integral[y1*(w+1)+x1]-integral[y0*(w+1)+x1]-integral[y1*(w+1)+x0]+integral[y0*(w+1)+x0];
      field[y*w+x]=luma[y*w+x]-sum/((y1-y0)*(x1-x0));
    }
  }
  return field;
}
function otsuLevel(field){
  const hist=new Uint32Array(256);
  for(let i=0;i<field.length;i++)hist[Math.max(0,Math.min(255,Math.round(field[i])))]++;
  const total=field.length;
  let sum=0;
  for(let i=0;i<256;i++)sum+=i*hist[i];
  let sumB=0,wB=0,thr=0,best=0;
  for(let i=0;i<256;i++){
    wB+=hist[i];if(!wB)continue;
    const wF=total-wB;if(!wF)break;
    sumB+=i*hist[i];
    const mB=sumB/wB,mF=(sum-sumB)/wF,v=wB*wF*(mB-mF)**2;
    if(v>best){best=v;thr=i;}
  }
  return thr;
}
function binarize(field,w,h,scale,otsu){
  const level=Math.max(4,otsu*scale);
  const mask=new Uint8Array(w*h);
  for(let i=0;i<mask.length;i++)mask[i]=field[i]>=level?1:0;
  return mask;
}
function textBand(mask,w,h){
  const rows=new Uint16Array(h);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(mask[y*w+x])rows[y]++;
  let max=0;for(const n of rows)max=Math.max(max,n);
  const need=Math.max(3,max*.35);
  let best=null;
  for(let y=0;y<h;){
    while(y<h && rows[y]<need)y++;
    const top=y;let sum=0;
    while(y<h && rows[y]>=need){sum+=rows[y];y++;}
    if(y>top && (!best || sum>best.sum))best={top,bottom:y-1,sum};
  }
  if(!best)return null;
  return {top:Math.max(0,best.top-1),bottom:Math.min(h-1,best.bottom+1)};
}
function inkGroups(mask,w,band){
  const {top,bottom}=band;
  const counts=new Uint16Array(w);
  for(let x=0;x<w;x++)for(let y=top;y<=bottom;y++)if(mask[y*w+x])counts[x]++;
  const groups=[];let x=0;
  while(x<w){
    if(!counts[x]){x++;continue;}
    const left=x;let right=x;
    while(x<w){
      if(counts[x]){right=x;x++;continue;}
      let z=x;while(z<w && !counts[z])z++;
      if(z<w && z-x<=1){x=z;continue;}
      break;
    }
    let gtop=bottom,gbot=top;
    for(let i=left;i<=right;i++)for(let y=top;y<=bottom;y++)if(mask[y*w+i]){
      if(y<gtop)gtop=y;if(y>gbot)gbot=y;
    }
    groups.push({left,right,top:gtop,bottom:gbot,width:right-left+1,height:gbot-gtop+1});
  }
  return {groups,counts};
}
function glyphGroups(groups,band,H){
  return groups.filter(g=>g.width>=2 && g.height>=H*.18 && g.top<=band.top+H*.34);
}
function likeSign(g,mask,w,H){
  if(g.height<=H*.36 && g.width>=Math.max(4,g.height*1.6))return true;
  if(g.height<H*.55 || g.width<3)return false;
  const mid=(g.top+g.bottom)>>1;
  let ink=0;
  for(let y=g.top;y<=g.bottom;y++)ink+=mask[y*w+((g.left+g.right)>>1)];
  return ink>=.72*g.height && !!mask[mid*w+g.left+1] && !!mask[mid*w+g.right-1];
}
function digitGroups(glyphs,mask,w,H){
  let first=0;
  while(first<glyphs.length-1 && likeSign(glyphs[first],mask,w,H))first++;
  return glyphs.slice(first);
}
function findDot(groups,glyphs,band,H){
  if(glyphs.length<2)return null;
  const mid=(glyphs[0].left+glyphs[glyphs.length-1].right)/2;
  let dot=null,best=Infinity;
  for(const g of groups){
    if(g.height>H*.36 || g.width>H*.55 || g.top<band.top+H*.2)continue;
    if(!glyphs.some(t=>t.right<g.left) || !glyphs.some(t=>t.left>g.right))continue;
    const d=Math.abs((g.left+g.right)/2-mid);
    if(d<best){best=d;dot=g;}
  }
  return dot;
}
function signOf(groups,glyphs,mask,w,H){
  if(!glyphs.length)return '';
  const first=digitGroups(glyphs,mask,w,H)[0];
  if(!first)return '';
  return groups.some(g=>g.right<first.left && g.height<=H*.36 && g.width>=Math.max(4,g.height*1.6))?'-':'';
}
function cellInkBox(mask,w,band,left,right){
  let minX=right,maxX=left-1,top=band.bottom,bottom=band.top-1;
  for(let x=left;x<right;x++)for(let y=band.top;y<=band.bottom;y++)if(mask[y*w+x]){
    if(x<minX)minX=x;if(x>maxX)maxX=x;
    if(y<top)top=y;if(y>bottom)bottom=y;
  }
  if(maxX<minX)return null;
  return {left:minX,top,width:maxX-minX+1,height:bottom-top+1};
}
function cellMask(mask,w,box){
  let bits='';
  for(let y=0;y<18;y++)for(let x=0;x<12;x++){
    const ix=box.left+Math.floor((x+.5)*box.width/12),iy=box.top+Math.floor((y+.5)*box.height/18);
    bits+=mask[iy*w+ix]?'1':'0';
  }
  return bits;
}
// Equal-width cells drift when glow fuses neighbours, so snap each interior
// boundary to the darkest column near the equal split.
function splitCells(mask,w,band,H,left,right,n){
  if(right-left<n*Math.max(2,H*.1))return null;
  const counts=new Uint16Array(right-left);
  for(let x=left;x<right;x++)for(let y=band.top;y<=band.bottom;y++)counts[x-left]+=mask[y*w+x];
  const ink=x=>counts[Math.max(0,Math.min(counts.length-1,x-left))];
  const pitch=(right-left)/n,bounds=[left];
  for(let i=1;i<n;i++){
    const guess=Math.round(left+pitch*i);
    const window=Math.max(2,Math.round(pitch*.42));
    const lo=Math.max(left+1,guess-window),hi=Math.min(right-1,guess+window);
    let best=guess,bestScore=Infinity;
    for(let x=lo;x<=hi;x++){
      const score=(ink(x-1)+ink(x)+ink(x+1))*3+Math.abs(x-guess);
      if(score<bestScore){bestScore=score;best=x;}
    }
    bounds.push(best);
  }
  bounds.push(right);
  for(let i=1;i<bounds.length;i++)if(bounds[i]<=bounds[i-1])bounds[i]=bounds[i-1]+1;
  if(bounds[bounds.length-1]>right)return null;
  const boxes=[];
  for(let i=0;i<n;i++){
    const box=cellInkBox(mask,w,band,bounds[i],bounds[i+1]);
    // Internal recordings draw wide glyphs; a 2-glyph merge stays well above
    // this cap while genuine cells sit near or below it.
    if(!box || box.height<H*.4 || box.width<Math.max(2,H*.1) || box.width>box.height*1.6)return null;
    boxes.push(box);
  }
  boxes.bounds=bounds;
  return boxes;
}
function analyzePatch(patch,scale){
  const {pixels,w,h}=patch;
  const luma=patch.luma??=lumaField(pixels);
  const field=patch.field??=contrastField(luma,w,h,Math.max(2,Math.round(h*.13)));
  const mask=binarize(field,w,h,scale,patch.otsu??=otsuLevel(field));
  const band=textBand(mask,w,h);
  if(!band)return null;
  const H=band.bottom-band.top+1;
  const {groups,counts}=inkGroups(mask,w,band);
  const glyphs=glyphGroups(groups,band,H);
  if(!glyphs.length)return null;
  return {mask,w,h,band,H,groups,counts,glyphs};
}
function layoutPatch(patch,scale){
  const base=analyzePatch(patch,scale);
  if(!base)return null;
  const {mask,w,band,H,groups,glyphs}=base;
  const dot=findDot(groups,glyphs,band,H);
  const prefix=dot?glyphs.filter(g=>g.right<dot.left):[];
  const suffix=dot?glyphs.filter(g=>g.left>dot.right):[];
  const sign=signOf(groups,dot?prefix:glyphs,mask,w,H);
  // Cut rows below the median glyph baseline: there only glow remains and it
  // would widen the sampled glyph boxes unevenly.
  const bottoms=glyphs.map(g=>g.bottom).sort((a,b)=>a-b);
  const bottom=Math.min(band.bottom,bottoms[bottoms.length>>1]+Math.max(1,Math.round(H*.08)));
  return {...base,band:{top:band.top,bottom},dot,prefix,suffix,sign};
}
// Compare glyphs with a blended descriptor: raw pixel agreement plus a
// smoothed 6 × 9 ink-density grid and row/column profiles, which tolerates the
// blur, glow and anti-aliasing that shift individual mask pixels.
const glyphFeatureCache=new Map();
function glyphFeature(mask){
  let stored=glyphFeatureCache.get(mask);
  if(stored)return stored;
  if(glyphFeatureCache.size>8192)glyphFeatureCache.clear();
  const den=new Float32Array(84);
  let k=0;
  for(let by=0;by<9;by++)for(let bx=0;bx<6;bx++){
    let sum=0;
    for(let dy=0;dy<2;dy++)for(let dx=0;dx<2;dx++)sum+=mask[(by*2+dy)*12+bx*2+dx]==='1'?1:0;
    den[k++]=sum/4;
  }
  for(let y=0;y<18;y++){
    let sum=0;
    for(let x=0;x<12;x++)sum+=mask[y*12+x]==='1'?1:0;
    den[k++]=sum/12;
  }
  for(let x=0;x<12;x++){
    let sum=0;
    for(let y=0;y<18;y++)sum+=mask[y*12+x]==='1'?1:0;
    den[k++]=sum/18;
  }
  const words=new Uint32Array(7);
  for(let i=0;i<216;i++)if(mask[i]==='1')words[i>>>5]|=1<<(i&31);
  stored={den,words};
  glyphFeatureCache.set(mask,stored);
  return stored;
}
function bitDifference(a,b){
  let diff=0;
  for(let k=0;k<7;k++){
    let v=a[k]^b[k];
    v-=(v>>>1)&0x55555555;
    v=(v&0x33333333)+((v>>>2)&0x33333333);
    diff+=(((v+(v>>>4))&0x0f0f0f0f)*0x01010101)>>>24;
  }
  return diff;
}
function glyphDistance(a,b){
  const fa=glyphFeature(a),fb=glyphFeature(b);
  const diff=bitDifference(fa.words,fb.words);
  let density=0;
  for(let i=0;i<fa.den.length;i++)density+=Math.abs(fa.den[i]-fb.den[i]);
  return .45*diff/a.length+.55*density/fa.den.length;
}
function classifyCell(bits,prepared){
    const {den,words}=glyphFeature(bits);
    const dist=Array(10).fill(1);
    for(const t of prepared){
      const diff=bitDifference(words,t.words);
      if(diff*.45/216>=dist[t.digit])continue;
      let density=0;
      for(let i=0;i<den.length;i++)density+=Math.abs(den[i]-t.den[i]);
      const near=diff/bits.length*.45+density/den.length*.55;
      if(near<dist[t.digit])dist[t.digit]=near;
    }
    const near=Math.min(...dist),digit=dist.indexOf(near);
    dist[digit]=1;
    const margin=Math.min(...dist)-near;
    if(near>.2 || margin<.02)return null;
    return {digit:String(digit),mask:bits,near,margin};
}
function centerValue(digits,sign,mode){
  if(mode==='dx'){
    if(digits.length<1 || digits.length>6)return null;
  }else if(digits.length<5 || digits.length>7)return null;
  const value=Number(digits);
  if(!Number.isFinite(value))return null;
  if(mode!=='dx' && value>1010000)return null;
  if(sign==='-')return ['border','auto','loss'].includes(mode)?-value:null;
  return value;
}
// Training reads the label to know how many digits sit before and after the
// dot. Among the suffix ends that split into plausible cells, prefer the one
// whose interior boundaries fall in the deepest ink valleys: a span covering
// only part of the digits can divide evenly yet never lands on real gaps.
function extractLabeled(pixels,layout,mode,scale,w,h){
  const lap=layoutPatch({pixels,w,h},scale);
  if(!lap)return null;
  const {mask,band,H,glyphs,dot,prefix,suffix}=lap;
  const columnInk=new Uint16Array(w);
  for(let x=0;x<w;x++)for(let y=band.top;y<=band.bottom;y++)if(mask[y*w+x])columnInk[x]++;
  const gapInk=cells=>{
    let sum=0;
    for(let i=1;i<cells.bounds.length-1;i++){
      const b=cells.bounds[i];
      sum+=Math.min(columnInk[b-1],columnInk[b],columnInk[Math.min(w-1,b+1)]);
    }
    return sum;
  };
  let boxes,digits;
  if(layout.hasDot){
    if(!dot || !prefix.length || !suffix.length)return null;
    const pre=digitGroups(prefix,mask,w,H);
    if(!pre.length)return null;
    const start=pre[0].left,preEnd=pre[pre.length-1].right+1;
    const suffixStart=suffix[0].left;
    const ends=[...new Set(suffix.map(g=>g.right+1))].sort((a,b)=>a-b)
      .filter(end=>end-suffixStart>=layout.suffix.length*H*.3);
    let best=null;
    for(const end of ends){
      const before=splitCells(mask,w,band,H,start,preEnd,layout.prefix.length);
      const after=splitCells(mask,w,band,H,suffixStart,end,layout.suffix.length);
      if(!before || !after)continue;
      const total=[...before,...after].reduce((sum,box)=>sum+box.width,0);
      const gaps=gapInk(before)+gapInk(after);
      if(!best || gaps<best.gaps || (gaps===best.gaps && total<best.total))
        best={before,after,total,gaps};
    }
    if(!best)return null;
    boxes=[...best.before,...best.after];
    digits=layout.prefix+layout.suffix;
  }else{
    const groups=digitGroups(glyphs,mask,w,H);
    if(!groups.length)return null;
    const start=groups[0].left;
    const ends=[...new Set(groups.map(g=>g.right+1))].sort((a,b)=>a-b)
      .filter(end=>end-start>=layout.prefix.length*H*.3);
    let best=null;
    for(const end of ends){
      const cells=splitCells(mask,w,band,H,start,end,layout.prefix.length);
      if(!cells)continue;
      const total=cells.reduce((sum,box)=>sum+box.width,0);
      const gaps=gapInk(cells);
      if(!best || gaps<best.gaps || (gaps===best.gaps && total<best.total))
        best={cells,total,gaps};
    }
    if(!best)return null;
    boxes=best.cells;
    digits=layout.prefix;
  }
  return boxes.map((box,i)=>({digit:digits[i],mask:cellMask(mask,w,box)}));
}
// Reading searches the plausible prefix lengths and suffix ends, then keeps
// the candidate whose cells classify with the lowest total distance.
function readFromPatch(patch,mode,templates,scale){
  const lap=layoutPatch(patch,scale);
  if(!lap)return null;
  const {mask,w,band,H,glyphs,dot,prefix,suffix,sign}=lap;
  let best=null;
  const boxCache=new Map();
  const consider=boxes=>{
    const cells=[];
    for(const box of boxes){
      const key=(((box.top*256+box.left)*256+box.width)*64+box.height);
      if(!boxCache.has(key)){
        const bits=cellMask(mask,w,box);
        if(!patch.classes.has(bits))patch.classes.set(bits,classifyCell(bits,templates));
        boxCache.set(key,patch.classes.get(bits));
      }
      const cell=boxCache.get(key);
      if(!cell)return;
      cells.push(cell);
    }
    const value=centerValue(cells.map(cell=>cell.digit).join(''),sign,mode);
    if(value==null)return;
    const total=cells.reduce((sum,cell)=>sum+cell.near,0);
    if(!best || total<best.total)best={value,total,cells};
  };
  if(dot && mode!=='dx'){
    const pre=digitGroups(prefix,mask,w,H);
    if(!pre.length || !suffix.length)return null;
    const start=pre[0].left,preEnd=pre[pre.length-1].right+1;
    const suffixStart=suffix[0].left;
    const ends=[...new Set(suffix.map(g=>g.right+1))].sort((a,b)=>a-b)
      .filter(end=>end-suffixStart>=4*H*.3);
    const prefixes=[1,2,3].map(k=>splitCells(mask,w,band,H,start,preEnd,k));
    for(const end of ends){
      const after=splitCells(mask,w,band,H,suffixStart,end,4);
      if(after)for(const before of prefixes)if(before)consider([...before,...after]);
    }
    return best;
  }
  const groups=digitGroups(glyphs,mask,w,H);
  if(!groups.length)return null;
  const start=groups[0].left;
  const ends=[...new Set(groups.map(g=>g.right+1))].sort((a,b)=>a-b);
  const counts=mode==='dx'?[1,2,3,4,5,6]:[5,6,7];
  for(const end of ends)for(const n of counts){
    if(end-start<n*Math.max(2,H*.1))continue;
    const cells=splitCells(mask,w,band,H,start,end,n);
    if(!cells)continue;
    consider(cells);
  }
  return best;
}
// Internal recordings can rotate the digits 90°: the selection is portrait but
// the text runs along its long edge. Cyclic corner shifts re-map that edge onto
// the patch width; both directions are tried because either end can be first.
function quadShifts(points,image){
  const span=(a,b)=>Math.hypot((a.x-b.x)*(image.width||1),(a.y-b.y)*(image.height||1));
  const flat=(span(points[0],points[1])+span(points[2],points[3]))/2;
  const tall=(span(points[1],points[2])+span(points[3],points[0]))/2;
  if(Math.max(flat,tall)<Math.min(flat,tall)*1.2)return [0,1,2,3];
  return flat>=tall?[0,2]:[1,3];
}
function quadOrder(points,shift){
  return shift?[...points.slice(shift),...points.slice(0,shift)]:points;
}
function trainCenter(image,points,label,mode){
  const value=centerDigits(label,mode);
  const layout=centerLayout(label,mode);
  const gold=outlinedReading(image,{points},mode,value);
  if(gold){
    const glyphs=gold.masks.map((mask,i)=>({digit:value[i],mask}));
    glyphs.shift=gold.shift;
    return glyphs;
  }
  let found=0;
  for(const shift of quadShifts(points,image)){
    const pixels=samplePatch(image,quadOrder(points,shift),centerWidth,centerHeight);
    for(const scale of [1,1.1,1.2,.9]){
      const glyphs=extractLabeled(pixels,layout,mode,scale,centerWidth,centerHeight);
      if(glyphs && glyphs.length===value.length){
        glyphs.shift=shift;
        return glyphs;
      }
    }
    const options=[.53,.65,.4].map(cut=>extractDigits(pixels,centerWidth,centerHeight,cut));
    found=Math.max(found,...options.map(item=>item.length));
    const bits=options.find(item=>item.length===value.length);
    if(bits){
      const glyphs=bits.map((mask,i)=>({digit:value[i],mask}));
      glyphs.shift=shift;
      return glyphs;
    }
  }
  throw Error('分离出 '+found+' 位数字，请贴近框选整行数字，排除 %、单位与图标');
}
function readDigits(bits,templates,mode){
  if(bits.length<(mode==='dx'?1:5) || bits.length>(mode==='dx'?6:7))return null;
  let value='';
  for(const mask of bits){
    const dist=Array(10).fill(1);
    const words=glyphFeature(mask).words;
    for(const t of templates){
      const diff=bitDifference(words,t.words||glyphFeature(t.mask).words);
      dist[t.digit]=Math.min(dist[t.digit],diff/mask.length);
    }
    const min=Math.min(...dist),digit=dist.indexOf(min);
    dist[digit]=1;
    if(min>.19 || Math.min(...dist)-min<.025)return null;
    value+=digit;
  }
  const n=Number(value);
  if(mode!=='dx' && n>1010000)return null;
  if(bits.sign==='-')return ['border','auto','loss'].includes(mode)?-n:null;
  return n;
}
// Readings that survive cross-scale voting teach the classifier: cells that
// matched cleanly are kept as extra samples per digit, so digit variants met
// during play become readable later instead of staying unknown.
const harvestPerDigit=12,harvestNear=.12,harvestMargin=.03,harvestDedupe=.035;
function harvestCenter(region,cells){
  const glyphs=region.glyphs;
  if(!Array.isArray(glyphs)||!cells)return;
  let added=0;
  for(const cell of cells){
    if(cell.near>harvestNear || cell.margin<harvestMargin)continue;
    if(glyphs.filter(g=>g.digit===cell.digit).length>=harvestPerDigit)continue;
    if(glyphs.some(g=>g.digit===cell.digit && glyphDistance(cell.mask,g.mask)<=harvestDedupe))continue;
    glyphs.push({digit:cell.digit,mask:cell.mask});
    added++;
  }
  if(added)glyphs.harvested=(glyphs.harvested||0)+added;
}
const numberReader=typeof module!=='undefined'?require('./numeric-ocr'):numericOCR;
const goldOrientation=new WeakMap();
function outlinedReading(image,region,mode,label){
  if(mode==='dx')return null;
  const shifts=quadShifts(region.points,image);
  const preferred=goldOrientation.get(region)??region.shift;
  if(shifts.includes(preferred))shifts.unshift(...shifts.splice(shifts.indexOf(preferred),1));
  // Use a small colour probe before rectifying the thin outline at full size.
  const probe=samplePatch(image,quadOrder(region.points,shifts[0]),64,24,region,16+shifts[0]);
  const peak=numberReader.goldContrast(probe);
  const pale=numberReader.paleGoldProfile(probe);
  if(!peak && !pale)return null;
  const calibration={label};
  if(region.glyphs?.length){
    const prepared=region.glyphs.map(t=>({digit:t.digit,...glyphFeature(t.mask)}));
    calibration.match=bits=>{
      const known=classifyCell(bits,prepared);
      return known && known.near<.06?known.digit:null;
    };
  }
  for(const shift of shifts){
    const pixels=samplePatch(image,quadOrder(region.points,shift),352,96,region,12+shift);
    const result=(peak && numberReader.readGold(pixels,352,96,mode,peak,calibration)) ||
      (pale && numberReader.readPaleGold(pixels,352,96,mode,pale,calibration));
    if(result){
      goldOrientation.set(region,shift);
      return {...result,shift};
    }
  }
  return null;
}
function readCenter(image,region){
  const mode=centerKinds.get(region.kind);
  const gold=outlinedReading(image,region,mode);
  if(gold)return gold.value;
  const shifts=Number.isInteger(region.shift)?[region.shift]:quadShifts(region.points,image);
  let predicted=null;
  // A second sampling grid avoids locking thin strokes to a single pixel phase.
  for(const [w,h,slot] of [[208,48,4],[200,50,8]]){
    for(const shift of shifts){
      const patch=samplePatch(image,quadOrder(region.points,shift),w,h,region,slot+shift);
      const result=numberReader.read(patch,w,h,mode);
      if(result && (!predicted || result.count>predicted.count ||
         result.count===predicted.count && result.score>predicted.score))predicted=result;
      if(predicted && predicted.count>=2)break;
    }
    if(predicted && predicted.count>=2)break;
  }
  if(region.glyphs?.length){
    const corrected=readCalibrated(image,region,predicted);
    if(corrected!=null)return corrected;
  }
  return predicted?.value??null;
}
function readCalibrated(image,region,predicted){
  const mode=centerKinds.get(region.kind);
  const templates=region.glyphs.map(t=>({digit:t.digit,...glyphFeature(t.mask)}));
  if(!templates.length)return null;
  // A trained region knows its orientation; otherwise try the long edge first.
  const shifts=Number.isInteger(region.shift)?[region.shift]:quadShifts(region.points,image);
  for(const shift of shifts){
    const pixels=samplePatch(image,quadOrder(region.points,shift),centerWidth,centerHeight,region,shift);
    const patch={pixels,w:centerWidth,h:centerHeight,classes:new Map()};
    const votes=new Map();
    const vote=(value,cells)=>{
      const seen=votes.get(value);
      if(seen)seen.count++;
      else votes.set(value,{count:1,cells});
    };
    for(const scale of [1,1.1,1.2,.9]){
      const reading=readFromPatch(patch,mode,templates,scale);
      if(reading)vote(reading.value,reading.cells);
    }
    // Different brightness levels handle dim digits and saturated glow.
    for(const cut of [.53,.65,.4]){
      if(votes.size===1 && votes.values().next().value.count>=4)break;
      const value=readDigits(extractDigits(pixels,centerWidth,centerHeight,cut,patch),templates,mode);
      if(value!=null)vote(value,null);
    }
    let top=null,entry=null;
    for(const [value,seen] of votes)if(!entry || seen.count>entry.count){top=value;entry=seen;}
    if(top==null || !(entry.count>=2 || votes.size===1))continue;
    if(predicted && predicted.value!==top &&
       !(entry.cells && entry.cells.every(c=>c.near<.035)))continue;
    if(entry.count>=2 && entry.cells)harvestCenter(region,entry.cells);
    return top;
  }
  return null;
}
// Track consecutive readings. Use the last frame of the old value and the
// first of the new value as the interval of the change, not the OCR finish time.
function observeCenter(state,value,time,mode){
  if(state.sampleTime===time)return null;
  if(time<state.sampleTime || state.anchor && time-state.anchor.last>1.2){
    state.anchor=null;state.frames=0;state.candidate=null;state.rebound=null;
  }
  state.sampleTime=time;
  // A single unreadable frame must not restart the streak: note effects often
  // blink over the tiny digits while the surrounding reading is unchanged.
  if(value==null)return null;
  if(time-state.lastReadable>.38){state.frames=0;state.candidate=null;}
  state.lastReadable=time;
  const old=state.anchor;
  if(old?.value===value){
    // A single bad digit must not shift the start of the next real loss.
    old.last=time;state.candidate=value;state.frames=Math.max(3,state.frames+1);
    return null;
  }
  if(state.candidate!==value){
    state.candidate=value;state.since=time;state.frames=1;return null;
  }
  if(++state.frames<3 || time-state.since<.049)return null;
  if(mode==='border')mode='loss';
  if(mode==='auto')mode=old && value>old.value?'earned':'loss';
  const delta=old && (mode==='loss'?old.value-value:value-old.value);
  // Ignore impossible reversals, except a return to the pre-change value
  // before the pending change is scored. Never treat recovery as a loss.
  if(old && delta<0){
    if(state.rebound?.value!==value || state.since-old.since>.29)return null;
    state.anchor={value,last:time,since:state.rebound.since};
    state.rebound=null;
    return null;
  }
  state.rebound=old;
  state.anchor={value,last:time,since:state.since};
  // Note effects can hide the digits for a few tenths of a second, so attribute
  // the change across that blind window; a span covering more than one settled
  // chord is still rejected by the caller.
  if(!old || delta<=0 || state.since-old.last>(mode==='loss' ? .6 : .45))return null;
  return {from:old.last,to:state.since,delta,mode};
}
if(typeof module!=='undefined')module.exports={centerKinds,extractDigits,extractLabeled,centerDigits,centerLayout,quadShifts,readDigits,readCenter,trainCenter,observeCenter,borderRanks,inferRank};
