import {initializeApp} from 'https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js';
import {getAuth,GoogleAuthProvider,signInWithPopup,signOut,onAuthStateChanged} from 'https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js';
import {getDatabase,ref,onValue,get,runTransaction} from 'https://www.gstatic.com/firebasejs/10.12.5/firebase-database.js';
const $=id=>document.getElementById(id), app=initializeApp(window.GOLDENBELL_CONFIG), auth=getAuth(app), db=getDatabase(app), root=ref(db,'christmasRaffle');
const prizes=['크리스마스 케이크','황금올리브','싸이버거 세트','네이버페이 10,000원권','눈사람 바움쿠헨','트리말차 케이크','루돌프 쿠키 치즈 케이크'];
const images=['cake','chicken','burger','naver','snowman','tree','rudolph'];
const DEFAULT_PRIZE_ORDER=[0,1,3,2,4,5,6]; // Stable ids; Naver Pay before burger.
function showImage(el,key){el.hidden=!key;if(key)el.src='images/'+key+'.webp';else el.removeAttribute('src')}
const blank=()=>({phase:'registration',rev:0}); let state=blank(), unsub, busy=false, connected=false, allowed=false, serverOffset=0, reelTimer=null;
const DRAW_MS=5800, SPIN_ROWS=40, ROW_HEIGHT=34;
const now=()=>Date.now()+serverOffset;
const arr=x=>Array.isArray(x)?x.filter(Boolean):Object.values(x||{}), teams=s=>arr(s.teams), wins=s=>arr(s.wins), people=s=>teams(s).flatMap(t=>t.names.map((name,i)=>({id:t.id+'-'+i,name,tickets:t.result==='win'?2:t.result==='loss'?1:0}))), remaining=s=>people(s).filter(p=>p.tickets&&!wins(s).some(w=>w.id===p.id));

// Prize ids remain stable even when operators draw them out of display order.
function orderedPrizes(s){
  // Keep existing prize IDs; tolerate older shared states without custom order.
  const saved=Array.isArray(s.prizeOrder)?s.prizeOrder:Object.values(s.prizeOrder||{});
  const seen=new Set(), result=[];
  for(const i of [...saved,...DEFAULT_PRIZE_ORDER]){
    if(Number.isInteger(i)&&i>=0&&i<prizes.length&&!seen.has(i)){
      seen.add(i);result.push(i);
    }
  }
  return result;
}
function availablePrizes(s){
  const used=new Set(wins(s).map(w=>w.prize));
  return orderedPrizes(s).filter(i=>!used.has(i));
}
function nextPrize(s){
  const available=availablePrizes(s);
  return available.includes(s.nextPrize)?s.nextPrize:(available[0]??null);
}

