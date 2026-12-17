'use strict';
// A SLIDE banner belongs to the path endpoint, not its TAP/star.
const slideVerdict=(()=>{
  const variants=['str_l','str_r','curv_l','curv_r','wifi_u','wifi_d'];
  const kinds=[
    ['just','','CRITICAL PERFECT'],['just','_break','CRITICAL PERFECT'],
    ['just','_p','PERFECT'],['just','_fast_gr','GREAT','FAST'],
    ['just','_late_gr','GREAT','LATE'],['just','_fast_gd','GOOD','FAST'],
    ['just','_late_gd','GOOD','LATE'],['toofast','','MISS','FAST'],['miss','','MISS','LATE']
  ];
  const catalog=variants.flatMap(shape=>kinds.map(([prefix,suffix,grade,timing])=>({
    shape,grade,timing,brk:suffix==='_break',file:'slide-ok/'+prefix+'_'+shape+suffix+'.png'
  })));
  function variant(note){
    if(variants.includes(note.slideShape))return note.slideShape;
    const end=Number(note.key),start=Number(note.startKey);
    if(note.slidePath==='w')return [1,2,7,8].includes(end)?'wifi_u':'wifi_d';
    const curved=['<','>','^'].includes(note.slidePath);
    const left=note.slidePath==='<' || (note.slidePath!=='>' && (Number.isFinite(start)?
      (end-start+8)%8>4:end>=5));
    return (curved?'curv_':'str_')+(left?'l':'r');
  }
  function art(note){
    const shape=variant(note);
    return catalog.find(t=>t.shape===shape && t.grade===note.judgement &&
      t.brk===(!!note.brk && note.judgement==='CRITICAL PERFECT') &&
      (!t.timing || t.timing===note.timing));
  }
  // 1 yellow, 2 orange, 3 pink, 4 green, 5 grey, 6 blue, 7 red, 8 white.
  function palette(r,g,b){
    const hi=Math.max(r,g,b),lo=Math.min(r,g,b);
    if(hi<102)return 0;
    if(hi-lo<hi*.16)return hi>=218?8:hi>=126?5:0;
    if(r>g*1.45 && r>b*1.95)return g>r*.46?2:7;
    if(r>=g && g>b*1.35)return g>=r*.77?1:2;
    if(r>=b && b>g*1.15 && b>r*.48)return 3;
    if(g>r*1.25 && g>b*1.15)return 4;
    return b>r*1.4 && b>g*1.15?6:0;
  }
  function components(rgb,w,h){
    const colors=new Uint8Array(w*h),seen=new Uint8Array(w*h),q=new Int32Array(w*h);
    for(let i=0,j=0;i<colors.length;i++,j+=3)colors[i]=palette(rgb[j],rgb[j+1],rgb[j+2]);
    const bands=[];
    for(let i=0;i<colors.length;i++){
      const color=colors[i];
      if(!color || color===8 || seen[i])continue;
      let n=1,x=0,y=0,xx=0,xy=0,yy=0;
      q[0]=i;seen[i]=1;
      for(let j=0;j<n;j++){
        const pos=q[j],u=pos%w,v=pos/w|0;
        x+=u;y+=v;xx+=u*u;xy+=u*v;yy+=v*v;
        for(let r=pos-w;r<=pos+w;r+=w)for(let t=r-1;t<=r+1;t++){
          if(colors[t]!==color || seen[t] || Math.abs(t%w-u)>1)continue;
          seen[t]=1;q[n++]=t;
        }
      }
      if(n<65 || n<w*h*.009)continue;
      x/=n;y/=n;
      const a=Math.atan2(2*(xy-n*x*y),xx-yy-n*(x*x-y*y))/2,c=Math.cos(a),s=Math.sin(a);
      let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;
      for(let j=0;j<n;j++){
        const u=q[j]%w-x,v=(q[j]/w|0)-y,along=u*c+v*s,across=v*c-u*s;
        left=Math.min(left,along);right=Math.max(right,along);
        top=Math.min(top,across);bottom=Math.max(bottom,across);
      }
      const length=right-left+1,thick=bottom-top+1,aspect=length/thick,fill=n/(length*thick);
      if(length<25 || thick<5 || aspect<2.18 || aspect>10 || fill<.21 || fill>.98)continue;
      const mask=new Uint8Array(64*20);
      let white=0,red=0;
      for(let row=0,k=0;row<20;row++)for(let col=0;col<64;col++,k++){
        const u=left-.5+(col+.5)*length/64,v=top-.5+(row+.5)*thick/20;
        const px=Math.round(x+u*c-v*s),py=Math.round(y+u*s+v*c);
        if(px<0 || px>=w || py<0 || py>=h)continue;
        const ink=colors[py*w+px];
        if(ink===8)white++;
        if(ink===7)red++;
        mask[k]=ink===color?1:ink===8?2:0;
      }
      if((white<9 && !(color===1 && red>60)) || white>400)continue;
      bands.push({mask,white,color,aspect,length,x,y,n,letters:letterMask(mask)});
    }
    return bands.sort((a,b)=>b.n-a.n);
  }
  function letterMask(mask){
    let l=64,t=20,r=-1,b=-1;
    for(let i=0;i<mask.length;i++)if(mask[i]===2){
      const x=i%64,y=i>>6;
      l=Math.min(l,x);t=Math.min(t,y);r=Math.max(r,x);b=Math.max(b,y);
    }
    if(r-l<6 || b-t<2)return null;
    const letters=new Uint8Array(32*10);
    for(let y=0,i=0;y<10;y++)for(let x=0;x<32;x++,i++){
      const row=t+Math.floor((y+.5)*(b-t+1)/10),col=l+Math.floor((x+.5)*(r-l+1)/32);
      letters[i]=mask[row*64+col]===2;
    }
    return letters;
  }
  // Match the white lettering separately from the large coloured ribbon.
  // Sampling both directions also covers the inverted Wi-Fi banner.
  function distance(band,ref,reverse){
    const a=band.mask,b=ref.mask;
    let diff=0,white=0;
    for(let i=0;i<a.length;i++){
      const j=reverse?a.length-1-i:i;
      if(a[i]===b[j])continue;
      diff++;
      if(a[i]===2 || b[j]===2)white++;
    }
    const base=diff/a.length+.28*white/Math.max(1,band.white+ref.white)+.08*Math.abs(Math.log(band.aspect/ref.aspect));
    if(!band.letters || !ref.letters)return {base,total:base};
    let errors=0;
    for(let i=0;i<320;i++)errors+=band.letters[i]^ref.letters[reverse?319-i:i];
    return {base,total:.72*base+.28*errors/320};
  }
  // Timing rings have white lettering inside the fill. A white border,
  // highlight or a continuous stripe on a trail is not a timing word.
  function timingInk({mask,letters}){
    if(!letters)return false;
    let pixels=0,rows=0;
    for(let y=1;y<19;y++){
      let runs=0;
      for(let x=1;x<63;x++){
        const i=y*64+x;
        if(mask[i]!==2)continue;
        if(mask[i-1]!==2)runs++;
        let above=false,below=false;
        for(let j=i-64;j>=0;j-=64)if(mask[j]===1){above=true;break;}
        for(let j=i+64;j<mask.length;j+=64)if(mask[j]===1){below=true;break;}
        if(above && below)pixels++;
      }
      if(runs>=2)rows++;
    }
    return pixels>=14 && rows>=2;
  }
  function recognize(rgb,w,h,hidden=false,allowGold=true){
    // Geometry.banner is centred on the key at radius 1. Its two axes
    // have equal pixel scale even when the video itself is not square.
    // The rectangles overlap, but the eight endpoint sectors do not.
    const bands=components(rgb,w,h);
    for(const b of bands){
      b.lateral=(b.x/w-.5)*168/96;
      b.radial=1+(.5-b.y/h)*132/96;
      b.offset=Math.hypot(b.lateral,b.radial-1);
    }
    let direction=null;
    for(const band of bands.sort((a,b)=>a.offset-b.offset)){
      if(band.offset>.53 || band.radial>1.16 ||
         Math.abs(band.lateral)>band.radial*.41)continue;
      const position={radial:band.radial,lateral:band.lateral};
      if(band.color===6 || band.color===7){
        if(band.white<22 || band.white>300 || band.length<.25*w || !timingInk(band))continue;
        direction??={timing:band.color===6?'FAST':'LATE',score:.95,directionOnly:true,...position};
        continue;
      }
      if(hidden || (!allowGold && band.color<=2))continue;
      const candidates=[];
      for(const item of catalog){
        if(!item.refs?.length || item.refs[0].color!==band.color)continue;
        let error=Infinity,outline=Infinity;
        for(const ref of item.refs)for(const reverse of [false,true]){
          const {base,total}=distance(band,ref,reverse);
          error=Math.min(error,total);outline=Math.min(outline,base);
        }
        candidates.push({item,error,outline});
      }
      candidates.sort((a,b)=>a.error-b.error);
      const best=candidates[0];
      if(!best || best.error>.36)continue;
      const {grade,shape,timing}=best.item;
      const rival=candidates.find(c=>c.item.timing!==timing);
      // Distinguish FAST from LATE only when the whole ribbon and the
      // independently normalized word agree. A grade alone is still useful.
      const clear=!rival || (rival.error-best.error>.014 &&
        candidates.every(c=>c.item.timing===timing || c.outline>=best.outline));
      return {grade,shape,timing:clear?timing:undefined,score:best.error<.31 ? .97 : .9,...position};
    }
    return direction;
  }
  function register(item,rgb,w,h){
    const expected={'CRITICAL PERFECT':1,PERFECT:2,GREAT:3,GOOD:4,MISS:5};
    const ref=components(rgb,w,h).find(c=>c.color===expected[item.grade]);
    item.refs??=[];
    if(ref)item.refs.push(ref);
  }
  function load(item){
    return new Promise(resolve=>{
      const img=new Image();
      img.onload=()=>{
        item.image=img;
        const canvas=document.createElement('canvas');
        const ctx=canvas.getContext('2d',{willReadFrequently:true});
        try{
          for(const scale of [3,4,5,6,7,8]){
            const w=canvas.width=Math.round(img.width/scale),h=canvas.height=Math.round(img.height/scale);
            ctx.imageSmoothingQuality='high';
            ctx.fillStyle='#191924';ctx.fillRect(0,0,w,h);ctx.drawImage(img,0,0,w,h);
            const data=ctx.getImageData(0,0,w,h).data,rgb=new Uint8Array(w*h*3);
            for(let i=0,j=0;i<data.length;i++)if(i%4!==3)rgb[j++]=data[i];
            register(item,rgb,w,h);
          }
        }catch(error){
          console.warn('SLIDE 判定模板读取失败',item.file,error);
        }finally{resolve();}
      };
      img.onerror=()=>resolve();
      img.src=item.file;
    });
  }
  const end=note=>note.time+(note.duration||0);
  // The judgement is evaluated on entry to the last zone but its ribbon
  // appears one last-zone duration later. Compare video onset to chart end.
  // https://www.frkovo.cn/posts/maimai/maimaidx-algo/
  function endpointTarget(group,hit,onset){
    const candidates=[];
    for(const note of group){
      const delta=onset-end(note),dt=Math.abs(delta);
      const frames=(hit.timing==='FAST'?-delta:hit.timing==='LATE'?delta:dt)*60;
      // Allow ~3 frames for video sampling and clock alignment. Keep the
      // short centred window for captures with synchronous simulator art.
      let band=false;
      if(hit.grade==='GREAT')band=frames>=11 && frames<=29;
      else if(hit.grade==='GOOD')band=frames>=23 && frames<=39;
      else if(hit.grade==='MISS')band=frames>=33 && frames<=40;
      else if(hit.directionOnly)band=frames>=11 && frames<=39;
      if(!band && dt>.14)continue;
      if((hit.grade==='CRITICAL PERFECT' || hit.grade==='PERFECT') && !note.brk)continue;
      candidates.push({note,dt,band});
    }
    // A nearby centred hit and a delayed hit can be equally plausible.
    // Do not guess a key's branch based on which frame is processed last.
    if(candidates.length===1)return candidates[0].note;
    if(candidates.some(c=>c.band))return null;
    candidates.sort((a,b)=>a.dt-b.dt);
    return candidates.length && candidates[1].dt-candidates[0].dt>=.045?candidates[0].note:null;
  }
  // A blank only constrains the score solver after continuous coverage.
  function tracker(){
    const byKey=new Map(),blanks=new WeakSet(),claimed=new WeakSet();
    const inside=p=>p.x>=0 && p.y>=0 && p.x<=1 && p.y<=1;
    function scan(image,keys,notes,at,hidden,sample,canObserveBlank=true,allowGold){
      const events=[],hints=[],endpoints=[],active=new Set(),ribbons=new Set();
      const nearby=notes.filter(n=>n.type==='SLIDE' && Math.abs(end(n)-at)<=.78);
      for(const k of keys){
        const group=nearby.filter(n=>n.key===k.key);
        if(!group.length)continue;
        const close=group.filter(n=>Math.abs(end(n)-at)<=.18);
        const nearest=close.reduce((a,b)=>a && Math.abs(end(a)-at)<=Math.abs(end(b)-at)?a:b,null);
        const point={key:k.key,center:k.center,confirmed:false};
        if(nearest){
          point.at=end(nearest);point.confirmed=claimed.has(nearest);
          endpoints.push(point);
        }
        if(!k.pad && !inside(k.center) && !k.word.some(inside))continue;
        if(k.endpointBlocked){
          for(const note of group)blanks.delete(note);
          continue;
        }
        active.add(k.key);
        let state=byKey.get(k.key);
        if(state && state.last===at){
          if(state.ribbon)ribbons.add(k.key);
          continue;
        }
        if(!state || at<state.last || at-state.last>.105){
          state={since:at,count:0};byKey.set(k.key,state);
        }
        state.last=at;
        const gold=allowGold?allowGold(k.key,'slide'):!!nearest && close.every(n=>n.brk);
        const hit=recognize(sample(image,k.banner,168,132,k,3),168,132,hidden,gold);
        state.ribbon=!!hit;
        const covered=canObserveBlank && k.word.every(inside);
        if(!covered){
          state.since=at;
          for(const note of close)blanks.delete(note);
        }
        if(!hit){
          if(state.sent || state.count && at-state.seen>.065)state.count=0;
          if(covered && hidden && close.length===1 && (state.seen==null || state.seen<end(nearest)-.18) && !claimed.has(nearest)){
            const note=nearest;
            if(state.since<=end(note)-.03 && at>=end(note)+.10){
              blanks.add(note);hints.push({key:k.key,blank:true,brk:!!note.brk});
            }
          }
          continue;
        }
        ribbons.add(k.key);
        for(const note of close)blanks.delete(note);
        if(hit.score<.92){
          state.seen=at;
          if(!state.sent)state.count=0;
          continue;
        }
        const signature=[hit.grade,hit.timing].join('/');
        if(!state.count || state.signature!==signature || Math.hypot(hit.radial-state.radial,hit.lateral-state.lateral)>.12){
          Object.assign(state,{signature,onset:at,count:0,sent:false,score:hit.score,
            target:endpointTarget(group,hit,at)});
        }
        state.radial=hit.radial;state.lateral=hit.lateral;
        state.seen=at;state.count++;
        const item={...hit,key:k.key,onset:state.onset,score:Math.min(state.score,hit.score)};
        if(state.count<2)continue;
        const target=state.target;
        if(!target || !group.includes(target) || !state.sent && claimed.has(target))continue;
        if(!nearest)endpoints.push(point);
        point.at=end(target);point.confirmed=true;
        hints.push(item);
        if(state.sent)continue;
        state.sent=true;
        blanks.delete(target);
        claimed.add(target);
        events.push({...item,target});
      }
      for(const key of byKey.keys())if(!active.has(key))byKey.delete(key);
      return {events,hints,endpoints,ribbons};
    }
    return {scan,blank:note=>blanks.has(note)};
  }
  const ready=typeof Image==='undefined'?null:Promise.all(catalog.map(load));
  return {catalog,ready,variant,art,register,recognize,tracker};
})();
if(typeof module!=='undefined')module.exports=slideVerdict;
