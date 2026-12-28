import { PROJECT_PANEL, PROJECT_SCRIPT } from "./projectPanel.js";

export const SOURCE_PANEL = String.raw`
<section id="inbox" hidden>
  <div class="panel-head"><h1>Research inbox</h1><button class="secondary" id="refreshInbox">Refresh</button></div>
  <div class="inbox-line">
    <p id="sourceStatus" role="status" aria-live="polite">Checking your sources…</p>
    <button type="button" id="toggleSources" aria-controls="sourceSettings" aria-expanded="false">Sources &amp; budget</button>
  </div>
  <div id="sourceSettings" hidden>
    <div class="split">
      <div class="panel" id="connections">
        <h2>Sources</h2>
        <strong>Newsletters</strong>
        <p id="mailState"></p>
        <div id="mailChecks"></div>
        <strong>X research</strong>
        <p id="xState"></p>
        <form id="xForm" hidden>
          <label for="xTopic">Public search · one to six words</label>
          <input id="xTopic" list="xTopics" minlength="2" maxlength="60" placeholder="AI invoicing" required>
          <datalist id="xTopics"></datalist>
          <p class="hint">Only this search and configured filters go to X. One paid request per UTC day, shared with automatic searches.</p>
          <button id="xSearch">Search X once</button>
        </form>
        <details><summary>How this works</summary>
          <p>Each newsletter note focuses on one useful story. Suggested tests are proposals. You decide what to save.</p>
          <p>Inbox items expire after 14 days. Dismissing one only removes it here. Radar never publishes these previews.</p>
        </details>
      </div>
      <div class="panel budget">
        <h2>Automation budget</h2>
        <strong id="remaining"></strong>
        <progress id="budgetMeter" aria-label="Monthly allowance reserved"></progress>
        <p id="sourceBudget"></p>
        <p>Covers idea drafts, X searches and automatic GitHub follow-ups. Actual charges may differ.</p>
      </div>

    </div>
  </div>
  ${PROJECT_PANEL}
  <div class="reader" id="reader">
    <div class="queue">
      <div id="filters">
        <input type="search" id="sourceSearch" aria-label="Search your inbox" placeholder="Search inbox">
        <select id="sourceFilter" aria-label="Filter inbox"><option value="all">All</option><option value="tests">With a test</option><option value="email">Email</option><option value="x">X</option></select>
      </div>
      <div id="sourceGroups"></div>
    </div>
    <article id="reading" tabindex="-1" aria-label="Selected story"></article>
  </div>
</section>`;

