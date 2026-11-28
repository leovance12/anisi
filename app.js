import * as ort from './11-ort.wasm.min.mjs';
import {logprobs,greedy,words,align} from './core.js';
ort.env.wasm.wasmPaths={mjs:new URL('./9-ort-wasm-simd-threaded.mjs',import.meta.url).href,wasm:new URL('./10-ort-wasm-simd-threaded.wasm',import.meta.url).href};ort.env.wasm.numThreads=1;
const $=id=>document.getElementById(id);
const HI=0.99,LO=0.25,WINDOW=30; // thresholds tuned on Husary Qalun, see report
let READY=false,HIDE=true,logged=0,sessT0=0,errW=-1,SC=null,VK=[],OFF=null,sess,texts={},W=[],VS=[],FV=0,MS=new Set(),cursor=0,state=[],ctx,stream,proc,listening=false;
const NAMES=['الفاتحة','البقرة','آل عمران','النساء','المائدة','الأنعام','الأعراف','الأنفال','التوبة','يونس','هود','يوسف','الرعد','إبراهيم','الحجر','النحل','الإسراء','الكهف','مريم','طه','الأنبياء','الحج','المؤمنون','النور','الفرقان','الشعراء','النمل','القصص','العنكبوت','الروم','لقمان','السجدة','الأحزاب','سبأ','فاطر','يس','الصافات','ص','الزمر','غافر','فصلت','الشورى','الزخرف','الدخان','الجاثية','الأحقاف','محمد','الفتح','الحجرات','ق','الذاريات','الطور','النجم','القمر','الرحمن','الواقعة','الحديد','المجادلة','الحشر','الممتحنة','الصف','الجمعة','المنافقون','التغابن','الطلاق','التحريم','الملك','القلم','الحاقة','المعارج','نوح','الجن','المزمل','المدثر','القيامة','الإنسان','المرسلات','النبأ','النازعات','عبس','التكوير','الانفطار','المطففين','الانشقاق','البروج','الطارق','الأعلى','الغاشية','الفجر','البلد','الشمس','الليل','الضحى','الشرح','التين','العلق','القدر','البينة','الزلزلة','العاديات','القارعة','التكاثر','العصر','الهمزة','الفيل','قريش','الماعون','الكوثر','الكافرون','النصر','المسد','الإخلاص','الفلق','الناس'];
NAMES.forEach((n,i)=>{const o=document.createElement('option');o.value=i+1;o.textContent=(i+1)+' - '+n;$('sura').appendChild(o);});
$('sura').value=1;
const verdicts=JSON.parse(localStorage.getItem('verdicts')||'[]');const upd=()=>$('count').textContent=verdicts.length+' حكما محفوظا';upd();
function setStatus(t){$('status').textContent=t;}
async function init(){const parts=[];for(const n of ['7-model.part00','8-model.part01']){const r=await fetch(n);if(!r.ok)throw new Error('model '+n);parts.push(new Uint8Array(await r.arrayBuffer()));}
 const model=new Uint8Array(parts.reduce((a,p)=>a+p.length,0));let o=0;parts.forEach(p=>{model.set(p,o);o+=p.length;});
 sess=await ort.InferenceSession.create(model,{executionProviders:['wasm']});
 for(const r of['qal','haf'])texts[r]=await (await fetch({qal:'5-qal.json',haf:'6-haf.json'}[r])).json();try{SC=await (await fetch('scopes_qal.json')).json();}catch(e){SC=null;}fillUnits();READY=true;$('start').disabled=false;setStatus('جاهز. اضغط الميكروفون وابدأ القراءة.');applyRiwaya();restoreLast();}
