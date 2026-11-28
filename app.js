(() => {
  'use strict';
  const API = 'https://api-web.nhle.com/v1';
  const RELAY = 'https://proxy.cors.dev/';
  const STORAGE = { standings: 'sct_standings_v1', schedule: 'sct_schedule_v1', updated: 'sct_updated_v1' };
  const $ = (id) => document.getElementById(id);
  const state = { standings: [], scheduleDays: [], selectedDate: localDate(), activeView: 'games', loading: false, lastUpdated: null, installPrompt: null, source: 'cache' };
  const teams = { SEA: { name: 'Seattle Kraken', short: 'Seattle', color: 'teal' }, DET: { name: 'Detroit Red Wings', short: 'Detroit', color: 'red' } };
  const teamLogos = {};
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function localDate(d = new Date()) { const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d); const o = Object.fromEntries(p.map(x => [x.type,x.value])); return `${o.year}-${o.month}-${o.day}`; }
  function addDays(date, amount) { const d = new Date(`${date}T12:00:00`); d.setDate(d.getDate()+amount); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; }
  function fmtDate(date, opts={weekday:'short',month:'short',day:'numeric'}) { return new Intl.DateTimeFormat('en-US',opts).format(new Date(`${date}T12:00:00`)); }
  function teamCode(t) { return t?.abbrev || t?.teamAbbrev?.default || t?.teamAbbrev || t?.triCode || t?.code || ''; }
  function teamName(t) { const full=t?.teamName?.default || t?.teamName || t?.name?.default || t?.name; const place=t?.placeName?.default || t?.placeName; const common=t?.commonName?.default || t?.commonName; if (full && typeof full === 'string') return full; if (place && common && typeof place === 'string' && typeof common === 'string') return `${place} ${common}`; return common || place || teamCode(t) || 'Unknown team'; }
  function teamLogo(t) { return t?.logo || t?.teamLogo || (teamCode(t) ? `https://assets.nhle.com/logos/nhl/svg/${teamCode(t)}_light.svg` : ''); }
  function getGameTeams(g) { return { away: g.awayTeam || g.away || {}, home: g.homeTeam || g.home || {} }; }
  function gameState(g) { return String(g.gameState || g.gameStatus || '').toUpperCase(); }
  function isFinal(g) { return ['OFF','FINAL','OVER'].includes(gameState(g)) || !!g.gameOutcome?.lastPeriodType && gameState(g) === 'OFF'; }
  function isLive(g) { return ['LIVE','CRIT','IN_PROGRESS'].includes(gameState(g)); }
  function parseStandings(json) { return json?.standings || json?.data?.standings || json?.rows || []; }
  function parseSchedule(json) { return json?.gameWeek || json?.data?.gameWeek || json?.days || []; }
  async function getJson(path) {
    const target = `${API}${path}`;
    const sameOrigin = location.protocol === 'file:' ? null : `${location.origin}/api/nhl${path}`;
    const attempts = [sameOrigin, `${RELAY}${target}`, target].filter(Boolean);
    let lastError;
    for (const url of attempts) {
      try {
        const r = await fetch(url, { cache: 'no-store', headers: { 'Accept': 'application/json' } });
        if (!r.ok) throw new Error(`NHL feed returned ${r.status}`);
        return await r.json();
      } catch (e) { lastError = e; }
    }
    throw lastError || new Error('Unable to reach NHL data');
  }
  function cacheRead(key) { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } }
  function cacheWrite(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch {} }
  function standingsRow(code) { return state.standings.find(s => teamCode(s) === code); }
  function conferenceRows(conf) { return state.standings.filter(s => String(s.conferenceName || '').toLowerCase().includes(conf.toLowerCase())); }
  function pointRate(row) { const gp = Number(row.gamesPlayed || 0); return gp ? Number(row.points || 0) / gp : 1.0; }
  function projectedPoints(row) { const gp = Number(row.gamesPlayed || 0); const remaining = Math.max(0, 82-gp); return Number(row.points || 0) + pointRate(row)*remaining; }
  function divisionRankMap(rows) {
    const groups = new Map();
    rows.forEach(r => { const d = r.divisionName || 'Unknown'; if (!groups.has(d)) groups.set(d, []); groups.get(d).push(r); });
    const map = new Map();
    for (const [div, list] of groups) {
      list.sort((a,b) => projectedPoints(b)-projectedPoints(a) || Number(b.points||0)-Number(a.points||0));
      list.forEach((r,i) => map.set(teamCode(r), { rank:i+1, division:div }));
    }
    return map;
  }
  function raceModel(conf) {
    const rows = conferenceRows(conf).slice();
    rows.sort((a,b) => projectedPoints(b)-projectedPoints(a) || Number(b.points||0)-Number(a.points||0));
    const divRanks = divisionRankMap(rows);
    const divisionTop = new Set(rows.filter(r => (divRanks.get(teamCode(r))?.rank || 99) <= 3).map(teamCode));
    const wild = rows.filter(r => !divisionTop.has(teamCode(r))).sort((a,b)=>projectedPoints(b)-projectedPoints(a));
    const cut = wild.length >= 2 ? (projectedPoints(wild[1])+projectedPoints(wild[2] || wild[1]))/2 : (wild[0] ? projectedPoints(wild[0]) : 0);
    return { rows, divRanks, divisionTop, wild, cut };
  }
  function bubblePressure(row, targetCode, conf) {
    if (!row) return 0;
    const target = standingsRow(targetCode);
    if (!target) return 0;
    const model = raceModel(conf);
    const code = teamCode(row), targetDiv = target.divisionName, div = row.divisionName;
    const pp = projectedPoints(row);
    const gap = Math.abs(pp-model.cut);
    let pressure = Math.exp(-gap/10);
    const divInfo = model.divRanks.get(code);
    if (divInfo?.rank <= 3) pressure *= 0.20;
    if (div === targetDiv) {
      const sameDivGap = Math.abs(pp-projectedPoints(target));
      pressure = Math.max(pressure, Math.exp(-sameDivGap/9)*0.82);
    }
    if (code === targetCode) return 0;
    return Math.max(0, Math.min(1, pressure));
  }
  function teamConf(row) { return String(row?.conferenceName || '').toLowerCase(); }
  function impactFor(targetCode, game) {
    const target = standingsRow(targetCode);
    const { away, home } = getGameTeams(game);
    const a = teamCode(away), h = teamCode(home);
    if (a === targetCode) return { away:'WIN', home:'LOSE', reason:`A ${teams[targetCode].short} win adds points directly to their playoff push.` };
    if (h === targetCode) return { away:'LOSE', home:'WIN', reason:`A ${teams[targetCode].short} win adds points directly to their playoff push.` };
    const conf = teamConf(target);
    const aRow = state.standings.find(r=>teamCode(r)===a), hRow = state.standings.find(r=>teamCode(r)===h);
    if (!target || !aRow || !hRow) return { away:'NO IMPACT', home:'NO IMPACT', reason:`Standings data is not available for this matchup.` };
    const aIn = teamConf(aRow).includes(conf), hIn = teamConf(hRow).includes(conf);
    if (!aIn && !hIn) return { away:'NO IMPACT', home:'NO IMPACT', reason:`This matchup is outside the ${teams[targetCode].short}'s conference and does not affect its playoff race.` };
    if (aIn && !hIn) return { away:'LOSE', home:'WIN', reason:`The ${teams[targetCode].short} benefit if the conference rival drops points to an out-of-conference team.` };
    if (!aIn && hIn) return { away:'WIN', home:'LOSE', reason:`The ${teams[targetCode].short} benefit if the conference rival drops points to an out-of-conference team.` };
    const ap = bubblePressure(aRow,targetCode,target.conferenceName), hp = bubblePressure(hRow,targetCode,target.conferenceName);
    if (Math.max(ap,hp) < 0.14) return { away:'NO IMPACT', home:'NO IMPACT', reason:`Neither club is currently close enough to the ${teams[targetCode].short}'s projected playoff cutoff to create a meaningful edge.` };
    if (Math.abs(ap-hp) < 0.055) return { away:'NO CLEAR EDGE', home:'NO CLEAR EDGE', reason:`Both clubs create a similar level of pressure in the ${teams[targetCode].short}'s playoff race.` };
    const threat = ap > hp ? aRow : hRow;
    const other = ap > hp ? hRow : aRow;
    const preferred = ap > hp ? h : a;
    const undesired = ap > hp ? a : h;
    const reason = `${teamName(threat)} is the bigger projected playoff-bubble threat; the preferred result gives points to ${teamName(other)} instead.`;
    return { away: a===preferred?'WIN':a===undesired?'LOSE':'NO IMPACT', home: h===preferred?'WIN':h===undesired?'LOSE':'NO IMPACT', reason };
  }
  function rankConference(row) { const rows=conferenceRows(row.conferenceName).slice().sort((a,b)=>Number(b.points||0)-Number(a.points||0)||Number(b.wins||0)-Number(a.wins||0)); return rows.findIndex(x=>teamCode(x)===teamCode(row))+1; }
  function playoffLabel(row) {
    const model=raceModel(row.conferenceName); const code=teamCode(row); const d=model.divRanks.get(code);
    if (d?.rank<=3) return `Division ${d.rank}`;
    const idx=model.wild.findIndex(x=>teamCode(x)===code);
    if (idx===0) return 'Wild card 1'; if (idx===1) return 'Wild card 2';
    return 'Outside top 8';
  }
  function renderHero() {
    for (const [code,prefix] of [['SEA','sea'],['DET','det']]) {
      const r=standingsRow(code); if (!r) continue;
      const rank=rankConference(r), label=playoffLabel(r), gp=Number(r.gamesPlayed||0), pts=Number(r.points||0);
      $(`${prefix}Record`).textContent=`${r.wins||0}-${r.losses||0}-${r.otLosses||0} · ${gp} GP`;
      $(`${prefix}Rank`).textContent=`#${rank}`; $(`${prefix}Points`).textContent=pts; $(`${prefix}Playoff`).textContent=label==='Outside top 8'?'OUT':label.replace('Division ','D').replace('Wild card ','WC');
      $(`${prefix}Progress`).style.width=`${Math.max(4,Math.min(100,100-rank*2.8))}%`;
    }
  }
  function renderStandings() {
    const confs=[['Western Conference','Western'],['Eastern Conference','Eastern']];
    $('standingsGrid').innerHTML=confs.map(([title,key])=>{
      const rows=conferenceRows(key).slice().sort((a,b)=>Number(b.points||0)-Number(a.points||0)||Number(b.wins||0)-Number(a.wins||0));
      const divisions=[...new Set(rows.map(r=>r.divisionName||'Other'))];
      let body='';
      for(const div of divisions){const list=rows.filter(r=>(r.divisionName||'Other')===div).sort((a,b)=>Number(b.points||0)-Number(a.points||0)||Number(b.wins||0)-Number(a.wins||0));body+=`<tr class="division-break"><td colspan="7">${esc(div)}</td></tr>`;list.forEach(r=>{const code=teamCode(r),featured=['SEA','DET'].includes(code);body+=`<tr class="${featured?'featured':''}"><td><span class="standing-team"><span class="rank-cell">${rankConference(r)}</span><img src="${esc(teamLogo(r))}" alt="" onerror="this.style.visibility='hidden'"><b>${esc(code)}</b></span></td><td>${r.gamesPlayed??'—'}</td><td>${r.wins??'—'}</td><td>${r.losses??'—'}</td><td>${r.otLosses??'—'}</td><td><b>${r.points??'—'}</b></td><td>${Number(r.goalDifferential)>0?'+':''}${r.goalDifferential??'—'}</td></tr>`;});}
      return `<article class="conference-card"><div class="conference-title"><h3>${title}</h3><span>${rows.length} TEAMS</span></div><table class="standings-table"><thead><tr><th>Team</th><th>GP</th><th>W</th><th>L</th><th>OT</th><th>PTS</th><th>DIFF</th></tr></thead><tbody>${body||'<tr><td colspan="7">Standings unavailable</td></tr>'}</tbody></table></article>`;
    }).join('');
  }
  function playoffRows(conf) {
    const model=raceModel(conf); const groups=new Map();
    model.rows.forEach(r=>{const d=r.divisionName||'Other';if(!groups.has(d))groups.set(d,[]);groups.get(d).push(r);});
    let html='';
    for(const [div,list] of groups){list.sort((a,b)=>projectedPoints(b)-projectedPoints(a));html+=`<div class="playoff-block"><h4>${esc(div)} · Division leaders</h4>${list.slice(0,3).map((r,i)=>playoffTeam(r,`${i+1}`, 'seed')).join('')}</div>`;}
    html+=`<div class="playoff-block"><h4>Wild-card race · projected points</h4>${model.wild.slice(0,5).map((r,i)=>playoffTeam(r,i<2?`WC${i+1}`:`+${i-1}`,i<2?'wild':'bubble')).join('')}</div>`;
    return html;
  }
  function playoffTeam(r,tag,kind){return `<div class="playoff-team"><img src="${esc(teamLogo(r))}" alt="" onerror="this.style.visibility='hidden'"><strong>${esc(teamName(r))}</strong><small>${Number(r.points||0)} pts · ${Number(r.gamesPlayed||0)} GP</small><span class="seed-tag ${kind==='wild'?'wild-tag':kind==='bubble'?'bubble-tag':''}">${esc(tag)}</span></div>`;}
  function renderPlayoff(){ $('playoffGrid').innerHTML=[['Western Conference','Western'],['Eastern Conference','Eastern']].map(([t,c])=>`<article class="playoff-conference"><div class="conference-title"><h3>${t}</h3><span>PROJECTED RACE</span></div>${playoffRows(c)}</article>`).join(''); }
  function findDay(date) { return state.scheduleDays.find(d=>d.date===date); }
  function formatGameTime(g) { if(isFinal(g))return 'FINAL'; if(isLive(g))return 'LIVE NOW'; const raw=g.startTimeUTC||g.startTime||g.gameDate; if(!raw)return 'TIME TBA'; const d=new Date(raw); return new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',hour:'numeric',minute:'2-digit'}).format(d)+' PT'; }
  function resultText(g,t) { const {away,home}=getGameTeams(g); const code=teamCode(t); if(isFinal(g)||isLive(g)){const score=t===away?away.score:t===home?home.score:null;return score??'';} return ''; }
  function renderGameCard(g) {
    const {away,home}=getGameTeams(g), a=teamCode(away), h=teamCode(home);
    const det=impactFor('DET',g), sea=impactFor('SEA',g);
    const final=isFinal(g), live=isLive(g), status=final?'FINAL':live?'LIVE':(g.gameState==='FUT'?'UPCOMING':gameState(g)||'SCHEDULED');
    const detA=final?'FINAL':det.away,detH=final?'FINAL':det.home,seaA=final?'FINAL':sea.away,seaH=final?'FINAL':sea.home;
    const gameId=g.id||g.gameId||'';
    const homeScore=home.score,awayScore=away.score;
    const score=(final||live)?`<small>${awayScore??0} – ${homeScore??0}</small>`:'';
    const reason=[det.reason,sea.reason].filter(Boolean).join(' ');
    const stateClass=live?'live':final?'final':'';
    return `<article class="game-card ${live?'live-card':''} ${final?'final-card':''}" data-game="${esc(gameId)}"><div class="game-top"><span class="game-time">${esc(formatGameTime(g))} ${score}</span><span class="game-state ${stateClass}">${esc(status)}</span></div><div class="game-teams"><div></div><div class="game-column-head det-head">DETROIT</div><div class="game-column-head sea-head">SEATTLE</div><div class="team-name"><img src="${esc(teamLogo(away))}" alt="" onerror="this.style.visibility='hidden'"><span>${esc(teamName(away))}</span><small>${awayScore??''}</small></div><div class="interest-cell">${pill(detA)}</div><div class="interest-cell">${pill(seaA)}</div><div class="team-name"><img src="${esc(teamLogo(home))}" alt="" onerror="this.style.visibility='hidden'"><span>${esc(teamName(home))}</span><small>${homeScore??''}</small></div><div class="interest-cell">${pill(detH)}</div><div class="interest-cell">${pill(seaH)}</div></div><div class="game-reason">${final?'Final score recorded. Standings refresh after completed games.':esc(reason)}</div></article>`;
  }
  function pill(value) { let cls='none', label=value; if(value==='WIN')cls='win';else if(value==='LOSE')cls='lose';else if(value==='NO CLEAR EDGE')cls='edge';else if(value==='FINAL')cls='final'; return `<span class="interest ${cls}">${esc(label)}</span>`; }
  function renderSchedule() {
    const day=findDay(state.selectedDate); const strip=$('dayStrip');
    if(!state.scheduleDays.length){$('gamesList').innerHTML='<div class="empty-card">No schedule data is available yet. Try refreshing.</div>';return;}
    strip.innerHTML=state.scheduleDays.map(d=>`<button class="day-chip ${d.date===state.selectedDate?'active':''}" data-date="${esc(d.date)}"><strong>${esc(fmtDate(d.date,{weekday:'short'}))}</strong><span>${Number(d.numberOfGames??d.games?.length??0)} games · ${esc(fmtDate(d.date,{month:'short',day:'numeric'}))}</span></button>`).join('');
    strip.querySelectorAll('[data-date]').forEach(b=>b.addEventListener('click',()=>{state.selectedDate=b.dataset.date; $('datePicker').value=state.selectedDate;renderSchedule();}));
    const games=day?.games||[]; $('scheduleSummary').innerHTML=`<span><b>${games.length}</b> NHL games · ${esc(fmtDate(state.selectedDate,{weekday:'long',month:'long',day:'numeric'}))}</span><span>Times shown in Pacific Time</span>`;
    $('gamesList').innerHTML=games.length?games.map(renderGameCard).join(''):'<div class="empty-card">No NHL games scheduled for this date.</div>';
  }
  function renderAll(){renderHero();renderStandings();renderPlayoff();renderSchedule();}
  function setStatus(text,kind=''){ $('dataStatus').textContent=text; $('dataStatus').parentElement.className=`live-indicator ${kind}`; }
  function setUpdated(date){state.lastUpdated=date;$('lastUpdated').textContent=date?`Updated ${new Intl.DateTimeFormat('en-US',{hour:'numeric',minute:'2-digit',timeZone:'America/Los_Angeles'}).format(date)} PT`:'Waiting for data';}
  function showToast(message){const t=$('toast');t.textContent=message;t.classList.add('show');setTimeout(()=>t.classList.remove('show'),2600);}
  async function loadStandings(){const j=await getJson('/standings/now');const rows=parseStandings(j);if(!rows.length)throw new Error('Standings feed returned no teams');state.standings=rows;cacheWrite(STORAGE.standings,rows);}
  async function loadSchedule(date){const j=await getJson(`/schedule/${date}`);const days=parseSchedule(j);if(!days.length)throw new Error('Schedule feed returned no dates');state.scheduleDays=days;cacheWrite(STORAGE.schedule,days);if(!findDay(state.selectedDate)){const closest=days.find(d=>d.date>=state.selectedDate)||days[0];state.selectedDate=closest.date;$('datePicker').value=state.selectedDate;} }
  async function refresh({quiet=false}={}){
    if(state.loading)return;state.loading=true;$('refreshBtn').classList.add('is-loading');if(!quiet)setStatus('UPDATING NHL DATA');
    const jobs=await Promise.allSettled([loadStandings(),loadSchedule(state.selectedDate)]);
    const ok=jobs.some(x=>x.status==='fulfilled');
    if(state.standings.length)renderAll();
    const now=new Date();if(ok){state.source='live';cacheWrite(STORAGE.updated,now.toISOString());setUpdated(now);setStatus('NHL DATA CONNECTED','live');if(!quiet)showToast('NHL data refreshed');}
    else if(state.standings.length||state.scheduleDays.length){state.source='cache';setStatus('SHOWING LAST SAVED DATA','error');if(!quiet)showToast('Could not refresh. Showing saved data.');}
    else {setStatus('DATA CONNECTION FAILED','error');$('gamesList').innerHTML='<div class="empty-card">Live NHL data could not be reached. Check your connection and try refresh again.</div>';}
    if(jobs.some(x=>x.status==='rejected'))console.warn('NHL data refresh issue',jobs.filter(x=>x.status==='rejected').map(x=>x.reason));
    state.loading=false;$('refreshBtn').classList.remove('is-loading');
  }
  function useCache(){const s=cacheRead(STORAGE.standings),d=cacheRead(STORAGE.schedule),u=cacheRead(STORAGE.updated);if(s?.length)state.standings=s;if(d?.length)state.scheduleDays=d;if(u){setUpdated(new Date(u));}if(state.standings.length||state.scheduleDays.length){renderAll();setStatus('SHOWING SAVED DATA','error');}}
  function setView(view){state.activeView=view;document.querySelectorAll('.nav-tab').forEach(b=>b.classList.toggle('active',b.dataset.view===view));document.querySelectorAll('.view').forEach(v=>v.classList.toggle('active',v.id===`view-${view}`));}
  function init(){
    $('datePicker').value=state.selectedDate;
    document.querySelectorAll('.nav-tab').forEach(b=>b.addEventListener('click',()=>setView(b.dataset.view)));
    $('refreshBtn').addEventListener('click',()=>refresh());
    $('datePicker').addEventListener('change',async e=>{state.selectedDate=e.target.value||localDate();await loadSchedule(state.selectedDate).then(renderSchedule).catch(()=>showToast('Could not load that schedule date.'));});
    $('prevWeek').addEventListener('click',()=>changeDate(-7));$('nextWeek').addEventListener('click',()=>changeDate(7));
    window.addEventListener('online',()=>refresh({quiet:true}));
    if('serviceWorker' in navigator)window.addEventListener('load',()=>navigator.serviceWorker.register('./sw.js').catch(()=>{}));
    window.setInterval(()=>{ if(document.visibilityState==='visible' && navigator.onLine) refresh({quiet:true}); }, 60000);
    document.addEventListener('visibilitychange',()=>{ if(document.visibilityState==='visible' && navigator.onLine) refresh({quiet:true}); });
    window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();state.installPrompt=e;$('installBtn').hidden=false;});
    $('installBtn').addEventListener('click',async()=>{if(!state.installPrompt)return;state.installPrompt.prompt();await state.installPrompt.userChoice;state.installPrompt=null;$('installBtn').hidden=true;});
    useCache();refresh({quiet:true});
  }
  async function changeDate(amount){const next=addDays(state.selectedDate,amount);state.selectedDate=next;$('datePicker').value=next;try{await loadSchedule(next);renderSchedule();}catch{showToast('Could not load that schedule week.');}}
  init();
})();
