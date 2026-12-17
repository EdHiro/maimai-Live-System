'use strict';
// Offline classifier shared by the frame worker, calibration preview and Node.
const numericOCR=(()=>{
  const packed=typeof module!=='undefined'?require('./digit-model'):digitModel;
  const weights=packed.map(([scale,encoded])=>Float32Array.from(atob(encoded),c=>(c.charCodeAt(0)<<24>>24)*scale));
  const input=new Float32Array(216),hidden=new Float32Array(64),hidden2=new Float32Array(32),scores=new Float32Array(10);
  function dense(x,out,index){
    const w=weights[index],b=weights[index+1];
    for(let i=0,k=0;i<out.length;i++){
      let sum=b[i];
      for(let j=0;j<x.length;j++)sum+=x[j]*w[k++];
      out[i]=index===4?sum:Math.max(0,sum);
    }
  }
  function classify(mask,w,box,labels){
    const {left,top,width,height}=box;
    let ink=0;
    for(let y=0,i=0;y<18;y++)for(let x=0;x<12;x++,i++){
      const row=top+Math.floor((y+.5)*height/18);
      const pos=row*w+left+Math.floor((x+.5)*width/12);
      // A bounding box around a slanted glyph often includes bits of the
      // surrounding border. Exclude pixels outside its connected fill.
      const v=labels && box.label?Number(labels[pos]===box.label):mask[pos];
      ink+=v;input[i]=v-.5;
    }
    dense(input,hidden,0);dense(hidden,hidden2,2);dense(hidden2,scores,4);
    let digit=0,sum=0;
    for(let i=1;i<10;i++)if(scores[i]>scores[digit])digit=i;
    for(let i=0;i<10;i++)sum+=Math.exp(scores[i]-scores[digit]);
    let bits='';
    if(labels)for(const v of input)bits+=v>0?'1':'0';
    return {digit,confidence:1/sum,ink:ink/216,bits};
  }

  // Connected components keep slanted letters separate even if their
  // horizontal projections overlap. Tiny speckles never become digits.
  function components(mask,w,h,labels){
    const used=labels||new Uint8Array(w*h),queue=new Int32Array(w*h),boxes=[];
    for(let start=0;start<mask.length;start++){
      if(!mask[start] || used[start])continue;
      let left=w,right=0,top=h,bottom=0,count=1;
      const label=labels?start+1:1;
      queue[0]=start;used[start]=label;
      for(let k=0;k<count;k++){
        const i=queue[k],x=i%w,y=(i/w)|0;
        if(x<left)left=x;if(x>right)right=x;if(y<top)top=y;if(y>bottom)bottom=y;
        for(let j=0;j<4;j++){
          const n=j===0?i-w:j===1?i+w:j===2?i-1:i+1;
          if((j===2 && !x)||(j===3 && x===w-1)||!mask[n]||used[n])continue;
          used[n]=label;queue[count++]=n;
        }
      }
      if(count>=4)boxes.push({left,top,right,bottom,count,width:right-left+1,height:bottom-top+1,label});
    }
    return boxes.sort((a,b)=>a.left-b.left);
  }
  function trim(mask,w,left,right,top,bottom){
    let l=w,r=-1,t=bottom,b=top,count=0;
    for(let y=top;y<=bottom;y++)for(let x=left;x<=right;x++)if(mask[y*w+x]){
      l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y);count++;
    }
    return count?{left:l,right:r,top:t,bottom:b,width:r-l+1,height:b-t+1,count}:null;
  }
  // Split touching fractional digits at ink valleys. A fifth, shorter
  // component may be the percent symbol. Never append it to the number.
  function splitFraction(mask,w,box,n){
    const {left,right,top,bottom,width}=box,pitch=width/n;
    if(pitch<4)return null;
    const counts=new Uint16Array(w);
    for(let y=top;y<=bottom;y++)for(let x=left;x<=right;x++)counts[x]+=mask[y*w+x];
    const result=[];
    let start=left;
    for(let k=1;k<=n;k++){
      const middle=left+k*pitch;
      let end=right+1;
      if(k<n){
        let best=Infinity;
        for(let x=Math.ceil(middle-pitch*.24);x<=middle+pitch*.24;x++){
          const cost=counts[x]+counts[x-1]+Math.abs(x-middle)*.65;
          if(cost<best){best=cost;end=x;}
        }
        if(Math.min(counts[end],counts[end-1])>.86*box.height)return null;
      }
      const cell=trim(mask,w,start,end-1,top,bottom);
      if(!cell || cell.height<box.height*.43)return null;
      result.push(cell);start=end;
    }
    return result;
  }
  function decode(mask,w,h,mode,parts=components(mask,w,h),labels,calibration,pale=false){
    const boxes=parts.filter(b=>b.height>=2 && b.width>=2);
    if(boxes.length<1 || boxes.length>45)return null;
    const tall=boxes.filter(b=>b.height>=h*.25 && b.count>=15);
    if(!tall.length)return null;
    const H=Math.max(...tall.map(b=>b.height));
    const digits=tall.filter(b=>b.height>=H*.38 && b.width>=3);
    const cache=new Map();
    let best=null;
    function test(before,after,sign,penalty=0){
      const cells=before.concat(after);
      if(calibration?.label && calibration.label.length!==cells.length)return;
      let text='',total=0,weakest=1;
      for(const b of cells){
        if(!b || b.width<3 || b.height<6 || b.width>b.height*2.35)return;
        if(!cache.has(b))cache.set(b,classify(mask,w,b,labels));
        let {digit,confidence,ink,bits}=cache.get(b);
        const known=calibration?.label?.[text.length]??calibration?.match?.(bits);
        if(known!=null){digit=known;confidence=1;}
        if(ink<.12 || ink>.985 || confidence<.55)return;
        text+=digit;total+=confidence;weakest=Math.min(weakest,confidence);
      }
      if(mode!=='dx' && (before.length>1 && text[0]==='0' || Number(text)>1010000))return;
      if(sign<0 && !['border','auto','loss'].includes(mode))return;
      const score=.65*total/cells.length+.35*weakest-penalty;
      if(!best || score>best.score)best={value:sign*Number(text),score,
        masks:labels?cells.map(b=>cache.get(b).bits):null};
    }
    if(mode==='dx'){
      if(digits.length>=1 && digits.length<=6 && digits.every(b=>b.height>=H*.7))test(digits,[],1);
      return best;
    }
    for(const dot of boxes){
      if(dot.height>H*.39 || dot.width>w*.10 || dot.top<h*.43 || dot.bottom<h*.54)continue;
      const before=digits.filter(b=>b.right<dot.left && b.bottom>=dot.top-2 && b.top<dot.top);
      const after=digits.filter(b=>b.left>dot.right && b.top<dot.top && b.bottom>h*.36);
      if(!before.length || !after.length)continue;
      let sign=1;
      const first=before[0];
      const symbol=boxes.find(b=>b.right<first.left && first.left-b.right<w*.16 &&
        b.width>=first.width*.32 && b.height<first.height*.37 &&
        b.top<dot.top && b.bottom>first.top+first.height*.25 && b.bottom<first.bottom);
      if(symbol && symbol.width>symbol.height*1.18 && symbol.count>=symbol.width*symbol.height*.72)sign=-1;
      // Detect both bars of a plus even when it is as tall as a digit.
      if(before.length>1){
        let longest=0,vertical=0;
        for(let y=first.top+Math.floor(first.height*.3);y<=first.top+first.height*.7;y++){
          let row=0;
          for(let x=first.left;x<=first.right;x++)row+=mask[y*w+x];
          longest=Math.max(longest,row);
        }
        for(let x=first.left+Math.floor(first.width*.35);x<=first.left+first.width*.65;x++){
          let column=0;
          for(let y=first.top;y<=first.bottom;y++)column+=mask[y*w+x];
          vertical=Math.max(vertical,column);
        }
        let corners=0;
        for(const y of [first.top,first.top+1,first.bottom-1,first.bottom]){
          for(let x=0;x<first.width*.23;x++)corners+=mask[y*w+first.left+x]+mask[y*w+first.right-x];
        }
        if(!corners && longest>=first.width*.94 && vertical>=first.height*.95 &&
          first.count<first.width*first.height*.60)before.shift();
      }
      // A covered glyph can otherwise turn 101 into 11, or leave only
      // three joined decimals that the valley splitter would force into four.
      if(before.length>3 || dot.left-before.at(-1).right>w*.15 || after[0].left-dot.right>w*.10 ||
        before.some((b,i)=>i>0 && b.left-before[i-1].right>w*.19))continue;
      const fractions=[];
      const percent=after.length>4 && after.length<=7 &&
        (after[4].height<after[3].height*.8 || after[4].width<after[3].width*.7 ||
         after.slice(5).some(b=>b.left<=after[4].right));
      if(after.length===4 || percent)fractions.push([after.slice(0,4),0]);
      if(after.length===1 && after[0].width>=w*.23){
        for(const n of [4,5]){
          const split=splitFraction(mask,w,after[0],n);
          if(split && (n===4 || split[4].height<split[0].height*.87))fractions.push([split.slice(0,4),.045]);
        }
      }
      // Thin, pale outlines can bridge only some of the four small digits.
      // Keep the decimal as an anchor and split the entire suffix in that case.
      if(pale && after.length>=2 && after.length<=4){
        const Hf=Math.max(...after.map(b=>b.height));
        const group=after.filter(b=>b.height>=.78*Hf);
        if(group.length<4 && group.some(b=>b.width>Hf*1.1)){
          const span=trim(mask,w,group[0].left,group.at(-1).right,
            Math.min(...group.map(b=>b.top)),Math.max(...group.map(b=>b.bottom)));
          if(span && span.width>=w*.23){
            const split=splitFraction(mask,w,span,4);
            if(split)fractions.push([split,.055]);
          }
        }
      }
      for(const [suffix,penalty] of fractions){
        const heights=suffix.map(b=>b.height),max=Math.max(...heights);
        if(Math.min(...heights)<max*.55 || max>before.at(-1).height*1.35)continue;
        test(before,suffix,sign,penalty);
        // Remove bleed from unrelated gameplay graphics above/below a letter.
        if(before.length===3 && before[1].height>Math.max(before[0].height,before[2].height)*1.13){
          const [a,b,c]=before;
          const top=Math.round((a.top+c.top)/2),bottom=Math.round((a.bottom+c.bottom)/2);
          const core=trim(mask,w,Math.max(a.right+1,b.left),Math.min(c.left-1,b.right),
            Math.round(top*.8+bottom*.2),Math.round(top*.2+bottom*.8));
          if(!core)continue;
          const mid=trim(mask,w,core.left,core.right,top,bottom);
          test([a,mid,c],suffix,sign,penalty+.01);
        }
      }
    }
    return best;
  }
  // The embossed gold display has separate red-rich fills and thin gold
  // outlines, with an orange/brown seam between them. Luminance thresholding
  // alone merges adjacent outlines and closes the holes in 0, 6 and 9.
  function goldContrast(pixels){
    let warm=0,orange=0,bright=0;
    for(let i=0;i<pixels.length;i+=12){
      const r=pixels[i],g=pixels[i+1],b=pixels[i+2];
      if(r<110 || r-b<r*.24 || g<r*.28 || g>r*1.06)continue;
      warm++;
      if(g<r*.68)orange++;
      if(r>bright)bright=r;
    }
    return warm>pixels.length/120 && orange>warm*.08?bright:0;
  }
  // Camera footage of the pale gold counter has a cream rim, including
  // *inside* loops. The centre of a zero can be brighter than its stroke.
  function paleGoldProfile(pixels){
    let fill=0,rim=0,peak=0,blue=0;
    for(let i=0;i<pixels.length;i+=3){
      const r=pixels[i],g=pixels[i+1],b=pixels[i+2];
      if(r<95 || g<r*.73 || g>r*1.05 || b<r*.39 || b>r)continue;
      if(b<r*.69){fill++;blue+=b/r;}
      if(b>r*.78){rim++;peak=Math.max(peak,r);}
    }
    if(fill<pixels.length/40 || rim<pixels.length/150 || fill<rim*.75)return null;
    return {peak,tint:blue/fill};
  }
  function addVote(votes,hit){
    const v=votes.get(hit.value)||{value:hit.value,count:0,score:0};
    if(hit.score>v.score){v.score=hit.score;v.masks=hit.masks;}
    votes.set(v.value,v);
    v.count++;
    return v;
  }
  function goldWinner(votes){
    const hits=[...votes.values()].sort((a,b)=>b.count-a.count);
    return hits[0]?.count>=2 && hits[1]?.count!==hits[0].count?hits[0]:null;
  }
  function readPaleGold(pixels,w,h,mode,profile,calibration){
    const {peak,tint}=profile,mask=new Uint8Array(w*h),labels=new Uint32Array(w*h);
    // The decimal is often entirely white. Locate it before removing the
    // rim, and discard saturated yellow selection lines and corner handles.
    for(let j=0,i=0;i<mask.length;i++,j+=3){
      const r=pixels[j],g=pixels[j+1],b=pixels[j+2];
      mask[i]=r>peak*.72 && g>r*.73 && b>r*.39;
    }
    const isDot=b=>b.top>h*.45 && b.height>=h*.05 && b.height<h*.32 &&
      b.width>=w*.012 && b.width<w*.09 && b.count>b.width*b.height*.45;
    const dots=components(mask,w,h).filter(isDot);
    const votes=new Map(),scratch=new Uint8Array(w*h);
    // Alternate normal and one-pixel eroded strokes, trying the opposite
    // treatment at each threshold only if the first pass is inconclusive.
    const offsets=[.15,.17,.19,.08,.10,.21,.12,.06];
    for(let pass=0;pass<2;pass++)for(let k=0;k<offsets.length;k++){
      const limit=tint+offsets[k];
      for(let i=0,j=0;i<mask.length;i++,j+=3){
        const r=pixels[j],g=pixels[j+1],b=pixels[j+2];
        mask[i]=r>peak*.52 && g>r*.73 && b>r*.39 && b<r*limit;
      }
      if((k+pass)%2){
        scratch.set(mask);
        mask.fill(0);
        for(let y=1;y<h-1;y++)for(let i=y*w+1;i<(y+1)*w-1;i++){
          mask[i]=scratch[i] & scratch[i-1] & scratch[i+1] & scratch[i-w] & scratch[i+w];
        }
      }
      labels.fill(0);
      // A gold decimal touching a neighbouring rim may only separate here.
      const parts=components(mask,w,h,labels).filter(b=>isDot(b) || (b.width>w*.02 &&
        (b.height>=h*.25 || (b.width>b.height*1.18 && b.top>h*.2 && b.bottom<h*.75))));
      const hit=decode(mask,w,h,mode,parts.concat(dots),labels,calibration,true);
      if(!hit || hit.score<.82)continue;
      const v=addVote(votes,hit);
      if(v.count>=3)return v;
    }
    return goldWinner(votes);
  }
  function readGold(pixels,w,h,mode,peak,calibration){
    const mask=new Uint8Array(w*h),votes=new Map();
    const labels=new Uint32Array(w*h);
    for(const ratio of [.90,.87,.92,.84,.94]){
      const cut=peak*ratio;
      for(let i=0,j=0;i<mask.length;i++,j+=3)mask[i]=pixels[j]>cut?1:0;
      labels.fill(0);
      const boxes=components(mask,w,h,labels).filter(b=>b.width>=2 && b.height>=2 &&
        b.width<w*.25 && b.count>=w*h*.0006);
      if(boxes.length<6 || boxes.length>55)continue;
      // Keep the solid inner parts, including the small, nested decimal dot.
      // A single hollow outline may wrap two or more digits.
      const fills=boxes.filter(b=>b.count>=b.width*b.height*.38 &&
        !boxes.some(c=>c!==b && c.left>b.left && c.right<b.right &&
          c.top>b.top && c.bottom<b.bottom && c.count>b.count*.1));
      if(boxes.length-fills.length<2)continue;
      const hit=decode(mask,w,h,mode,fills,labels,calibration);
      if(!hit || hit.score<.80)continue;
      const v=addVote(votes,hit);
      if(v.count>=3)return v;
    }
    return goldWinner(votes);
  }
  function read(pixels,w,h,mode){
    const hist=new Uint32Array(256),field=new Uint8Array(w*h),mask=new Uint8Array(w*h);
    for(let i=0,j=0;i<field.length;i++,j+=3){
      // Gold, white and violet displays all have strong red-channel contrast.
      field[i]=Math.max(pixels[j],pixels[j+1],pixels[j+2]*.8);
      hist[field[i]]++;
    }
    function quantile(q){
      let k=q*field.length;
      for(let i=0;i<256;i++)if((k-=hist[i])<=0)return i;
      return 255;
    }
    const bg=quantile(.2),span=quantile(.95)-bg;
    if(span<24)return null;
    const votes=new Map(),cuts=new Set();
    for(const ratio of [.5,.62,.74,.64,.76,.6,.72,.78,.68,.4]){
      const cut=Math.round(bg+ratio*span);
      if(cuts.has(cut))continue;
      cuts.add(cut);
      for(let i=0;i<mask.length;i++)mask[i]=field[i]>cut?1:0;
      const hit=decode(mask,w,h,mode);
      if(!hit || hit.score<.78)continue;
      const v=votes.get(hit.value)||{value:hit.value,count:0,score:0};
      v.score=Math.max(v.score,hit.score);v.count++;
      votes.set(v.value,v);
      if(v.count>=3 && v.score>.97)break;
    }
    const hits=[...votes.values()].sort((a,b)=>b.count-a.count || b.score-a.score);
    if(!hits.length || hits[1]?.count===hits[0].count)return null;
    return hits[0].count>=2 || hits[0].score>.93?hits[0]:null;
  }
  return {read,goldContrast,readGold,paleGoldProfile,readPaleGold};
})();
if(typeof module!=='undefined')module.exports=numericOCR;