function resetRange(){const n=texts[$('riwaya').value][$('sura').value].length;$('from').value=1;$('to').value=n;$('from').max=n;$('to').max=n;}
function clampRange(){const n=texts[$('riwaya').value][$('sura').value].length;let f=Math.min(n,Math.max(1,+$('from').value||1)),t=Math.min(n,Math.max(f,+$('to').value||n));$('from').value=f;$('to').value=t;}
function offs(){if(OFF)return OFF;OFF=[0];for(let k=1;k<=114;k++)OFF[k]=OFF[k-1]+texts.qal[k].length;return OFF;}
function loc(id){const o=offs();let lo=1,hi=114;while(lo<hi){const m=(lo+hi+1)>>1;if(o[m-1]<id)lo=m;else hi=m-1;}return [lo,id-o[lo-1]];}
function scopeMode(){return $('riwaya').value==='qal'&&SC?$('scope').value:'custom';}
function fillUnits(){const m=$('scope').value,u=$('unit');u.innerHTML='';const lab={thumn:'الثمن',rub:'الربع',hizb:'الحزب'}[m];if(!lab||!SC){u.style.display='none';}else{u.style.display='';SC[m].forEach((id,k)=>{const [s,a]=loc(id);const o=document.createElement('option');o.value=k;o.textContent=lab+' '+(k+1)+' - '+NAMES[s-1]+' '+a;u.appendChild(o);});}
 const free=m==='custom'||!SC||$('riwaya').value!=='qal';$('sura').disabled=!(free||m==='sura');$('from').disabled=!free;$('to').disabled=!free;scSync();}
function load(){const r=$('riwaya').value,m=scopeMode();MS=new Set();W=[];VS=[];VK=[];
 if(m==='thumn'||m==='rub'||m==='hizb'){const k=+$('unit').value,a=SC[m][k],e=(SC[m][k+1]||SC.end+1)-1;for(let id=a;id<=e;id++){const [s,v]=loc(id);VK.push(s+':'+v);VS.push(W.length);W.push(...words(texts.qal[s][v-1]));}FV=0;}
 else{const s=$('sura').value,ay=texts[r][s];if(m==='sura'){$('from').value=1;$('to').value=ay.length;}const f=Math.max(1,+$('from').value)-1,t=Math.min(ay.length,+$('to').value);FV=f;ay.slice(f,t).forEach((a,q)=>{VK.push(s+':'+(f+1+q));VS.push(W.length);W.push(...words(a));});}
 state=W.map(()=>'hidden');cursor=0;logged=0;render();showErr(-1);saveLast();updRec();homeRefresh();}
let built=-1,SP=[];
function verseOf(i){let j=0;for(let k=0;k<VS.length;k++)if(VS[k]<=i)j=k;return j;}
function cls(i){return 'w '+((state[i]==='hidden'&&!HIDE)?'show':state[i]);}
function render(){const box=$('text');
 if(built===W){W.forEach((w,i)=>{const e=SP[i];e.className=cls(i);e.textContent=state[i]==='repeat'?w.raw+' ؟':w.raw;});return;}
 built=W;SP=[];box.innerHTML='';let card=null;
 W.forEach((w,i)=>{const vk=VS.indexOf(i);if(vk>=0){const p=VK[vk].split(':');if(vk===0||p[1]==='1'){const h=document.createElement('div');h.className='sn';h.textContent='سورة '+NAMES[+p[0]-1];box.appendChild(h);}card=document.createElement('div');card.className='vc';const n=document.createElement('span');n.className='vn';n.textContent=p[1];card.appendChild(n);box.appendChild(card);}
  const e=document.createElement('span');e.className=cls(i);e.textContent=state[i]==='repeat'?w.raw+' ؟':w.raw;e.onclick=()=>openVerdict(i);SP.push(e);card.appendChild(e);});}
