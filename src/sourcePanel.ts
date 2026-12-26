export const SOURCE_PANEL = String.raw`
<details class="panel" id="inbox" style="overflow-wrap:anywhere">
  <summary><strong>Research inbox</strong> · Newsletters and X</summary>
  <p id="sourceStatus" role="status" aria-live="polite"></p>
  <p class="hint" id="sourceBudget"></p>
  <div id="sourceGroups"></div>
  <details><summary>Search public posts on X</summary>
    <p id="xState"></p>
    <form id="xForm" hidden>
      <label for="xTopic">Public search · one to six words</label>
      <input id="xTopic" list="xTopics" minlength="2" maxlength="60" placeholder="AI invoicing" required>
      <datalist id="xTopics"></datalist>
      <p class="hint">Sends only this search and configured filters to X. One potentially billable request per UTC day, shared with automatic searches.</p>
      <button id="xSearch">Search X once</button>
    </form>
  </details>
  <p class="hint">Private for 14 days. Snippets and posts are leads. Check the original before relying on a claim.</p>
  <button class="secondary" id="refreshInbox">Refresh inbox</button>
</details>`;

export const SOURCE_SCRIPT = String.raw`
const sourceStatus=el('sourceStatus');
function reportSourceError(err){
  sourceStatus.textContent=err.message;
  sourceStatus.scrollIntoView({block:'center'});
}
function openQuestion(question){
  if(!el('ideas').open){el('ideas').dataset.loaded='true';el('ideas').open=true}
  const choice=el('ideaChoice');
  choice.value='';choice.onchange();
  el('ideaText').value=question;
  el('ideaText').focus();
}
function addSourceGroup(group,index){
  const card=node('details');
  card.open=index===0 && !!group.question;
  card.append(node('summary',group.name+' · '+group.items.length));
  if(group.question) {
    const terms=Array.from(new Set(group.items.map(x=>x.match).filter(Boolean))).slice(0,4);
    card.append(node('p','Matched “'+terms.join('”, “')+'”','hint'),node('p',group.question));
    const edit=node('button','Review question in planner');
    edit.onclick=async()=>{
      edit.disabled=true;
      try{
        if(!el('ideaText').disabled && el('ideaText').value.trim() && el('ideaText').value!==group.question){
          if(!confirm('Replace the unsaved question in your planner?'))return;
        }
        await showIdeas();
        if(el('ideaForm').hidden)throw new Error('Open the idea planner to check its connection.');
        openQuestion(group.question);
      }catch(error){reportSourceError(error)}
      finally{edit.disabled=false}
    };
    card.append(edit,node('p','Only the question carries over. Edit it before requesting a paid draft.','hint'));
  }
  const sources=node('details');
  sources.append(node('summary','Review sources ('+group.items.length+')'));
  if(!group.question)sources.open=true;
  for(const item of group.items){
    const row=node('div',undefined,'card');
    row.append(node('div',item.source+' · '+item.date.slice(0,10),'meta'),node('strong',item.title),node('p',item.excerpt));
    if(item.kind==='x')row.append(link(item.url,'Read post on X'));
    else {
      const copy=node('button','Copy subject for Gmail','secondary');
      copy.onclick=async()=>{try{await navigator.clipboard.writeText(item.title);copy.textContent='Copied'}catch{copy.textContent='Select the subject above to copy'}};
      row.append(copy);
    }
    const dismiss=node('button','Dismiss from Radar','secondary');
    dismiss.onclick=async()=>{
      dismiss.disabled=true;
      try{await api('/api/lab/inbox/dismiss','POST',{ids:[item.id]});await showSources()}
      catch(error){reportSourceError(error);dismiss.disabled=false}
    };
    row.append(dismiss);sources.append(row);
  }
  card.append(sources);el('sourceGroups').append(card);
}
async function showSources(){
  try{
    const data=await api('/api/lab/inbox'), x=data.x;
    const dollars=cents=>'$'+(cents/100).toFixed(2);
    const budget=data.budget;
    el('sourceBudget').textContent=budget.month+' UTC · '+dollars(budget.reserved)+' of '+dollars(budget.limit)+' USD reserved for drafts, X and automatic GitHub follow-ups. Provider charges may differ.';
    const count=data.groups.filter(g=>g.question).length;
    sourceStatus.textContent=data.total+' saved · '+count+(count===1?' suggested test. ':' suggested tests. ')+(data.mailEnabled?'Newsletter intake enabled.':'Newsletter intake off.');
    el('sourceGroups').replaceChildren();
    data.groups.forEach(addSourceGroup);
    const state=x.daily?'Daily watch · '+x.topics.join(', '):'Manual search';
    const last=x.last?' Last request · '+x.last.date+' · '+x.last.topic+' · '+x.last.status+(x.last.status==='complete'?' ('+x.last.count+' matches)':'')+'.':'';
    el('xState').textContent=x.enabled?state+(x.handles.length?' · '+x.handles.join(', '):'')+'.'+last+(x.used?' Next slot at midnight UTC.':''):'Off. Configure an X API token and search mode to enable.';
    el('xTopics').replaceChildren(...x.topics.map(t=>new Option(t,t)));
    el('xForm').hidden=!x.enabled||x.used;
  }catch(error){reportSourceError(error)}
}
el('inbox').ontoggle=()=>{if(el('inbox').open)showSources()};
el('refreshInbox').onclick=showSources;
el('xForm').onsubmit=async event=>{
  event.preventDefault();
  el('xSearch').disabled=true;
  try{await api('/api/lab/inbox/search','POST',{topic:el('xTopic').value});await showSources()}
  catch(error){await showSources();reportSourceError(error)}
  finally{el('xSearch').disabled=false}
};`;