// The result is committed once, with a shared reveal time. The animation is display-only.
function activeDraw(s=state){
  const last=wins(s).at(-1);
  return last&&Number.isFinite(last.revealAt)&&last.revealAt>now()?last:null;
}
function displayState(s){
  return activeDraw(s)?{...s,phase:'drawing',wins:wins(s).slice(0,-1)}:s;
}
function stopReel(){if(reelTimer!==null){cancelAnimationFrame(reelTimer);reelTimer=null}}
function reelIndex(seed,step,n){
  let v=(seed^Math.imul(step+1,0x9e3779b9))>>>0;
  v=Math.imul(v^(v>>>16),0x7feb352d)>>>0;
  v=Math.imul(v^(v>>>15),0x846ca68b)>>>0;
  return ((v^(v>>>16))>>>0)%n;
}
// A continuous strip of ticket names moves past a fixed center marker.
function reelStrip(draw, pool){
  const ring=pool.slice();
  for(let i=ring.length-1;i>0;i--){
    const j=reelIndex(draw.seed||0,i,i+1);
    [ring[i],ring[j]]=[ring[j],ring[i]];
  }
  if(!ring.length)ring.push({id:draw.id,name:draw.name});
  const end=Math.max(0,ring.findIndex(p=>p.id===draw.id));
  // The center of the last view must be the actual committed winner.
  return Array.from({length:SPIN_ROWS+4},(_,i)=>
    ring[((end-SPIN_ROWS-1+i)%ring.length+ring.length)%ring.length]);
}
function mountReel(draw, pool, settled=false){
  const target=$('winner');
  target.replaceChildren();
  target.classList.add('reel-window');
  target.classList.toggle('is-rolling',!settled);
  target.classList.toggle('is-settled',settled);
  target.setAttribute('aria-live',settled?'polite':'off');
  const strip=node('span','');strip.className='reel-strip';
  const marker=node('span','');marker.className='reel-marker';marker.setAttribute('aria-hidden','true');
  const shade=node('span','');shade.className='reel-shade';shade.setAttribute('aria-hidden','true');
  const names=reelStrip(draw,pool);
  names.forEach((p,i)=>{
    const row=node('span',settled&&i===SPIN_ROWS+1?'🎉 '+draw.name:p.name);
    row.className='reel-row';row.title=p.name;
    if(i!==SPIN_ROWS+1||!settled)row.setAttribute('aria-hidden','true');
    strip.append(row);
  });
  target.append(marker,strip,shade);
  const position=rows=>{strip.style.transform='translate3d(0,'+(-rows*ROW_HEIGHT)+'px,0)'};
  position(settled?SPIN_ROWS:0);
  return position;
}
function syncReel(){
  stopReel();
  const active=activeDraw();
  if(!allowed)return;
  if(!active){
    const last=wins(state).at(-1);
    if(last&&state.phase!=='registration'){
      const before={...state,wins:wins(state).slice(0,-1)};
      mountReel(last,remaining(before).flatMap(p=>Array(p.tickets).fill(p)),true);
    }
    return;
  }
  const pool=remaining(displayState(state)).flatMap(p=>Array(p.tickets).fill(p));
  const position=mountReel(active,pool);
  const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if(reduced){const target=$('winner');target.replaceChildren(node('span','추첨 중…'));target.classList.add('reel-wait');}
  const tick=()=>{
    const running=activeDraw();
    if(!allowed||!running||running.revealAt!==active.revealAt){
      stopReel();render();return;
    }
    const p=Math.min(1,Math.max(0,1-(active.revealAt-now())/DRAW_MS));
    // Smooth ease-out: names actually travel through the marker, with no text swaps.
    const progress=1-Math.pow(1-p,3);
    if(!reduced)position(SPIN_ROWS*progress);
    reelTimer=requestAnimationFrame(tick);
  };
  tick();
}
function status(t){$('status').textContent=t;const n=$('notice');n.textContent=t;n.hidden=!allowed||t.startsWith('실시간 연결')} function node(tag,text){let e=document.createElement(tag);e.textContent=text;return e} function btn(text,fn,disabled=false){let e=node('button',text);e.type='button';e.disabled=disabled;e.onclick=fn;return e}
async function change(fn){if(busy||activeDraw()||!connected||!allowed)return;busy=true;render();try{let expected=state.rev||0;let r=await runTransaction(root,raw=>{let s=raw||blank();if((s.rev||0)!==expected||activeDraw(s))return;let n=fn(s);if(!n)return;return {...n,rev:expected+1}},{applyLocally:false});if(!r.committed)status('다른 운영자가 먼저 변경했거나 조건이 맞지 않습니다. 최신 상태를 확인하세요.');else status('실시간 연결 · 저장 완료');return r.committed}catch(e){status('저장 실패: '+e.message)}finally{busy=false;render()}}
function editTeams(fn){return change(s=>s.phase==='registration'?{...s,teams:fn(teams(s))}:undefined)}
$('login').onclick=()=>signInWithPopup(auth,new GoogleAuthProvider()).catch(e=>status(e.message));$('logout').onclick=$('quickLogout').onclick=()=>signOut(auth);onValue(ref(db,'.info/serverTimeOffset'),s=>{serverOffset=Number(s.val())||0;render()});onValue(ref(db,'.info/connected'),s=>{connected=s.val()===true;render()});
onAuthStateChanged(auth,async u=>{if($('orderDialog').open)$('orderDialog').close();if(unsub)unsub();stopReel();allowed=false;$('authPanel').hidden=false;$('quickLogout').hidden=true;$('app').hidden=true;$('login').hidden=!!u;$('logout').hidden=!u;$('account').textContent=u?u.email+' · UID: '+u.uid:'';if(!u){status('운영자 Google 로그인이 필요합니다.');return}try{let a=await get(ref(db,'christmasRaffleAdmins/'+u.uid));if(a.val()!==true){status('미승인 계정입니다. 위 UID를 Firebase 관리자에게 전달하세요.');return}allowed=true;unsub=onValue(root,s=>{state=s.val()||blank();$('app').hidden=false;$('authPanel').hidden=true;$('quickLogout').hidden=false;$('account').textContent='';status('실시간 연결 · 공동 관리');render()},e=>{stopReel();allowed=false;$('authPanel').hidden=false;$('quickLogout').hidden=true;$('app').hidden=true;$('account').textContent=u.email+' · UID: '+u.uid;status(e.message);render()})}catch(e){status(e.message)}});
$('add').onsubmit=async e=>{e.preventDefault();let names=[$('a').value.trim(),$('b').value.trim()];if(names.some(n=>!n)||names[0].toLowerCase()===names[1].toLowerCase()||people(state).some(p=>names.some(n=>n.toLowerCase()===p.name.toLowerCase()))){status('빈 이름 또는 중복 닉네임입니다.');return}let id=crypto.randomUUID();await editTeams(t=>[...t,{id,names,result:'pending'}]);$('a').value=$('b').value=''};
$('start').onclick=()=>{if(confirm('등록을 마감하고 선물을 공개할까요?'))change(s=>teams(s).length&&teams(s).every(t=>t.result!=='pending')&&s.phase==='registration'?{...s,phase:'drawing'}:undefined)};
function random(n){let a=new Uint32Array(1),limit=Math.floor(4294967296/n)*n;do{crypto.getRandomValues(a)}while(a[0]>=limit);return a[0]%n}
// Draft order stays local until Save, then both operators share it in Firebase.
let orderDraft=[],orderBase='',dragPrize=null;
function movePrize(from,to){
  if(from<0||to<0||from>=orderDraft.length||to>=orderDraft.length||from===to)return;
  const [id]=orderDraft.splice(from,1);orderDraft.splice(to,0,id);
  renderOrderDraft();
}
function renderOrderDraft(){
  const list=$('orderList');list.replaceChildren();
  orderDraft.forEach((id,i)=>{
    const row=node('li','');row.className='order-row';row.draggable=true;
    const handle=node('span','⠿');handle.className='order-handle';handle.setAttribute('aria-hidden','true');
    const number=node('span',String(i+1).padStart(2,'0'));number.className='order-number';
    const name=node('strong',prizes[id]);name.className='order-name';
    const up=btn('↑',()=>movePrize(i,i-1),i===0);
    const down=btn('↓',()=>movePrize(i,i+1),i===orderDraft.length-1);
    up.setAttribute('aria-label',prizes[id]+' 한 칸 위로');down.setAttribute('aria-label',prizes[id]+' 한 칸 아래로');
    row.append(handle,number,name,up,down);
    row.ondragstart=e=>{dragPrize=id;e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',String(id));row.classList.add('dragging')};
    row.ondragover=e=>{if(dragPrize!==null){e.preventDefault();e.dataTransfer.dropEffect='move';row.classList.add('drag-target')}};
    row.ondragleave=()=>row.classList.remove('drag-target');
    row.ondrop=e=>{e.preventDefault();const from=orderDraft.indexOf(dragPrize);dragPrize=null;movePrize(from,i);row.classList.remove('drag-target')};
    row.ondragend=()=>{dragPrize=null;for(const el of list.children)el.classList.remove('dragging','drag-target')};
    list.append(row);
  });
}
$('orderOpen').onclick=()=>{
  if(busy||activeDraw()||!allowed||!connected||state.phase==='done')return;
  orderDraft=orderedPrizes(state);orderBase=orderDraft.join(',');
  $('orderError').textContent='';renderOrderDraft();$('orderDialog').showModal();
};
$('orderClose').onclick=()=>$('orderDialog').close();
$('orderDefault').onclick=()=>{orderDraft=DEFAULT_PRIZE_ORDER.slice();renderOrderDraft()};
$('orderSave').onclick=async()=>{
  if(busy||activeDraw()||!allowed||!connected||state.phase==='done')return;
  const draft=orderDraft.slice(),base=orderBase;
  const ok=await change(s=>s.phase!=='done'&&orderedPrizes(s).join(',')===base?{...s,prizeOrder:draft,nextPrize:null}:undefined);
  if(ok){$('orderDialog').close();return}
  $('orderError').textContent='저장하지 못했습니다. 다른 운영자가 순서를 변경했거나 연결이 끊겼을 수 있습니다. 닫고 다시 열어 확인하세요.';
};
$('prizeChoice').onchange=()=>{
  const index=Number($('prizeChoice').value);
  change(s=>s.phase==='drawing'&&availablePrizes(s).includes(index)?{...s,nextPrize:index}:undefined);
};
$('next').onclick=()=>{
  if(busy||activeDraw()||!allowed||!connected)return;
  const pool=remaining(state).flatMap(p=>Array(p.tickets).fill(p));
  const index=nextPrize(state);
  if(!pool.length||index===null)return;
  const p=pool[random(pool.length)], seed=random(2147483648);
  change(s=>{
    if(s.phase!=='drawing'||nextPrize(s)!==index||!remaining(s).some(x=>x.id===p.id))return;
    const w=[...wins(s),{id:p.id,name:p.name,prize:index,revealAt:now()+DRAW_MS,seed}];
    const n={...s,wins:w};
    const next=availablePrizes(n)[0]??null;
    return {...n,nextPrize:null,phase:next===null||remaining(n).length===0?'done':'drawing'};
  });
};
$('undo').onclick=()=>{
  if(confirm('직전 당첨을 취소할까요?'))change(s=>wins(s).length?{...s,wins:wins(s).slice(0,-1),nextPrize:wins(s).at(-1).prize,phase:'drawing'}:undefined)
};
$('reset').onclick=()=>{if(confirm('모든 팀과 추첨 결과를 삭제할까요?')&&confirm('두 운영자 화면에서 모두 삭제됩니다. 계속할까요?'))change(s=>({...blank(),prizeOrder:orderedPrizes(s)}))};
$('csv').onclick=()=>{if(activeDraw())return;let esc=v=>'"'+String(v).replace(/^[=+@\-]/,"'$&").replaceAll('"','""')+'"';let rows=[['닉네임','추첨권','선물'],...people(state).map(p=>[p.name,p.tickets,prizes[wins(state).find(w=>w.id===p.id)?.prize]||(state.phase==='done'?'메가커피 초코라떼':'미확정')])];let url=URL.createObjectURL(new Blob(['\ufeff'+rows.map(r=>r.map(esc).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));let a=document.createElement('a');a.href=url;a.download='christmas-results.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)};
function render(){const current=activeDraw(),view=displayState(state);let t=teams(view),w=wins(view),r=remaining(view),lock=busy||!!current||!connected||!allowed,reg=view.phase==='registration',chosen=nextPrize(view);$('headline').closest('.hero').classList.toggle('live-draw',!reg);$('stats').textContent=`${t.length}팀 · ${t.length*2}명 · 추첨권 ${people(state).reduce((a,p)=>a+p.tickets,0)}장 · 결과 미정 ${t.filter(x=>x.result==='pending').length}팀`;for(let e of $('add').elements)e.disabled=lock||!reg;$('list').replaceChildren();if(!t.length){let empty=node('div','아직 등록된 팀이 없습니다.');empty.className='empty-list';$('list').append(empty)}t.forEach((team,i)=>{let row=node('div','');row.className='team';row.append(node('strong',String(i+1).padStart(2,'0')));row.classList.add('result-'+team.result);let names=node('div','');names.className='names';for(const [i,name] of team.names.entries()){const tile=node('span','');tile.className='participant-name';const nickname=node('b',name);nickname.title=name;tile.append(nickname);names.append(tile)}row.append(names);row.append(btn('✎ 수정',()=>{let a=prompt('참가자 1 이름',team.names[0]);if(a===null)return;let b=prompt('참가자 2 이름',team.names[1]);if(b===null)return;let ns=[a.trim(),b.trim()];let keys=ns.map(n=>n.toLowerCase());if(ns.some(n=>!n||n.length>60)||keys[0]===keys[1]||people(state).some(p=>p.id!==team.id+'-0'&&p.id!==team.id+'-1'&&keys.includes(p.name.toLowerCase()))){status('빈 이름, 60자 초과 또는 중복 닉네임입니다.');return}change(s=>({...s,teams:teams(s).map(x=>x.id===team.id?{...x,names:ns}:x),wins:wins(s).map(w=>w.id===team.id+'-0'?{...w,name:ns[0]}:w.id===team.id+'-1'?{...w,name:ns[1]}:w)}))},lock));let sel=node('select','');for(let [v,l] of [['pending','대기'],['win','승리 · 각 2장'],['loss','패배 · 각 1장']]){let o=node('option',l);o.value=v;sel.append(o)}sel.value=team.result;sel.disabled=lock||!reg;sel.onchange=()=>editTeams(ts=>ts.map(x=>x.id===team.id?{...x,result:sel.value}:x));row.append(sel);for(let [label,delta] of [['↑',-1],['↓',1]])row.append(btn(label,()=>editTeams(ts=>{let j=ts.findIndex(x=>x.id===team.id);[ts[j],ts[j+delta]]=[ts[j+delta],ts[j]];return ts}),lock||!reg||i+delta<0||i+delta>=t.length));row.append(btn('삭제',()=>{if(confirm('팀을 삭제할까요?'))editTeams(ts=>ts.filter(x=>x.id!==team.id))},lock||!reg));$('list').append(row)});$('start').hidden=!reg;$('start').disabled=lock||!t.length||t.some(x=>x.result==='pending');$('next').hidden=!!current||view.phase!=='drawing';$('next').disabled=lock||!r.length||chosen===null;$('next').textContent=current?'추첨 중…':w.length?'다음 선물 추첨':'첫 선물 추첨';let last=w.at(-1),shown=reg?null:(current?current.prize:last?last.prize:chosen);$('headline').textContent=reg?'비밀 선물 7종':prizes[shown]||'추첨 완료';if(reg){$('prizeImage').src='images/secret-gift.png';$('prizeImage').hidden=false;$('prizeImage').alt='비밀 선물상자'}else{showImage($('prizeImage'),images[shown]);$('prizeImage').alt=prizes[shown]||'상품 이미지'}$('prizeImage').classList.toggle('secret-preview',reg);$('winner').classList.remove('is-rolling','is-settled','reel-window','reel-wait','just-revealed');$('winner').setAttribute('aria-live','polite');$('winner').textContent=!reg&&last?'🎉 '+last.name:!reg?'당첨자 추첨 대기':'';if(!current&&last&&last.revealAt&&now()-last.revealAt<1500)$('winner').classList.add('just-revealed');$('tickets').textContent=current?'추첨 중 · 추첨권 '+r.reduce((a,p)=>a+p.tickets,0)+'장':reg?'추첨 시작 전 · 추첨권 '+r.reduce((a,p)=>a+p.tickets,0)+'장':view.phase==='done'?'추첨 완료 · 남은 추첨권 0장':`남은 추첨권 ${r.reduce((a,p)=>a+p.tickets,0)}장 · 다음 선물: ${prizes[chosen]||''}`;const choice=$('prizeChoice');
$('prizePicker').hidden=reg||view.phase==='done';
choice.replaceChildren();
for(const i of availablePrizes(view)){
  const o=node('option',prizes[i]);o.value=String(i);choice.append(o);
}
choice.value=String(current?current.prize:chosen);
choice.disabled=lock||view.phase!=='drawing'||chosen===null;
$('orderOpen').disabled=lock||view.phase==='done';
$('orderSave').disabled=lock||view.phase==='done';
if($('orderDialog').open&&(!allowed||current||view.phase==='done'))$('orderDialog').close();
$('gifts').replaceChildren();[...orderedPrizes(view),7].forEach((i,position)=>{let p=i===7?'메가커피 초코라떼':prizes[i];let e=node('div','');e.className='gift';if(reg){let secret=document.createElement('img');secret.src='images/secret-gift.png';secret.alt='';secret.className='secret';e.append(secret)}else{let im=document.createElement('img');im.src='images/'+([...images,'coffee'][i])+'.webp';im.alt=p;e.append(im)}let winner=w.find(x=>x.prize===i);if(winner||i===7&&view.phase==='done')e.classList.add('awarded');if(current&&current.prize===i)e.classList.add('drawing-gift');if(!current&&!reg&&view.phase==='drawing'&&i===chosen)e.classList.add('selected-gift');e.append(node('strong',reg?'비밀 선물 '+(position+1):p),node('span',reg?'':i===7?(view.phase==='done'?r.length+'명 지급':'추첨 종료 후 확정'):winner?'✓ '+winner.name:current&&current.prize===i?'추첨 중…':(view.phase==='done'?'미배정':i===chosen?'다음 추첨':'대기')));$('gifts').append(e)});$('coffeeTitle').textContent=reg?'참가상': '☕ 메가커피 초코라떼';$('coffee').textContent=view.phase==='done'?`${r.length}명 · ${r.map(p=>p.name).join(', ')||'없음'}`:'추첨 종료 후 확정';$('undo').disabled=lock||!w.length;$('reset').disabled=lock;$('csv').disabled=lock||view.phase!=='done';syncReel()}
render();