function scrollCur(){const e=SP[Math.min(cursor,SP.length-1)];if(e&&e.scrollIntoView)e.scrollIntoView({block:'center',behavior:'smooth'});}
function showErr(p){errW=p;const b=$('errbar');if(p<0||!W[p]){b.style.display='none';return;}$('err-t').textContent='كلمة «'+W[p].raw+'» تحتاج مراجعة. أعد الآية.';b.style.display='flex';}
function resetVerse(v){const f=VS[v],t=VS[v+1]??W.length;for(let k=f;k<t;k++)state[k]='hidden';return f;}
async function handle(wave){setStatus('جارٍ التحليل…');const {lp,T}=await logprobs(ort,sess,wave);const hyp=greedy(lp,T).text;
 const span=W.slice(cursor,cursor+WINDOW);if(!span.length)return;const res=align(span,hyp,{hi:HI,lo:LO});
 let firstRepeat=-1,lastCovered=-1,prob=-1;
 res.forEach((r,k)=>{if(r.state==='pending')return;lastCovered=k;const i=cursor+k;
   if(r.state==='ok')state[i]='ok';else if(r.state==='repeat'){state[i]='repeat';if(prob<0)prob=i;if(firstRepeat<0)firstRepeat=k;}else{state[i]='mark';if(prob<0)prob=i;logMiss(i);if($('vib').checked)buzz(150);}});
 if(lastCovered>=0)cursor+= (firstRepeat>=0?firstRepeat:lastCovered+1);
 render();setStatus(firstRepeat>=0?'لم أتأكد من بعض الكلمات: أعد قراءتها.':'أحسنت. تابع.');window.__lastHyp=hyp;
 showErr(prob);scrollCur();
 if(cursor>=W.length&&listening)stopMic();}
// --- microphone with simple pause-based segmentation ---
async function startMic(){stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:false,noiseSuppression:false,channelCount:1}});
 ctx=new AudioContext();const src=ctx.createMediaStreamSource(stream);proc=ctx.createScriptProcessor(4096,1,1);
 let buf=[],silent=0,voiced=false;const rate=ctx.sampleRate;
 proc.onaudioprocess=e=>{const x=e.inputBuffer.getChannelData(0);let en=0;for(let i=0;i<x.length;i++)en+=x[i]*x[i];en=Math.sqrt(en/x.length);
  if(en>0.012){voiced=true;silent=0;}else silent+=x.length/rate;if(voiced)buf.push(new Float32Array(x));
  const dur=buf.length*4096/rate;if(voiced&&((silent>0.7&&dur>1)||dur>18)){const all=new Float32Array(buf.length*4096);buf.forEach((b,i)=>all.set(b,i*4096));buf=[];voiced=false;silent=0;handle(resample(all,rate));}};
 src.connect(proc);proc.connect(ctx.destination);listening=true;sessT0=Date.now();$('start').classList.add('rec');$('micwrap').classList.add('live');setStatus('أستمع… اقرأ.');}
function stopMic(){proc&&proc.disconnect();stream&&stream.getTracks().forEach(t=>t.stop());ctx&&ctx.close();listening=false;$('start').classList.remove('rec');$('micwrap').classList.remove('live');setStatus('متوقف.');summarize();}
function resample(x,from){if(from===16000)return x;const r=from/16000,n=Math.floor(x.length/r),o=new Float32Array(n);for(let i=0;i<n;i++){const p=i*r,a=Math.floor(p),f=p-a;o[i]=x[a]*(1-f)+(x[a+1]??x[a])*f;}return o;}
$('start').onclick=()=>listening?stopMic():startMic();
$('reset').onclick=load;$('skip').onclick=()=>{if(cursor<W.length){state[cursor]='mark';cursor++;render();}};
$('scope').onchange=()=>{fillUnits();resetRange();load();};$('unit').onchange=load;$('riwaya').onchange=()=>{if($('riwaya').value!=='qal')$('scope').value='custom';fillUnits();resetRange();load();};$('sura').onchange=()=>{resetRange();load();};['from','to'].forEach(id=>$(id).onchange=()=>{clampRange();load();});
$('file').onchange=async e=>{const f=e.target.files[0];if(!f)return;const ac=new AudioContext();const ab=await ac.decodeAudioData(await f.arrayBuffer());
 const ch=ab.getChannelData(0);const w=resample(ch,ab.sampleRate);let i=0;while(i<w.length){let j=Math.min(w.length,i+16000*14);if(j<w.length){let best=1e9,bk=j;for(let k=j;k<Math.min(w.length-1600,j+16000*5);k+=800){let e=0;for(let q=k;q<k+1600;q++)e+=Math.abs(w[q]);if(e<best){best=e;bk=k+800;}}j=bk;}await handle(w.subarray(i,j));i=j;}};