export const SOURCE_SCRIPT = String.raw`
${PROJECT_SCRIPT}
const sourceStatus=el('sourceStatus');
let sourceData=null, sourceRequest=0, selectedSource=null;
el('toggleSources').onclick=()=>{
  const panel=el('sourceSettings');
  panel.hidden=!panel.hidden;
  el('toggleSources').setAttribute('aria-expanded',String(!panel.hidden));
};
function reportSourceError(err){
  sourceStatus.textContent=err.message;
  sourceStatus.scrollIntoView({block:'center'});
}
function sourceTitle(item){
  if(item.kind==='x')return item.source;
  if(item.source==='tldrnewsletter.com')return 'TLDR';
  if(item.source==='newsletter.thelegalwire.ai')return 'The Legal Wire';
  if(item.source==='daily.therundown.ai')return 'The Rundown AI';
  if(item.source==='newsletter.agentmail.to')return 'AgentMail';
  return item.source;
}
function issueDate(date){
  return new Date(date).toLocaleDateString('en-US',{month:'short',day:'numeric',timeZone:'UTC'});
}
function renderReader(item){
  const pane=el('reading');pane.replaceChildren();
  if(!item)return;
  const back=node('button','← All stories','back secondary');
  back.onclick=()=>{
    el('reader').classList.remove('viewing');
    el('sourceGroups').querySelector('[aria-current]')?.focus();
  };
  const byline=node('div',sourceTitle(item)+'  /  '+issueDate(item.date)+(item.mailbox?'  /  '+item.mailbox:''),'byline');
  pane.append(back,byline,node('h2',item.headline||item.title));
  if(item.insight) pane.append(node('p',item.insight,'story-copy'));
  else pane.append(node('p',item.excerpt,'story-copy'));
  const proposal=item.nextStep||item.question;
  if(proposal){
    const block=node('div',undefined,'proposal');
    block.append(node('h3','A test to try'),node('p',proposal));
    const saved=state.briefs.find(b=>b.inboxItemId===item.id);
    const plan=node('button',saved?'Open saved experiment':'Plan this test');
    plan.onclick=()=>planFromInbox(item,saved);
    block.append(plan);
    pane.append(block);
  }
  const footer=node('footer');
  if(item.headline && item.headline!==item.title)footer.append(node('div',item.title,'hint'));
  const tools=node('div',undefined,'tools');
  if(item.kind==='x' && item.url)tools.append(link(item.url,'Open post on X'));
  if(item.kind==='email' && item.gmailId && item.url?.startsWith('https://mail.google.com/mail/u/?authuser=')){
    const original=link(item.url,'Open original in Gmail');original.referrerPolicy='no-referrer';tools.append(original);
  }
  const dismiss=node('button','Dismiss from Radar','quiet');
  dismiss.onclick=async()=>{
    dismiss.disabled=true;
    try{
      await api('/api/lab/inbox/dismiss','POST',{ids:[item.id]});
      el('reader').classList.remove('viewing');
      await showSources();
    }catch(error){reportSourceError(error);dismiss.disabled=false}
  };
  tools.append(dismiss);footer.append(tools);pane.append(footer);
}
function renderSources(){
  if(!sourceData)return;
  const query=el('sourceSearch').value.trim().toLowerCase(),filter=el('sourceFilter').value;
  const items=sourceData.groups.flatMap(g=>g.items.map(item=>({...item,question:g.question,topic:g.name})))
    .filter(i=>(filter==='all'||(filter==='tests'&&!!(i.question||i.nextStep))||i.kind===filter)&&
    [i.title,i.source,sourceTitle(i),i.excerpt,i.headline,i.insight,i.nextStep,i.topic].some(v=>v?.toLowerCase().includes(query)))
    .sort((a,b)=>b.date.localeCompare(a.date));
  const total=sourceData.total;
  const count=items.length;
  sourceStatus.textContent=(count===total?count:count+' of '+total)+(count===1?' story':' stories')+' · '+items.filter(i=>i.insight).length+' with takeaways';
  const list=el('sourceGroups');
  list.replaceChildren();
  if(!count)list.append(node('p',total?'No matches. Try a different search.':'No stories yet. Check Sources & budget.','empty'));
  const current=items.find(i=>i.id===selectedSource)||items[0];
  selectedSource=current?.id;
  for(const item of items){
    const row=node('button',undefined,'story');
    row.append(node('span',sourceTitle(item)+'  /  '+issueDate(item.date),'byline'),node('strong',item.headline||item.title));
    if(item===current)row.setAttribute('aria-current','true');
    row.onclick=()=>{
      list.querySelector('[aria-current]')?.removeAttribute('aria-current');
      row.setAttribute('aria-current','true');
      selectedSource=item.id;
      renderReader(item);el('reader').classList.add('viewing');
      if(window.matchMedia('(max-width:740px)').matches)el('reading').focus();
    };
    list.append(row);
  }
  renderReader(current);
}
el('sourceSearch').oninput=renderSources;
el('sourceFilter').onchange=renderSources;
async function showSources(){
  const request=++sourceRequest;
  try{
    const data=await api('/api/lab/inbox'), x=data.x;
    if(request!==sourceRequest)return;
    sourceData=data;
    const dollars=cents=>'$'+(cents/100).toFixed(2);
    const b=data.budget;
    el('remaining').textContent=dollars(b.remaining)+' left';
    el('budgetMeter').max=b.limit||1;el('budgetMeter').value=b.reserved;
    el('sourceBudget').textContent=dollars(b.reserved)+' of '+dollars(b.limit)+' USD reserved for '+b.month+' (UTC).';
    const issues=data.groups.flatMap(g=>g.items).filter(i=>i.kind==='email').sort((a,b)=>b.date.localeCompare(a.date));
    el('mailState').textContent=data.mailEnabled?'Accepting previews from '+data.senderCount+' approved '+(data.senderCount===1?'address.':'addresses.')+(issues.length?' Latest issue dated '+issues[0].date.slice(0,10)+'.':' No recent issues.'):'Off. Configure approved senders and the intake token.';
    const checks=el('mailChecks');
    checks.replaceChildren();
    if(data.mailEnabled) for(const name of ['personal','professional']){
      const row=document.createElement('p');
      const check=data.mailChecks?.[name];
      const overdue=check && Date.now()-Date.parse(check.date)>36*3600_000;
      const label=name==='personal'?'Personal':'Professional';
      row.textContent=label+' · '+(!check?'Waiting for first check':
        (overdue?'Overdue · last checked ':'Checked ')+new Date(check.date).toLocaleString()+
        ' · '+(check.submitted?check.submitted+' submitted, including repeats':'No eligible issues'));
      checks.appendChild(row);
    }
    const state=x.daily?'One topic per day · '+x.topics.join(', '):'Manual search';
    const last=x.last?' Last request · '+x.last.date+' · '+x.last.topic+' · '+x.last.status+(x.last.status==='complete'?' ('+x.last.count+' matches)':'')+'.':'';
    el('xState').textContent=x.enabled?state+(x.handles.length?' · '+x.handles.join(', '):'')+'.'+last+(x.used?' Next slot at midnight UTC.':''):'Waiting for X access. The daily search needs a bearer token in Railway.';
    el('xTopics').replaceChildren(...x.topics.map(t=>new Option(t,t)));
    el('xForm').hidden=!x.enabled||x.used;
    renderSources();
    void refreshProjects(request);
  }catch(error){if(request===sourceRequest)reportSourceError(error)}
}
el('refreshInbox').onclick=()=>{el('reader').classList.remove('viewing');showSources()};
el('xForm').onsubmit=async event=>{
  event.preventDefault();
  el('xSearch').disabled=true;
  try{await api('/api/lab/inbox/search','POST',{topic:el('xTopic').value});await showSources()}
  catch(error){await showSources();reportSourceError(error)}
  finally{el('xSearch').disabled=false}
};`;
