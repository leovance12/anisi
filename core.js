// Core: features, CTC decode, word alignment. Works in browser and node.
export const TOKENS = ['<blk>','ء','ا','ب','ت','ث','ج','ح','خ','د','ذ','ر','ز','س','ش','ص','ض','ط','ظ','ع','غ','ف','ق','ك','ل','م','ن','ه','و','ي',' '];
const SHIFT=160, LEN=400, FFT=512, NB=80, SR=16000;
const mel=f=>1127*Math.log(1+f/700);
const banks=[], bankStart=new Int32Array(NB), bankEnd=new Int32Array(NB);
(()=>{
 const bins=FFT/2,width=SR/FFT,ml=mel(20),mh=mel(SR/2-400),d=(mh-ml)/(NB+1);
 for(let b=0;b<NB;b++){
  const l=ml+b*d,c=ml+(b+1)*d,r=ml+(b+2)*d,row=new Float32Array(bins);
  let s=bins,e=0;
  for(let i=0;i<bins;i++){
   const m=mel(width*i);
   if(m>l&&m<r){row[i]=m<=c?(m-l)/(c-l):(r-m)/(r-c);if(i<s)s=i;e=i+1;}
  }
  banks.push(row);bankStart[b]=s;bankEnd[b]=e;
 }
})();
const win=(()=>{const w=new Float32Array(LEN);for(let i=0;i<LEN;i++)w[i]=Math.pow(0.5-0.5*Math.cos(2*Math.PI*i/(LEN-1)),0.85);return w;})();
const bitRev=new Uint16Array(FFT);
(()=>{for(let i=0;i<FFT;i++){let x=i,r=0;for(let b=0;b<9;b++){r=(r<<1)|(x&1);x>>=1;}bitRev[i]=r;}})();
const twRe=[],twIm=[];
(()=>{for(let len=2;len<=FFT;len<<=1){const half=len>>1,ang=-2*Math.PI/len,cr=new Float32Array(half),ci=new Float32Array(half);for(let j=0;j<half;j++){cr[j]=Math.cos(ang*j);ci[j]=Math.sin(ang*j);}twRe[len]=cr;twIm[len]=ci;}})();

function fft512(re,im){
 for(let i=0;i<FFT;i++){const j=bitRev[i];if(i<j){const tr=re[i];re[i]=re[j];re[j]=tr;const ti=im[i];im[i]=im[j];im[j]=ti;}}
 for(let len=2;len<=FFT;len<<=1){
  const half=len>>1,wr=twRe[len],wi=twIm[len];
  for(let i=0;i<FFT;i+=len){
   for(let j=0;j<half;j++){
    const a=i+j,b=a+half,c=wr[j],s=wi[j];
    const tr=re[b]*c-im[b]*s,ti=re[b]*s+im[b]*c;
    re[b]=re[a]-tr;im[b]=im[a]-ti;re[a]+=tr;im[a]+=ti;
   }
  }
 }
}

const _fr=new Float32Array(LEN),_re=new Float32Array(FFT),_im=new Float32Array(FFT),_pw=new Float32Array(FFT/2);
export function fbank(w){
 const n=w.length,T=Math.floor((n+SHIFT/2)/SHIFT),out=new Float32Array(T*NB),eps=1.1920929e-7;
 for(let t=0;t<T;t++){
  const s=t*SHIFT+SHIFT/2-LEN/2;let mean=0;
  for(let i=0;i<LEN;i++){let k=s+i;if(k<0)k=-k-1;if(k>=n)k=2*n-1-k;if(k<0)k=0;else if(k>=n)k=n-1;_fr[i]=w[k];mean+=w[k];}
  mean/=LEN;for(let i=0;i<LEN;i++)_fr[i]-=mean;
  _re.fill(0);_im.fill(0);
  _re[0]=_fr[0]*(1-0.97)*win[0];
  for(let i=1;i<LEN;i++)_re[i]=(_fr[i]-0.97*_fr[i-1])*win[i];
  fft512(_re,_im);
  for(let i=0;i<FFT/2;i++)_pw[i]=_re[i]*_re[i]+_im[i]*_im[i];
  const base=t*NB;
  for(let b=0;b<NB;b++){
   let a=0;const row=banks[b],st=bankStart[b],en=bankEnd[b];
   for(let i=st;i<en;i++)a+=_pw[i]*row[i];
   out[base+b]=Math.log(a>eps?a:eps);
  }
 }
 return {data:out,T};
}

// run model: ort = onnxruntime module, sess = InferenceSession. returns per-frame log-probs [T,31]
export async function logprobs(ort,sess,wave){const {data,T}=fbank(wave);
 const o=await sess.run({x:new ort.Tensor('float32',data,[1,T,NB]),x_lens:new ort.Tensor('int64',BigInt64Array.from([BigInt(T)]),[1])});
 const lp=o.log_probs,L=lp.dims[1];return {lp:lp.data,T:L};}
export function greedy(lp,T,V=31){let prev=-1,s='',conf=[];for(let t=0;t<T;t++){let b=0,bv=-1e9;for(let v=0;v<V;v++){const x=lp[t*V+v];if(x>bv){bv=x;b=v;}}
 if(b!==prev&&b!==0){s+=TOKENS[b];conf.push(Math.exp(bv));}prev=b;}return {text:s.replace(/\s+/g,' ').trim(),conf};}