let cur=-1;function openVerdict(i){cur=i;$('vword').textContent=W[i].raw+'  ('+state[i]+')';$('verdict').style.display='block';}
$('verdict').onclick=e=>{const v=e.target.dataset&&e.target.dataset.v;if(!v)return;if(v!=='close'&&cur>=0){verdicts.push({t:Date.now(),riwaya:$('riwaya').value,sura:+$('sura').value,word_index:cur,word:W[cur].raw,shown_state:state[cur],muqri_verdict:v});localStorage.setItem('verdicts',JSON.stringify(verdicts));upd();}$('verdict').style.display='none';};
$('export').onclick=()=>{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(verdicts,null,1)],{type:'application/json'}));a.download='verdicts.json';a.click();};
window.__ready=init().catch(e=>setStatus('خطأ: '+(e&&e.message||e)));

function logMiss(i){let j=0;for(let k=0;k<VS.length;k++)if(VS[k]<=i)j=k;const key=VK[j];if(MS.has(key))return;MS.add(key);try{const m=JSON.parse(localStorage.getItem('anisi_mistakes')||'{}');m[key]=(m[key]||0)+1;localStorage.setItem('anisi_mistakes',JSON.stringify(m));}catch(e){}}

// ===== app shell =====
function buzz(ms){try{if(window.AnisiNative&&window.AnisiNative.vibrate){window.AnisiNative.vibrate(ms);return true;}if(navigator.vibrate)return navigator.vibrate(ms);}catch(e){}return false;}
$('vib-test').onclick=()=>{const ok=buzz(300);$('vib-msg').textContent=ok?'تم إرسال اهتزاز. إن لم تحس به تأكد أن اهتزاز اللمس مفعّل في هاتفك.':'هذا الجهاز أو المتصفح لا يدعم الاهتزاز من الصفحة. جرّب تطبيق أنيسي (APK) على أندرويد.';};
function scSync(){const m=$('scope').value,q=$('riwaya').value==='qal';document.querySelectorAll('#sc-seg button').forEach(b=>{const u=['hizb','rub','thumn'].includes(b.dataset.s);b.style.display=(u&&!q)?'none':'';b.classList.toggle('on',b.dataset.s===m);});
 const unit=['hizb','rub','thumn'].includes(m)&&q;$('g-sura').style.display=unit?'none':'';$('g-ay').style.display=(unit||m==='sura')?'none':'';}
document.querySelectorAll('#sc-seg button').forEach(b=>b.onclick=()=>{$('scope').value=b.dataset.s;$('scope').dispatchEvent(new Event('change'));});
function ls(k,d){try{const v=JSON.parse(localStorage.getItem(k));return v==null?d:v;}catch(e){return d;}}
function setls(k,v){try{localStorage.setItem(k,JSON.stringify(v));}catch(e){}}
const RN={haf:'حفص عن عاصم',qal:'قالون عن نافع'};
function localDay(d){const t=d||new Date();return new Date(t.getTime()-t.getTimezoneOffset()*60000).toISOString().slice(0,10);}
function scopeLabel(){const m=scopeMode(),r=$('riwaya').value;if(m==='thumn'||m==='rub'||m==='hizb'){const o=$('unit').selectedOptions[0];return o?o.textContent.split(' - ')[0]+' ('+o.textContent.split(' - ')[1]+')':'';}
 const n=NAMES[+$('sura').value-1];if(m==='sura')return 'سورة '+n;return 'سورة '+n+' · الآيات '+$('from').value+' - '+$('to').value;}
function updRec(){if(!$('r-title'))return;$('r-title').textContent=scopeLabel();$('r-sub').textContent=RN[$('riwaya').value]||'';}
function saveLast(){if(!READY)return;setls('anisi_last',{scope:$('scope').value,unit:$('unit').value,sura:+$('sura').value,from:+$('from').value,to:+$('to').value});}
function restoreLast(){const L=ls('anisi_last',null);
 if(L&&(L.scope==='custom'||L.scope==='sura'||$('riwaya').value==='qal')){$('scope').value=L.scope;fillUnits();if(L.scope==='thumn'||L.scope==='rub'||L.scope==='hizb')$('unit').value=L.unit;$('sura').value=L.sura||1;resetRange();if(L.scope==='custom'){$('from').value=L.from;$('to').value=L.to;clampRange();}}
 else{$('scope').value='custom';fillUnits();$('sura').value=1;resetRange();}
 load();}
