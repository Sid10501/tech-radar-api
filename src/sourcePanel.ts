export const SOURCE_PANEL = String.raw`
<section id="inbox" hidden>
  <div class="split">
    <div>
      <div class="panel-head"><h1>Research inbox</h1><button class="secondary" id="refreshInbox">Refresh</button></div>
      <p id="sourceStatus" role="status" aria-live="polite">Checking your sources…</p>
      <div id="filters">
        <input type="search" id="sourceSearch" aria-label="Search your inbox" placeholder="Search by topic, source or headline">
        <select id="sourceFilter" aria-label="Filter inbox"><option value="all">All sources</option><option value="tests">With a test</option><option value="email">Newsletters</option><option value="x">X posts</option></select>
      </div>
      <div id="sourceGroups"></div>
    </div>
    <aside>
      <div class="panel" id="connections">
        <h2>Sources</h2>
        <strong>Newsletters</strong>
        <p id="mailState"></p>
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
          <p>Matching words suggest a test. Check the original before acting. A repeated story can still come from a single source.</p>
          <p>Previews expire after 14 days. Dismissing one only removes it here. Radar never publishes these previews.</p>
        </details>
      </div>
      <div class="panel budget">
        <h2>Automation budget</h2>
        <strong id="remaining"></strong>
        <progress id="budgetMeter" aria-label="Monthly allowance reserved"></progress>
        <p id="sourceBudget"></p>
        <p>Covers idea drafts, X searches and automatic GitHub follow-ups. Actual charges may differ.</p>
      </div>
    </aside>
  </div>
</section>`;

export const SOURCE_SCRIPT = String.raw`
const sourceStatus=el('sourceStatus');
let sourceData=null, sourceRequest=0;
function reportSourceError(err){
  sourceStatus.textContent=err.message;
  sourceStatus.scrollIntoView({block:'center'});
}
async function openQuestion(question){
  const text=el('ideaText');
  if(text.value.trim() && text.value!==question && !confirm('Replace the unsaved question in your planner?'))return;
  if(planning)throw new Error('A draft is in progress. Try again when it finishes.');
  if(el('ideaForm').hidden)await showIdeas();
  if(el('ideaForm').hidden)throw new Error('Open the idea planner to check its connection.');
  const choice=el('ideaChoice');
  choice.value='';choice.onchange();
  text.value=question;
  location.hash='ideas';
  showView();
  el('plannerForm').open=true;
  text.focus();
}
function addSourceGroup(group,index){
  const card=node('details',undefined,'panel');
  card.open=index===0;
  const origins=new Set(group.items.map(i=>i.source));
  const count=group.items.length;
  card.append(node('summary',group.name+' · '+count+(count===1?' item':' items')));
  if(group.question) {
    const terms=Array.from(new Set(group.items.map(x=>x.match).filter(Boolean))).slice(0,4);
    const n=origins.size;
    card.append(node('div',n+(n===1?' source':' sources')+' mentioned “'+terms.join('”, “')+'”','meta'));
    const box=node('div',undefined,'question');
    box.append(node('p',group.question));
    const edit=node('button','Review in idea planner');
    edit.onclick=async()=>{
      edit.disabled=true;
      try{await openQuestion(group.question)}
      catch(error){reportSourceError(error)}
      finally{edit.disabled=false}
    };
    box.append(edit,node('span','Only this suggested question carries over. No model call until you request a draft.','hint'));
    card.append(box);
  }
  for(const item of group.items){
    const row=node('div',undefined,'card');
    row.append(node('div',item.source+' · '+item.date.slice(0,10),'meta'),node('strong',item.title),node('p',item.excerpt));
    const tools=node('div',undefined,'tools');
    if(item.kind==='x')tools.append(link(item.url,'Read post on X'));
    else {
      const copy=node('button','Copy subject for Gmail','secondary');
      copy.onclick=async()=>{try{await navigator.clipboard.writeText(item.title);copy.textContent='Copied'}catch{copy.textContent='Select the subject above to copy it'}};
      tools.append(copy);
    }
    const dismiss=node('button','Dismiss from Radar','secondary');
    dismiss.onclick=async()=>{
      dismiss.disabled=true;
      try{await api('/api/lab/inbox/dismiss','POST',{ids:[item.id]});await showSources()}
      catch(error){reportSourceError(error);dismiss.disabled=false}
    };
    tools.append(dismiss);row.append(tools);card.append(row);
  }
  el('sourceGroups').append(card);
}
function renderSources(){
  if(!sourceData)return;
  const query=el('sourceSearch').value.trim().toLowerCase(), filter=el('sourceFilter').value;
  const groups=sourceData.groups.filter(g=>filter!=='tests'||g.question).map(g=>({
    ...g,items:g.items.filter(i=>
      (filter==='all'||filter==='tests'||i.kind===filter)&&
      [g.name,i.source,i.title,i.excerpt].some(v=>v.toLowerCase().includes(query)))
  })).filter(g=>g.items.length);
  const count=groups.filter(g=>g.question).length;
  const shown=groups.reduce((n,g)=>n+g.items.length,0);
  sourceStatus.textContent=(shown===sourceData.total?shown+' saved':shown+' of '+sourceData.total+' shown')+' · '+count+(count===1?' suggested test':' suggested tests');
  const list=el('sourceGroups');
  list.replaceChildren();
  if(!shown)list.append(node('p',sourceData.total?'No matches. Try clearing the search or changing the filter.':'No recent items. Newsletters and X posts will appear here once they arrive.','panel'));
  groups.forEach(addSourceGroup);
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
    const state=x.daily?'One topic per day · '+x.topics.join(', '):'Manual search';
    const last=x.last?' Last request · '+x.last.date+' · '+x.last.topic+' · '+x.last.status+(x.last.status==='complete'?' ('+x.last.count+' matches)':'')+'.':'';
    el('xState').textContent=x.enabled?state+(x.handles.length?' · '+x.handles.join(', '):'')+'.'+last+(x.used?' Next slot at midnight UTC.':''):'Off. Check the X API token and search settings in Railway.';
    el('xTopics').replaceChildren(...x.topics.map(t=>new Option(t,t)));
    el('xForm').hidden=!x.enabled||x.used;
    renderSources();
  }catch(error){if(request===sourceRequest)reportSourceError(error)}
}
el('refreshInbox').onclick=showSources;
el('xForm').onsubmit=async event=>{
  event.preventDefault();
  el('xSearch').disabled=true;
  try{await api('/api/lab/inbox/search','POST',{topic:el('xTopic').value});await showSources()}
  catch(error){await showSources();reportSourceError(error)}
  finally{el('xSearch').disabled=false}
};`;
