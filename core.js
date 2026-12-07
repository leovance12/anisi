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
export function greedy(lp,T,V=31){let prev=-1,s='',conf=[],frames=[];for(let t=0;t<T;t++){let b=0,bv=-1e9;for(let v=0;v<V;v++){const x=lp[t*V+v];if(x>bv){bv=x;b=v;}}
 if(b!==prev&&b!==0){s+=TOKENS[b];conf.push(Math.exp(bv));frames.push(t);}prev=b;}return {text:s.replace(/\s+/g,' ').trim(),conf,raw:s,frames};}
// Drops the letters at the END of a transcript that the model emitted over silence. Trained on recitations, the model
// can "complete" a verse it knows (صراط الذين أنعمت عليهم -> ...غير المغضوب عليهم) over the pause that follows: those
// letters sit on frames with no voice near them. A letter is kept when a voiced frame lies within `slack` frames of it
// (CTC peaks can trail the sound by a few frames). Only the tail is trimmed, so a soft word mid-chunk is never lost.
// g: greedy() result, wave: the 16 kHz samples, T: model frames, thr: RMS voice threshold.
export function dropSilentTail(g,wave,T,thr,slack=5){if(!g.frames||!g.frames.length||!thr||!T)return g.text;
 const hop=wave.length/T,v=new Uint8Array(T);
 for(let t=0;t<T;t++){const a=Math.floor(t*hop),b=Math.min(wave.length,Math.floor((t+1)*hop));let e=0;for(let i=a;i<b;i++)e+=wave[i]*wave[i];v[t]=b>a&&Math.sqrt(e/(b-a))>thr?1:0;}
 const near=(t)=>{for(let k=Math.max(0,t-slack);k<=Math.min(T-1,t+slack);k++)if(v[k])return true;return false;};
 let n=g.frames.length;while(n>0&&(g.raw[n-1]===' '||!near(g.frames[n-1])))n--;
 if(n===g.frames.length)return g.text;
 return g.raw.slice(0,n).replace(/\s+/g,' ').trim();}
// ---- text normalisation (mirrors G1) ----
// ے (yeh barree) is how the KFGQPC Qalun text writes a final ya (فِے، الذِے، شَےْء): it is a ya, not something to drop
const MAP={'ٱ':'ا','أ':'ا','إ':'ا','آ':'ا','ى':'ي','ے':'ي','ة':'ه','ؤ':'و','ئ':'ي','ء':'','ٰ':''};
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
// Letters-only alignment of what was heard (hypRaw) against the expected words.
// opt.ctx: how many leading words of expWords were already recited. Reciters often restart a few words back
// ("rabt"); those words may be heard again at no cost, and results are returned only for the words after them.
export function align(expWords,hypRaw,opt={}){const hi=opt.hi??0.8,lo=opt.lo??0.5,hiLong=opt.hiLong??hi,longLen=opt.longLen??6,minHyp=opt.minHyp??0,ctxW=Math.max(0,Math.min(opt.ctx??0,expWords.length));const hyp=hypRaw.replace(/ /g,'');
 const exp=[],wid=[],wstart=[];expWords.forEach((w,i)=>{wstart[i]=exp.length;for(const c of w.key){exp.push(c);wid.push(i);}});
 const ctxL=ctxW<expWords.length?wstart[ctxW]:exp.length;
 const n=exp.length,m=hyp.length,B=65536,D=Array.from({length:n+1},()=>new Int32Array(m+1));
 // cost = edits*65536 - matches: minimal edit distance first, then as many exactly matched letters as possible (so one dropped or added letter cannot shift the alignment of its neighbours).
 // Starting anywhere inside the context words is free, so a repeat of the last words never counts as an insertion.
 for(let j=1;j<=m;j++)D[0][j]=j*B;for(let i=1;i<=n;i++){D[i][0]=i<=ctxL?0:(i-ctxL)*B;for(let j=1;j<=m;j++){const eq=exp[i-1]===hyp[j-1];D[i][j]=Math.min(D[i-1][j]+B,D[i][j-1]+B,D[i-1][j-1]+(eq?-1:B));}}
 let bi=0,bv=1e12;for(let i=0;i<=n;i++){const v=D[i][m];if(v<bv){bv=v;bi=i;}}
 const match=new Uint8Array(n),hj0=new Int32Array(n).fill(-1);let i=bi,j=m,matched=0;
 while(i>0&&j>0){const d=D[i][j],eq=exp[i-1]===hyp[j-1];
  if(eq&&d===D[i-1][j-1]-1){match[i-1]=1;hj0[i-1]=j-1;matched++;i--;j--;}
  else if(d===D[i-1][j]+B)i--;else if(d===D[i][j-1]+B)j--;else if(d===D[i-1][j-1]+B){hj0[i-1]=j-1;i--;j--;}else break;}
 const N=expWords.length,cnt=new Array(N).fill(0),len=expWords.map(w=>w.key.length);for(let k=0;k<bi;k++)cnt[wid[k]]+=match[k];
 // what was heard for each word: the span of the transcript aligned to its letters
 const heard=expWords.map((w,k)=>{let a=-1,b=-1;for(let q=wstart[k];q<wstart[k]+len[k];q++)if(hj0[q]>=0){if(a<0)a=hj0[q];b=hj0[q];}return a<0?'':hyp.slice(a,b+1);});
 // noise guard: if almost none of what was heard fits the words expected next, the chunk is not a reading of them (breath, echo, a repeat of something already done)
 const noise=m>0&&matched/m<minHyp;
 let out=expWords.map((w,k)=>{
  const inSpan=!noise&&bi>=wstart[k]+Math.max(1,len[k]-1)&&cnt[k]>0;const s=inSpan?cnt[k]/len[k]:0;
  const hits=Array.from(match.subarray(wstart[k],wstart[k]+len[k]));
  // long words may keep one misheard letter, but never in the last two letters: that is where case endings live (العالمين / العالمون),
  // and never a leading و or ف: an added or dropped conjunction is the typical difference between similar verses (ويقيمون / يقيمون)
  const tail=hits.length<2||(hits[hits.length-1]&&hits[hits.length-2]);
  const head=hits[0]||!(w.key[0]==='و'||w.key[0]==='ف');
  const need=len[k]>=longLen&&tail&&head?hiLong:hi;
  return {score:s,covered:inSpan,hits,heard:inSpan?heard[k]:'',state:!inSpan?'pending':(s>=need?'ok':(s>=lo?'repeat':'mark'))};});
 // the last word of a chunk sits next to a pause and its FINAL letter is the one the model most often hears wrong (e.g. ريب heard as ريد): accept exactly that one error, for words of 3+ letters
 const edge=opt.edge??false;let lastK=-1;out.forEach((o,k)=>{if(o.covered)lastK=k;});
 if(edge&&lastK>=ctxW&&out[lastK].state==='repeat'&&len[lastK]>=3&&cnt[lastK]===len[lastK]-1&&!match[wstart[lastK]+len[lastK]-1]){out[lastK].state='ok';out[lastK].edge=true;}
 // a word of 3+ letters that was never heard, with later words heard after it, was skipped (a reciter mixing two similar verses): ask for it again and credit nothing after it, so the app never completes a verse the reciter did not say. Short words (1-2 letters) are often dropped by the model on clean audio, so they stay tolerated.
 if(!noise){let lastC=-1;out.forEach((o,k)=>{if(o.covered)lastC=k;});
  for(let k=ctxW;k<lastC;k++){if(!out[k].covered&&len[k]>=3){out[k]={score:0,covered:true,hits:new Array(len[k]).fill(0),heard:'',state:'repeat',skipped:true};for(let q=k+1;q<out.length;q++)out[q]={score:0,covered:false,hits:[],heard:'',state:'pending'};break;}}}
 for(const o of out)if(o.covered&&o.state!=='ok'&&!o.skipped)o.kind=o.heard?'wrong':'unclear';
 out=out.slice(ctxW);
 out.noise=noise;out.matched=matched;out.ctxOnly=!noise&&matched>0&&bi<=ctxL;return out;}