function applyRiwaya(){const r=ls('anisi_riw',null);HIDE=ls('anisi_hide',true);$('s-hide').checked=HIDE;$('vib').checked=ls('anisi_vib',false);
 if(r==='haf'||r==='qal'){$('riwaya').value=r;}else{$('picker').classList.add('on');}segSync();}
function segSync(){document.querySelectorAll('#s-riw button').forEach(b=>b.classList.toggle('on',b.dataset.r===$('riwaya').value));document.querySelectorAll('#picker .opt').forEach(b=>b.classList.toggle('on',b.dataset.r===$('riwaya').value));}
function setRiwaya(r){$('riwaya').value=r;setls('anisi_riw',r);segSync();if(READY){fillUnits();restoreLastSafe();}}
function restoreLastSafe(){if($('riwaya').value!=='qal')$('scope').value='custom';fillUnits();$('sura').value=$('sura').value||1;resetRange();load();}
document.querySelectorAll('#s-riw button').forEach(b=>b.onclick=()=>setRiwaya(b.dataset.r));
document.querySelectorAll('#picker .opt').forEach(b=>b.onclick=()=>{$('riwaya').value=b.dataset.r;segSync();});
$('pk-go').onclick=()=>{setRiwaya($('riwaya').value);$('picker').classList.remove('on');};
$('s-hide').onchange=()=>{HIDE=$('s-hide').checked;setls('anisi_hide',HIDE);built=-1;render();};
$('vib').addEventListener('change',()=>setls('anisi_vib',$('vib').checked));
function show(v){document.querySelectorAll('.view').forEach(e=>e.classList.toggle('on',e.id==='v-'+v));const nv=v==='read'?'lib':v;document.querySelectorAll('#nav button').forEach(b=>b.classList.toggle('on',b.dataset.v===nv));scrollTo(0,0);if(v==='home')homeRefresh();}
document.querySelectorAll('#nav button').forEach(b=>b.onclick=()=>show(b.dataset.v));
$('r-change').onclick=()=>$('sheet').classList.add('on');
$('sh-ok').onclick=()=>$('sheet').classList.remove('on');
$('sheet').onclick=e=>{if(e.target===$('sheet'))$('sheet').classList.remove('on');};
$('err-b').onclick=()=>{if(errW<0)return;const v=verseOf(errW);cursor=resetVerse(v);render();showErr(-1);scrollCur();setStatus('أعد الآية.');};
// summary
let revWords=[];
function summarize(){let okC=0,rv=[];state.forEach((x,i)=>{if(x==='ok')okC++;else if(x==='mark'||x==='repeat')rv.push(i);});
 if(okC+rv.length===0)return;
 const sess=ls('anisi_sessions',[]);const add=okC-logged;if(add>0){sess.push({d:localDay(),ok:add});setls('anisi_sessions',sess.slice(-400));logged=okC;}
 revWords=rv;const sec=Math.round((Date.now()-sessT0)/1000);
 $('sm-sub').textContent=scopeLabel();$('sm-ok').textContent=okC+' من '+W.length;$('sm-rv').textContent=rv.length;$('sm-t').textContent=Math.floor(sec/60)+':'+String(sec%60).padStart(2,'0');
 $('sm-words').textContent=rv.slice(0,8).map(i=>W[i].raw).join('  ');$('sm-rev').style.display=rv.length?'block':'none';
 $('summary').classList.add('on');homeRefresh();}
