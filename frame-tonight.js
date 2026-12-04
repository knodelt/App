/* FRAME TONIGHT · deterministic, provider-neutral movie selection.
 * Uses the existing on-device movie collection. Streaming uses the existing availability lookup; no LLM calls.
 */
(()=>{
'use strict';
const KEY='frame-tonight-v1', qs=id=>document.getElementById(id);
const MOODS={
  any:{label:'Offen für alles',tags:[]},
  relax:{label:'Runterkommen',tags:['komödie','comedy','familie','family','feelgood','romantik','romance','animation','leicht']},
  tension:{label:'Spannung',tags:['thriller','mystery','crime','krimi','action','horror','düster','twist']},
  laugh:{label:'Lachen',tags:['komödie','comedy','satire','animation','humor','feelgood']},
  think:{label:'Kopfkino',tags:['sci-fi','science fiction','mystery','drama','mindbend','biopic','history','twist']},
  surprise:{label:'Überrasch mich',tags:[]}
};
const TIMES=new Set([0,90,120,150,180]);
const timeWindowStart=limit=>limit>90?limit-29:0;
const inTimeWindow=(item,limit)=>timeWindowStart(limit)>0&&item.minutes>=timeWindowStart(limit)&&item.minutes<=limit;
const day=()=>new Date().toLocaleDateString('sv-SE');
const text=(v,max=200)=>String(v??'').slice(0,max);
const canon=s=>text(s,100).toLocaleLowerCase('de-DE').trim();
const readableGenre=tag=>{
  const names={
    'crime':'Krimis','krimi':'Krimis','action':'Actionfilme',
    'thriller':'Thriller','mystery':'Mystery-Geschichten',
    'horror':'Horrorfilme','comedy':'Komödien','komödie':'Komödien',
    'romance':'Liebesgeschichten','romantik':'Liebesgeschichten',
    'animation':'Animationsfilme','familie':'Familienfilme','family':'Familienfilme',
    'science fiction':'Science-Fiction','sci-fi':'Science-Fiction','scifi':'Science-Fiction',
    'drama':'Dramen','adventure':'Abenteuerfilme','abenteuer':'Abenteuerfilme',
    'fantasy':'Fantasy-Geschichten','satire':'Satire','biopic':'Biografien',
    'history':'Historienfilme','feelgood':'Wohlfühlfilme',
    'slow burn':'ruhig erzählte Geschichten','mindbend':'knifflige Geschichten'
  };
  return names[canon(tag)]||null;
};
const seed=s=>{let n=2166136261;for(const x of s){n^=x.charCodeAt(0);n=Math.imul(n,16777619)}return n>>>0};
const blank=(recent={})=>({day:day(),mood:'any',limit:0,picks:[],excluded:[],cards:[],page:1,hasMore:false,windowLoaded:false,recent});
function read(){
  try{
    const x=JSON.parse(localStorage.getItem(KEY)||'null');
    const recent={};
    for(const mood of Object.keys(MOODS))for(const limit of TIMES){
      const key=mood+':'+limit, values=x?.recent?.[key];
      if(Array.isArray(values))recent[key]=values.filter(v=>typeof v==='string'&&v.length<=190).slice(-72);
    }
    if(x?.day!==day()||!Object.hasOwn(MOODS,x.mood)||!TIMES.has(x.limit))return blank(recent);
    return {day:day(),mood:x.mood,limit:x.limit,
      picks:Array.isArray(x.picks)?x.picks.filter(a=>typeof a==='string').slice(0,3):[],
      excluded:Array.isArray(x.excluded)?x.excluded.filter(a=>typeof a==='string').slice(-80):[],
      // Keep verified movie runtimes across reloads and account cloud sync.
      cards:Array.isArray(x.cards)?x.cards.slice(0,60).map(normalize).filter(Boolean):[],
      page:Number.isInteger(x.page)&&x.page>=1&&x.page<=4?x.page:1,
      hasMore:x.hasMore===true,windowLoaded:x.windowLoaded===true,recent};
  }catch{return blank()}
}
let form=read(),ready=form.picks.length>0,current=[],remoteItems=[...form.cards];
let requestId=0,working=false,lastError='',replacementNote='',replacing=false;
function savePref(){
  try{
    const value=JSON.stringify(form);
    if(localStorage.getItem(KEY)!==value){
      localStorage.setItem(KEY,value);
      window.FrameCloud?.changed?.();
    }
  }catch{}
}
function runtime(item){
  for(const v of [item.minutes,item.runtime,item.runtimeMinutes,item.duration,item.meta]){
    if(typeof v==='number'&&v>=45&&v<=400)return Math.round(v);
    if(typeof v==='string'){
      const match=v.match(/(?:^|\s)(\d{2,3})\s*min(?:uten)?\.?\b/i);
      if(match && +match[1]>=45&&+match[1]<=400)return +match[1];
    }
  }
  return null;
}
function normalize(item){
  if(!item||item.type!=='movie'||typeof item.title!=='string'||!item.title.trim())return null;
  const id=text(item.id,100);
  if(!/^[\w:-]{1,100}$/.test(id))return null;
  const t=Array.isArray(item.tags)?item.tags.filter(v=>typeof v==='string').slice(0,12).map(x=>text(x,60)):[];
  const poster=/^\/[a-zA-Z0-9_-]+\.(?:jpg|jpeg|png|webp)$/i.test(item.poster||'')?item.poster:null;
  return {id,type:'movie',title:text(item.title,160),year:text(item.year,6),
    tmdbId:Number.isSafeInteger(+item.tmdbId)&&+item.tmdbId>0?+item.tmdbId:null,
    source:text(item.source||'frame',24),minutes:runtime(item),
    meta:text(item.meta,50),subtitle:text(item.subtitle,150),
    blurb:text(item.blurb||item.description,450),tags:t,poster,
    art:text(item.art,180)};
}
function pool(){
  const all=[...remoteItems,...(typeof catalog!=='undefined'&&Array.isArray(catalog)?catalog:[])];
  all.push(...Object.values(state.savedItems||{}));
  for(const record of Object.values(state.frameLogItems||{}))if(record?.item)all.push(record.item);
  const result=[],seen=new Set(),titles=new Set();
  for(const candidate of all){
    const item=normalize(candidate);if(!item)continue;
    const key=item.tmdbId?'tmdb:'+item.tmdbId:canon(item.title)+'|'+item.year;
    const titleKey=canon(item.title)+'|'+item.year;
    if(seen.has(key)||titles.has(titleKey))continue;
    seen.add(key);titles.add(titleKey);result.push(item);
  }
  return result;
}
function tags(item){
  const rawTags=Array.isArray(item?.tags)?item.tags:[];
  const t=new Set([...rawTags,...text(item?.subtitle,150).split(/[·,\/]/)].map(canon).filter(Boolean));
  const alias={'science fiction':'sci-fi','science-fiction':'sci-fi','scifi':'sci-fi','komödie':'comedy','krimi':'crime','romantik':'romance'};
  for(const x of [...t])if(alias[x])t.add(alias[x]);
  return [...t];
}
function blocked(item){
  const ids=[item.id,item.tmdbId?'tmdb-movie-'+item.tmdbId:null].filter(Boolean);
  return form.excluded.includes(item.id)||ids.some(id=>state.swipes?.[id]==='dislike'||!!state.watched?.[id]);
}
function tasteWeights(items){
  const lookup=new Map(items.map(i=>[i.id,i])),weights=new Map();
  // FRAME keeps feedback history even when the shuffled discovery feed no
  // longer contains a swiped title. Include those saved signals as well.
  let history={},dna={};
  try{history=JSON.parse(localStorage.getItem('frame-recommendation-history-v1')||'{}')||{};}catch{}
  try{dna=JSON.parse(localStorage.getItem('frame-taste-dna-v2')||'{}')||{};}catch{}
  const add=(item,n)=>{
    if(!item||n===0)return;
    for(const t of tags(item)){
      weights.set(t,Math.min(10,Math.max(-10,(weights.get(t)||0)+n)));
    }
  };
  for(const [id,action] of Object.entries(state.swipes||{})){
    const item=lookup.get(id)||history[id]||state.savedItems?.[id]||state.frameLogItems?.[id]?.item;
    if(action==='like')add(item,3);
    if(action==='save')add(item,1.5);
    if(action==='dislike')add(item,-3);
  }
  for(const [id,record] of Object.entries(state.watched||{})){
    const item=lookup.get(id)||record?.item||history[id]||state.savedItems?.[id];
    if(record?.rating==='like')add(item,2);
    if(record?.rating==='dislike')add(item,-2);
  }
  // Existing Taste DNA contains confidence-weighted features. Reuse only
  // recognizable genre/trait labels; no LLM or external processing.
  for(const feature of Array.isArray(dna.featureWeights)?dna.featureWeights:[]){
    if(!['genre','trait','keyword'].includes(feature?.group))continue;
    const label=canon(feature.label||feature.key?.split(':').pop()||'');
    const amount=Number(feature.weight)*Number(feature.confidence??1);
    if(!label||!Number.isFinite(amount))continue;
    weights.set(label,Math.min(10,Math.max(-10,(weights.get(label)||0)+Math.max(-4,Math.min(4,amount*.35)))));
  }
  return weights;
}

function candidates(){
  const items=pool(),weights=tasteWeights(items);
  const output=[];
  for(const item of items){
    if(blocked(item))continue;
    // Never recommend an unverified runtime, including cached historical cards.
    if(item.minutes===null||(form.limit&&item.minutes>form.limit))continue;
    const ts=tags(item),moodMatches=ts.filter(t=>MOODS[form.mood].tags.includes(t));
    if(!['any','surprise'].includes(form.mood)&&!moodMatches.length)continue;
    const positive=ts.filter(t=>(weights.get(t)||0)>0).sort((a,b)=>(weights.get(b)||0)-(weights.get(a)||0));
    const boost=positive.slice(0,3).reduce((n,t)=>n+Math.min(5,weights.get(t)||0),0);
    const negative=ts.reduce((n,t)=>n+Math.min(0,weights.get(t)||0),0);
    const saved=state.saved?.includes(item.id)||state.swipes?.[item.id]==='save';
    const liked=state.swipes?.[item.id]==='like';
    const rand=seed(day()+':'+item.id+':'+form.mood)%997/997;
    const score=form.mood==='surprise'?rand*18+(saved?5:0)
      :35+Math.min(18,boost*2)+negative*2+Math.min(16,moodMatches.length*6)+(saved?14:0)+(liked?9:0)+rand*2;
    const reason=saved?'Schon auf deiner Merkliste':
      positive.length?(readableGenre(positive[0])?
        'Weil du '+readableGenre(positive[0])+' magst':
        'Passt zu deinen bisherigen Entscheidungen'):
      moodMatches.length?'Trifft deine Stimmung: '+MOODS[form.mood].label:
      liked?'Hattest du bereits als SUPER markiert':'Eine neue Entdeckung für heute';
    output.push({...item,score,reason,category:readableGenre(moodMatches[0]||ts[0])||'Film'});
  }
  return output.sort((a,b)=>b.score-a.score);
}
function strongestAlternative(list,chosen,slot){
  // The limit is a hard ceiling, but when it opens up a new 30-minute
  // window, let the best mood/taste match in that window lead the result.
  if(slot===0)return list.find(film=>inTimeWindow(film,form.limit))||list[0];
  if(!chosen[0])return list[0];
  const lead=chosen[0];
  if(slot===1)return list.find(film=>lead.minutes-film.minutes>=10)||list[0];
  return list.find(film=>film.category!=='Film'&&film.category!==lead.category)||list[0];
}
function pick(){
  const list=candidates(),lookup=new Map(list.map(x=>[x.id,x]));
  const chosen=form.picks.map(id=>lookup.get(id)).filter(Boolean);
  while(chosen.length<3){
    const item=strongestAlternative(list.filter(x=>!chosen.some(y=>y.id===x.id)),chosen,chosen.length);
    if(!item)break;
    chosen.push(item);
  }
  current=chosen;form.picks=chosen.map(x=>x.id);return chosen;
}
const rotationKey=()=>form.mood+':'+form.limit;
function movieKey(item){
  const tmdbId=window.FrameStreaming?.resolveTmdbId?.(item)??item.tmdbId;
  return tmdbId?'tmdb:'+tmdbId:canon(item.title)+'|'+item.year;
}
function remember(items){
  const key=rotationKey(), added=items.map(movieKey);
  if(!added.length)return;
  form.recent[key]=[...(form.recent[key]||[]).filter(v=>!added.includes(v)),...new Set(added)].slice(-72);
}
function unseen(items){
  const seen=new Set(form.recent[rotationKey()]||[]);
  return items.filter(item=>!seen.has(movieKey(item)));
}
function freshBatch(previous){
  const list=candidates(),last=new Set(previous.map(movieKey));
  const alternatives=list.filter(item=>!last.has(movieKey(item)));
  const fresh=unseen(alternatives),chosen=[];
  const keep=items=>items.filter(item=>!chosen.some(x=>movieKey(x)===movieKey(item)));
  while(chosen.length<3){
    const newItems=keep(fresh),other=keep(alternatives),slot=chosen.length;
    const pool=newItems.length?newItems:other.length?other:keep(list);
    if(!pool.length)break;
    const longer=slot===0&&other.find(item=>inTimeWindow(item,form.limit));
    const better=slot===0&&newItems.find(item=>inTimeWindow(item,form.limit));
    chosen.push(better||longer||strongestAlternative(pool,chosen,slot));
  }
  const changed=chosen.filter(item=>!last.has(movieKey(item))).length;
  if(previous.length&&!changed&&previous.every(item=>list.some(x=>x.id===item.id))){
    // No alternative: keep the exact order rather than pretending to reroll.
    chosen.splice(0,chosen.length,...previous);
  }
  if(fresh.length<Math.min(3,alternatives.length))form.recent[rotationKey()]=[...last];
  form.picks=chosen.map(x=>x.id);current=chosen;remember(chosen);
  if(previous.length&&chosen.length){
    replacementNote=changed===0?(lastError?'Weitere Filme konnten gerade nicht geladen werden. Deine Auswahl bleibt.':'Keine weiteren passenden Filme. Deine Auswahl bleibt.'):
      changed===chosen.length?(changed===1?'Ein neuer Vorschlag.':changed+' neue Vorschläge.'):
      changed===1?'Ein neuer Film. Die übrigen Vorschläge bleiben.':changed+' neue Filme. Ein Vorschlag bleibt.';
  }
}
function roleLabel(item,i,lead){
  if(i===0)return 'Meine Wahl für heute';
  if(i===1&&lead.minutes-item.minutes>=10)return 'Kürzer · '+(lead.minutes-item.minutes)+' Min. weniger';
  if(i===2&&item.category!=='Film'&&item.category!==lead.category)return 'Mal was anderes';
  return 'Alternative '+i;
}
function addStreaming(host,item){
  const row=node('div','tonight-streaming');
  const label=node('span','tonight-streaming-label','Streaming · DE');
  const streaming=window.FrameStreaming;
  const tmdbId=streaming?.resolveTmdbId?.(item)??item.tmdbId;
  const offers=node('span','tonight-streaming-offers',tmdbId?'Verfügbarkeit wird geprüft …':'Streaming nicht bestätigt');
  row.append(label,offers);host.append(row);
  if(!tmdbId)return;
  Promise.resolve(streaming?.getAvailability?.({...item,tmdbId})).then(data=>{
    if(!row.isConnected)return;
    const valid=Array.isArray(data?.offers)?data.offers.filter(offer=>offer?.provider&&offer?.label):[];
    if(!valid.length){
      offers.textContent=data?'Kein Anbieter für Deutschland gefunden':'Streaming nicht bestätigt';
      return;
    }
    const seen=new Set();
    const selected=valid.filter(offer=>{
      const key=offer.provider+'|'+offer.label;
      if(seen.has(key))return false;
      seen.add(key);return true;
    }).slice(0,2);
    offers.replaceChildren(...selected.map(offer=>node('span','tonight-streaming-chip',
      text(offer.provider,80)+' · '+text(offer.label,24))));
    row.append(node('span','tonight-streaming-credit','JustWatch via TMDB'));
  }).catch(()=>{if(row.isConnected)offers.textContent='Streaming nicht bestätigt';});
}
function node(tag,cls,content){
  const n=document.createElement(tag);
  if(cls)n.className=cls;
  if(content!==undefined)n.textContent=content;
  return n;
}
function snapshot(item){
  return {id:item.id,type:'movie',tmdbId:item.tmdbId,source:item.source,
    title:item.title,year:item.year,meta:item.meta,runtime:item.minutes,subtitle:item.subtitle,
    blurb:item.blurb,tags:[...item.tags],poster:item.poster,art:item.art};
}
function mark(item){
  if(!Array.isArray(state.saved))state.saved=[];
  if(state.saved.includes(item.id))return;
  state.saved.push(item.id);
  if(!state.savedItems||typeof state.savedItems!=='object')state.savedItems={};
  state.savedItems[item.id]=snapshot(item);
  if(!state.swipes[item.id])state.swipes[item.id]='save';
  persist();
  document.dispatchEvent(new CustomEvent('frame:watchlist-updated',{
    detail:{id:item.id,saved:true,item:snapshot(item)}
  }));
  window.FrameLog?.render?.();renderTaste();
  if(typeof showToast==='function')showToast('In FRAMELOG gemerkt');
  renderResults();
}
async function replaceFilm(item,slot,trigger){
  if(working||replacing||current[slot]?.id!==item.id)return;
  const stamp=++requestId;
  replacing=true;replacementNote='';
  const buttons=[...qs('frameTonightResults').querySelectorAll('[data-tonight-replace]')];
  for(const button of buttons)button.setAttribute('aria-disabled','true');
  trigger.textContent='Suche Alternative …';
  qs('frameTonightSummary').textContent='Suche einen anderen Film mit denselben Vorgaben.';
  const find=()=>{
    const available=candidates().filter(film=>!current.some(old=>old.id===film.id));
    return strongestAlternative(available,current,slot);
  };
  let next;
  try{
    next=find();
    while(!next&&form.hasMore&&form.page<4){
      const fetched=await fetchVerifiedMovies(form.page+1,false);
      if(!fetched||stamp!==requestId)return;
      next=find();
    }
  }catch(error){
    if(stamp!==requestId)return;
    console.warn('[FRAME TONIGHT] Weitere Filme nicht verfügbar:',String(error?.message||error).slice(0,100));
    replacementNote='Alternativen konnten gerade nicht geladen werden. Deine Auswahl bleibt.';
  }finally{
    if(stamp===requestId){
      replacing=false;
      if(next){
        remember([item,next]);
        form.excluded=[...form.excluded,item.id].slice(-80);
        form.picks=current.map((film,i)=>i===slot?next.id:film.id);
        replacementNote='Neuer Vorschlag: '+next.title+'.';
      }else if(!replacementNote)replacementNote='Kein weiterer passender Film. Deine Auswahl bleibt.';
      savePref();renderResults();
      qs('frameTonightResults').querySelector('[data-tonight-replace="'+slot+'"]')?.focus({preventScroll:true});
    }
  }
}
function renderResults(){
  const host=qs('frameTonightResults'),summary=qs('frameTonightSummary');
  host.replaceChildren();
  if(!ready){
    host.hidden=true;qs('frameTonightEmpty').hidden=false;
    summary.textContent='Wähle eine Stimmung und die verfügbare Zeit.';
    return;
  }
  const chosen=pick();
  host.hidden=false;qs('frameTonightEmpty').hidden=true;
  summary.textContent=replacementNote||(chosen.length===3?'Deine Auswahl für heute.':
    chosen.length===1?'Ein Film passt zu deiner Auswahl.':
    chosen.length?'Zwei Filme passen zu deiner Auswahl.':
    lastError?'Filme konnten nicht nachgeladen werden. '+lastError:
    'Noch kein Treffer – wähle eine andere Stimmung oder mehr Zeit.');
  if(!chosen.length){
    host.append(node('p','tonight-no-result',
      'FRAME zeigt ausschließlich Filme mit bestätigter Laufzeit. Versuche eine andere Stimmung oder eine längere Zeit.'));
    return;
  }
  const windowStart=timeWindowStart(form.limit);
  if(windowStart&&!chosen.some(item=>inTimeWindow(item,form.limit))){
    host.append(node('p','tonight-no-result','Kein Vorschlag zwischen '+windowStart+' und '+form.limit+' Min. Hier sind kürzere Filme für deine Stimmung.'));
  }
  for(let i=0;i<chosen.length;i++){
    const item=chosen[i],card=node('article','tonight-card'+(i===0?' tonight-feature':'')),
      picture=node('div','tonight-card-art');
    if(item.poster){
      const img=document.createElement('img');
      img.loading='lazy';img.decoding='async';img.alt='';
      img.onerror=()=>{img.remove();picture.append(node('span','tonight-monogram','F'));};
      img.src='https://image.tmdb.org/t/p/w342'+item.poster;
      picture.append(img);
    }else picture.append(node('span','tonight-monogram','F'));
    const body=node('div','tonight-card-copy');
    const meta=[item.minutes+' Min.',item.year,item.category==='Film'?null:item.category].filter(Boolean).join(' · ');
    body.append(node('p','tonight-card-role',roleLabel(item,i,chosen[0])),
      node('h3','',item.title),node('p','tonight-card-meta',meta));
    const timeReason=inTimeWindow(item,form.limit)
      ?' · im Zeitfenster '+windowStart+'–'+form.limit+' Min.'
      :form.limit?' · passt in '+form.limit+' Min.':'';
    body.append(node('p','tonight-why',item.reason+timeReason));
    if(i===0&&item.blurb)body.append(node('p','tonight-blurb',item.blurb));
    addStreaming(body,item);
    const buttons=node('div','tonight-card-actions'),
      save=node('button','tonight-action-primary',state.saved?.includes(item.id)?'✓ Gemerkt':'+ Merken'),
      watched=node('button','tonight-action-secondary','Gesehen?'),
      later=node('button','tonight-action-quiet','Anderen Film zeigen');
    later.dataset.tonightReplace=String(i);
    later.setAttribute('aria-label','Anderen Film zeigen, statt '+item.title);
    if(working||replacing)later.setAttribute('aria-disabled','true');
    save.type=watched.type=later.type='button';
    save.disabled=!!state.saved?.includes(item.id);
    save.addEventListener('click',()=>mark(item));
    watched.addEventListener('click',()=>window.FrameWatched?.open?.(snapshot(item)));
    later.addEventListener('click',()=>replaceFilm(item,i,later));
    buttons.append(save,watched,later);body.append(buttons);
    card.append(picture,body);host.append(card);
  }
}
function renderInputs(){
  qs('frameTonightDate').textContent=new Intl.DateTimeFormat('de-DE',{
    weekday:'long',day:'numeric',month:'long'
  }).format(new Date());
  qs('frameTonightMoods').querySelectorAll('[data-tonight-mood]').forEach(btn=>{
    const yes=btn.dataset.tonightMood===form.mood;
    btn.setAttribute('aria-pressed',String(yes));
    btn.classList.toggle('selected',yes);
  });
  qs('frameTonightTimes').querySelectorAll('[data-tonight-minutes]').forEach(btn=>{
    const yes=Number(btn.dataset.tonightMinutes)===form.limit;
    btn.setAttribute('aria-pressed',String(yes));btn.classList.toggle('selected',yes);
  });
  qs('frameTonightGo').textContent=ready?'Neu auswählen':'Meine drei Filme finden';
}
function resetChoice(){
  requestId++;working=false;replacing=false;replacementNote='';
  qs('frameTonightGo').disabled=false;
  form.picks=[];form.excluded=[];form.cards=[];remoteItems=[];
  form.page=1;form.hasMore=false;form.windowLoaded=false;ready=false;lastError='';
  savePref();renderInputs();renderResults();
}
// The standard Discover feed has ratings but no runtime. Ask the Worker for
// time-filtered movies and verify their actual lengths before recommending.
async function fetchVerifiedMovies(page=1,replace=true,windowOnly=false){
  const expectedMood=form.mood,expectedMinutes=form.limit,stamp=requestId;
  const r=await fetch('/api/tonight?minutes='+expectedMinutes+'&mood='+encodeURIComponent(expectedMood)+'&page='+page+(windowOnly?'&runtimeWindow=1':''),{
    headers:{accept:'application/json'},cache:'no-store'
  });
  const data=await r.json().catch(()=>({}));
  if(stamp!==requestId||form.mood!==expectedMood||form.limit!==expectedMinutes)return false;
  if(!r.ok||!data.ok||!Array.isArray(data.items)||!data.verifiedRuntimes)
    throw Error(data.error||'Filmquelle gerade nicht erreichbar.');
  const incoming=data.items.map(normalize).filter(item=>item&&item.minutes!==null
    &&(!form.limit||item.minutes<=form.limit)&&(!windowOnly||inTimeWindow(item,form.limit)));
  const seen=new Set();
  remoteItems=(replace?[]:remoteItems).concat(incoming).filter(item=>{
    if(seen.has(item.id))return false;
    seen.add(item.id);return true;
  }).slice(0,60);
  if(!windowOnly){
    form.hasMore=!!data.hasMore;
    form.page=page;
  }else form.windowLoaded=true;
  form.cards=remoteItems;
  return true;
}
async function generate(){
  const previous=ready?[...current]:[];
  remember(previous);
  replacing=false;replacementNote='';
  const stamp=++requestId;
  const button=qs('frameTonightGo');
  working=true;button.disabled=true;button.textContent='Suche passende Filme …';
  qs('frameTonightSummary').textContent=previous.length?'Suche andere Filme mit denselben Vorgaben.':'Suche Filme mit bestätigter Laufzeit.';
  lastError='';
  try{
    if(!previous.length||!remoteItems.length)await fetchVerifiedMovies(1,true);
    if(stamp!==requestId)return;
    const fitsWindow=item=>inTimeWindow(item,form.limit);
    if(timeWindowStart(form.limit)&&!form.windowLoaded&&!unseen(candidates()).some(fitsWindow)){
      await fetchVerifiedMovies(1,false,true);
    }
    if(stamp!==requestId)return;
    // Keep paging bounded, and reuse data already fetched for this selection.
    for(let i=0;i<(previous.length?2:1)&&form.hasMore&&form.page<4&&unseen(candidates()).length<3;i++){
      await fetchVerifiedMovies(form.page+1,false);
      if(stamp!==requestId)return;
    }
  }catch(error){
    if(stamp!==requestId)return;
    lastError='Bitte erneut versuchen oder anderes Zeitlimit wählen.';
    console.warn('[FRAME TONIGHT]',String(error?.message||error).slice(0,100));
  }finally{
    if(stamp===requestId){
      working=false;button.disabled=false;
      ready=true;freshBatch(previous);savePref();
      renderInputs();renderResults();
      qs('frameTonightSummary').scrollIntoView({
        block:window.matchMedia('(max-width: 760px)').matches?'start':'nearest',
        behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'
      });
    }
  }
}
function open(){
  if(typeof switchView==='function')switchView('tonight');
  if(!working&&!replacing){renderInputs();renderResults();}
}
qs('frameTonightGo')?.addEventListener('click',generate);
qs('frameTonightMoods')?.addEventListener('click',event=>{
  const button=event.target.closest('[data-tonight-mood]');
  if(!button||!MOODS[button.dataset.tonightMood])return;
  if(form.mood===button.dataset.tonightMood)return;
  if(ready)remember(current);
  form.mood=button.dataset.tonightMood;resetChoice();
});
qs('frameTonightTimes')?.addEventListener('click',event=>{
  const button=event.target.closest('[data-tonight-minutes]');
  if(!button)return;
  const minutes=Number(button.dataset.tonightMinutes);
  if(!TIMES.has(minutes)||form.limit===minutes)return;
  if(ready)remember(current);
  form.limit=minutes;resetChoice();
});
document.addEventListener('frame:view-changed',event=>{
  if(event.detail?.target==='tonight'){
    if(working||replacing)return;
    form=read();remoteItems=[...form.cards];ready=!!form.picks.length;replacementNote='';renderInputs();renderResults();
  }
});
document.addEventListener('frame:feed-loaded',()=>{
  if(!qs('tonightView')?.classList.contains('active')||!ready||working||replacing)return;
  if(current.length<3)renderResults();
});
document.addEventListener('frame:taste-reset',()=>{
  requestId++;working=false;replacing=false;replacementNote='';form=blank();remoteItems=[];ready=false;
  form.hasMore=false;form.page=1;qs('frameTonightGo').disabled=false;try{localStorage.removeItem(KEY)}catch{}
  if(qs('tonightView')?.classList.contains('active')){renderInputs();renderResults();}
});
window.FrameTonight={open};
renderInputs();renderResults();
})();