// Splits a word as written (with its marks) into visual pieces, each tied to the index of its letter in norm(word),
// or -1 for pieces that norm() drops (hamza, dagger alif). Used to colour the letters that were not heard.
export function letterParts(raw){const parts=[];let k=0;
 for(const c0 of raw.normalize('NFC')){const c=MAP[c0]!==undefined?MAP[c0]:c0;
  if(/\p{M}/u.test(c0)&&parts.length){parts[parts.length-1].t+=c0;continue;} // harakat, shadda, dagger alif stay on their letter
  parts.push({t:c0,k:LET.has(c)?k++:-1});}
 return parts;}

// How well a transcript fits somewhere inside a text (both as letters; spaces ignored): 1 = every heard letter
// matches a stretch of the text, 0 = nothing does. The text may start and end anywhere, the transcript may not.
// Used to tell which of several similar verses (mutashabihat) the reciter actually read.
export function fit(text,hypRaw){const t=text.replace(/ /g,''),h=hypRaw.replace(/ /g,''),n=t.length,m=h.length;if(!m)return 0;if(!n)return 0;
 let prev=new Int32Array(m+1),cur=new Int32Array(m+1);for(let j=0;j<=m;j++)prev[j]=j;let best=prev[m];
 for(let i=1;i<=n;i++){cur[0]=0;for(let j=1;j<=m;j++)cur[j]=Math.min(prev[j]+1,cur[j-1]+1,prev[j-1]+(t[i-1]===h[j-1]?0:1));if(cur[m]<best)best=cur[m];const x=prev;prev=cur;cur=x;}
 return Math.max(0,1-best/m);}

// Among similar passages, the one the transcript fits clearly better than the expected text, or null.
// expected: letters expected next; others: [{ref, text}] with text as letters. margin and floor keep it conservative,
// so a reciter is only told "you moved to another verse" when the evidence is plain.
export function driftTo(expected,others,hyp,opt={}){const floor=opt.floor??0.8,margin=opt.margin??0.15,minLen=opt.minLen??8;
 const h=hyp.replace(/ /g,'');if(h.length<minLen)return null;
 const e=fit(expected,h);let best=null;
 for(const o of others){const f=fit(o.text,h);if(f>=floor&&f-e>=margin&&(!best||f>best.fit))best={...o,fit:f,expFit:e};}
 return best;}