$('sm-close').onclick=()=>$('summary').classList.remove('on');
$('sm-rev').onclick=()=>{if(!revWords.length)return;const vs=[...new Set(revWords.map(verseOf))].sort((a,b)=>a-b);let first=null;vs.forEach(v=>{const f=resetVerse(v);if(first==null)first=f;});cursor=first;render();showErr(-1);$('summary').classList.remove('on');scrollCur();setStatus('راجع الآيات المعلّمة.');};
// home
function streak(){const days=new Set(ls('anisi_sessions',[]).map(x=>x.d));let n=0;const d=new Date();if(!days.has(localDay(d)))d.setDate(d.getDate()-1);while(days.has(localDay(d))){n++;d.setDate(d.getDate()-1);}return n;}
function homeRefresh(){if(!$('h-title'))return;
 $('h-title').textContent=scopeLabel()||'سورة الفاتحة';$('h-sub').textContent=RN[$('riwaya').value]||'';
 const td=localDay(),ok=ls('anisi_sessions',[]).filter(x=>x.d===td).reduce((a,x)=>a+x.ok,0),tot=Math.max(W.length,1);
 $('h-bar').style.width=Math.min(100,Math.round(ok*100/tot))+'%';$('h-prog').textContent='قرأت اليوم '+ok+' كلمة صحيحة';
 $('h-streak').textContent=streak();
 let mem=0;for(const r of ls('anisi_mem',[]))mem+=Math.max(0,(r.to||0)-(r.from||0)+1);$('h-mem').textContent=mem;
 const m=ls('anisi_mistakes',{}),list=Object.entries(m).sort((a,b)=>b[1]-a[1]).slice(0,4),box=$('h-rev');box.innerHTML='';
 if(!list.length){box.innerHTML='<div class="card sub">لا توجد آيات للمراجعة بعد. الآيات التي تتعثر فيها تظهر هنا.</div>';return;}
 list.forEach(([k,c])=>{const [su,a]=k.split(':');const b=document.createElement('button');b.className='row';b.innerHTML='<span class="ic">↻</span><span><b>سورة '+NAMES[+su-1]+' · آية '+a+'</b><span class="s">تعثّرت فيها '+c+' مرة</span></span><span class="ch">‹</span>';b.onclick=()=>openVerse(+su,+a);box.appendChild(b);});}
function openVerse(su,a){if(!READY)return;$('scope').value='custom';fillUnits();$('sura').value=su;resetRange();const n=texts[$('riwaya').value][su].length;$('from').value=Math.min(a,n);$('to').value=Math.min(a,n);clampRange();load();show('rec');}
$('h-go').onclick=()=>show('rec');
// library
$('l-tafsir').disabled=true;$('l-jaz').disabled=true;$('l-tafsir').style.opacity=$('l-jaz').style.opacity=.6;
$('nav-tests').onclick=()=>{location.href='tests.html';};
let rdSura=0;
function readerList(){rdSura=0;const b=$('rd-body');b.innerHTML='<h1>المصحف</h1><div class="sub">'+(RN[$('riwaya').value]||'')+'</div>';if(!READY){b.innerHTML+='<div class="card sub">جارٍ التحميل…</div>';return;}
 NAMES.forEach((n,i)=>{const r=document.createElement('button');r.className='row';r.innerHTML='<span class="ic" style="font-size:15px">'+(i+1)+'</span><span><b>سورة '+n+'</b><span class="s">'+texts[$('riwaya').value][i+1].length+' آية</span></span><span class="ch">‹</span>';r.onclick=()=>readerSura(i+1);b.appendChild(r);});}
function readerSura(s){rdSura=s;const b=$('rd-body');b.innerHTML='<h1>سورة '+NAMES[s-1]+'</h1><div class="sub">'+(RN[$('riwaya').value]||'')+'</div>';texts[$('riwaya').value][s].forEach(t=>{const c=document.createElement('div');c.className='vc';c.textContent=t;b.appendChild(c);});scrollTo(0,0);}
$('l-mus').onclick=()=>{readerList();show('read');$('rd-back').textContent='‹ المكتبة';};
$('rd-back').onclick=()=>{if(rdSura){readerList();$('rd-back').textContent='‹ المكتبة';scrollTo(0,0);}else show('lib');};
$('rd-back').addEventListener('click',()=>{if(rdSura===0)$('rd-back').textContent='‹ المكتبة';});
document.addEventListener('click',e=>{if(e.target.closest&&e.target.closest('#rd-body .row')){$('rd-back').textContent='‹ فهرس السور';}},true);
homeRefresh();