// ---- text normalisation (mirrors G1) ----
const MAP={'ٱ':'ا','أ':'ا','إ':'ا','آ':'ا','ى':'ي','ة':'ه','ؤ':'و','ئ':'ي','ء':'','ٰ':''};
const LET=new Set('ابتثجحخدذرزسشصضطظعغفقكلمنهوي');
export function norm(w){let o='';for(const c0 of w.normalize('NFC')){const c=MAP[c0]!==undefined?MAP[c0]:c0;if(LET.has(c))o+=c;}return o;}
export function words(ayahText){return ayahText.split(/\s+/).map(w=>({raw:w,key:norm(w)})).filter(w=>w.key);}
// ---- similarity ----
export function lev(a,b){const p=Array.from({length:b.length+1},(_,i)=>i);for(let i=1;i<=a.length;i++){let prev=p[0];p[0]=i;for(let j=1;j<=b.length;j++){const t=p[j];p[j]=Math.min(p[j]+1,p[j-1]+1,prev+(a[i-1]!==b[j-1]?1:0));prev=t;}}return p[b.length];}
export function bestSim(w,hyp,from,to){let best=0;from=Math.max(0,from);to=Math.min(hyp.length,to);
 for(let a=from;a<=to;a++)for(let L=Math.max(1,w.length-2);L<=w.length+2&&a+L<=hyp.length;L++){const d=lev(w,hyp.substr(a,L));const s=1-d/Math.max(w.length,L);if(s>best)best=s;}return best;}
export function classify(expWords,hyp,opt={}){const hi=opt.hi??0.86,lo=opt.lo??0.5,win=opt.win??6;
 const total=expWords.reduce((a,w)=>a+w.key.length+1,0);let off=0;const out=[];
 for(const w of expWords){const c=Math.round(off*hyp.length/total);off+=w.key.length+1;
  const s=bestSim(w.key,hyp,c-win-w.key.length,c+win+w.key.length);
  out.push({score:s,state:s>=hi?'ok':(s>=lo?'repeat':'mark')});}return out;}
export function align(expWords,hypRaw,opt={}){const hi=opt.hi??0.8,lo=opt.lo??0.5,hiLong=opt.hiLong??hi,longLen=opt.longLen??6,minHyp=opt.minHyp??0;const hyp=hypRaw.replace(/ /g,'');
 const exp=[],wid=[],wstart=[];expWords.forEach((w,i)=>{wstart[i]=exp.length;for(const c of w.key){exp.push(c);wid.push(i);}});
 const n=exp.length,m=hyp.length,B=65536,D=Array.from({length:n+1},()=>new Int32Array(m+1));
 // cost = edits*65536 - matches: minimal edit distance first, then as many exactly matched letters as possible (so one dropped or added letter cannot shift the alignment of its neighbours)
 for(let j=1;j<=m;j++)D[0][j]=j*B;for(let i=1;i<=n;i++){D[i][0]=i*B;for(let j=1;j<=m;j++){const eq=exp[i-1]===hyp[j-1];D[i][j]=Math.min(D[i-1][j]+B,D[i][j-1]+B,D[i-1][j-1]+(eq?-1:B));}}
 let bi=0,bv=1e12;for(let i=0;i<=n;i++){const v=D[i][m];if(v<bv){bv=v;bi=i;}}
 const match=new Uint8Array(n);let i=bi,j=m,matched=0;
 while(i>0&&j>0){const d=D[i][j],eq=exp[i-1]===hyp[j-1];
  if(eq&&d===D[i-1][j-1]-1){match[i-1]=1;matched++;i--;j--;}
  else if(d===D[i-1][j]+B)i--;else if(d===D[i][j-1]+B)j--;else{i--;j--;}}
 const cnt=expWords.map(()=>0),len=expWords.map(w=>w.key.length);for(let k=0;k<bi;k++)cnt[wid[k]]+=match[k];
 // noise guard: if almost none of what was heard fits the words expected next, the chunk is not a reading of them (breath, echo, a repeat of something already done)
 const noise=m>0&&matched/m<minHyp;
 const out=expWords.map((w,k)=>{
  const inSpan=!noise&&bi>=wstart[k]+Math.max(1,len[k]-1)&&cnt[k]>0;const s=inSpan?cnt[k]/len[k]:0;
  const need=len[k]>=longLen?hiLong:hi;
  return {score:s,covered:inSpan,state:!inSpan?'pending':(s>=need?'ok':(s>=lo?'repeat':'mark'))};});
 // the last word of a chunk sits next to a pause and its FINAL letter is the one the model most often hears wrong (e.g. ريب heard as ريد): accept exactly that one error, for words of 3+ letters
 const edge=opt.edge??false;let lastK=-1;out.forEach((o,k)=>{if(o.covered)lastK=k;});
 if(edge&&lastK>=0&&out[lastK].state==='repeat'&&len[lastK]>=3&&cnt[lastK]===len[lastK]-1&&!match[wstart[lastK]+len[lastK]-1])out[lastK].state='ok';
 // a word of 3+ letters that was never heard, with later words heard after it, was skipped (a reciter mixing two similar verses): ask for it again and credit nothing after it, so the app never completes a verse the reciter did not say. Short words (1-2 letters) are often dropped by the model on clean audio, so they stay tolerated.
 if(!noise){let lastC=-1;out.forEach((o,k)=>{if(o.covered)lastC=k;});
  for(let k=0;k<lastC;k++){if(!out[k].covered&&len[k]>=3){out[k]={score:0,covered:true,state:'repeat',skipped:true};for(let q=k+1;q<out.length;q++)out[q]={score:0,covered:false,state:'pending'};break;}}}
 out.noise=noise;out.matched=matched;return out;}
