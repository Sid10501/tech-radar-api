// Everything returned by the planner is plain, untrusted text.
export const IDEA_PANEL = String.raw`
<section id="ideas" hidden>
  <div class="panel-head"><h1>Idea planner</h1><button type="button" class="secondary" id="ideaRefresh">Refresh</button></div>
  <p id="ideaState" role="status" aria-live="polite"></p>
  <details class="panel" id="plannerForm">
  <summary>Choose a finding or write a question</summary>
  <form id="ideaForm" hidden>
    <label for="ideaChoice">Choose a finding</label>
    <select id="ideaChoice"></select>
    <p id="ideaSummary" class="hint"></p>
    <div id="ownIdea" hidden>
      <label for="ideaText">What would you like to test?</label>
      <textarea id="ideaText" minlength="8" maxlength="2000" placeholder="Can I turn a saved reel into a list of working links?"></textarea>
    </div>
    <p class="hint">Claude receives the selected title and summary or the idea you type. Leave out secrets. One paid attempt per UTC day, shared with automatic planning.</p>
    <button id="ideaRun">Draft a private experiment</button>
  </form>
  </details>
  <h2>Private drafts</h2>
  <p class="hint">Check the comparison and success criteria. Saving a plan does not run or publish it.</p>
  <div id="ideaDrafts"></div>
</section>`;

export const IDEA_SCRIPT = String.raw`
let planning = false, ideaRequest = 0;
async function showIdeas(){
  const request=++ideaRequest;
  const info=el('ideaState'), form=el('ideaForm'), choice=el('ideaChoice');
  info.textContent='Checking saved findings…';
  try{
    const data=await api('/api/lab/ideas');
    if(request!==ideaRequest)return;
    const previous=form.hidden?null:choice.value;
    const mode=data.mode==='off'?'Preview only':data.mode==='daily'?'Daily planning':'Manual planning';
    info.textContent=mode+' · '+data.count+' eligible findings. '+
      (data.usedToday?'Next draft available at midnight UTC.':data.mode==='off'?'Set IDEA_AGENT_MODE to manual or daily to enable drafting.':!data.configured?'Check the model key.':'One attempt available today.');
    form.hidden=false;
    choice.replaceChildren();
    for(const item of data.candidates)choice.add(new Option(item.title,item.findingId));
    choice.add(new Option('Write my own idea',''));
    if(previous!==null&&(!previous||data.candidates.some(c=>c.findingId===previous)))choice.value=previous;
    choice.onchange=()=>{
      const item=data.candidates.find(i=>i.findingId===choice.value);
      el('ownIdea').hidden=!!item;
      el('ideaText').disabled=!!item;
      el('ideaText').required=!item;
      el('ideaSummary').textContent=item?item.reason+' · '+item.summary:'';
    };
    choice.onchange();
    el('ideaRun').disabled=planning||data.mode==='off'||!data.configured||data.usedToday;
    const list=el('ideaDrafts');list.replaceChildren();
    if(!data.recent.length){
      list.append(node('p','No drafts yet. Choose a finding above or bring a suggested test over from the inbox.','panel'));
      el('plannerForm').open=true;
    }
    for(const item of data.recent){
      const row=node('details',undefined,'panel');
      row.open=item===data.recent[0];
      row.append(node('summary',item.date+' · '+(item.draft?.title || (item.status==='planning'?'Drafting…':'Draft failed'))));
      if(!item.draft)row.append(node('p',item.status==='planning'?'Refresh in a moment to see the result.':'No usable plan was saved. The next attempt is available at midnight UTC.'));
      if(item.draft){
        for(const [key,label] of [['problem','Who has the problem?'],['question','Question'],['baseline','Compare with'],['prototype','Smallest test'],['successCriteria','Success'],['stopIf','Stop if']]){
          row.append(node('strong',label),node('p',item.draft[key]));
        }
        const copy=node('button','Copy experiment plan','secondary');
        copy.type='button';copy.onclick=async()=>{try{await navigator.clipboard.writeText(Object.values(item.draft).join('\n\n'));copy.textContent='Copied'}catch{copy.textContent='Select the text above to copy it'}};
        row.append(copy);
        if(item.findingId){
          const existing=state.briefs.find(brief=>brief.findingIds.includes(item.findingId));
          if(existing)row.append(link('/lab?brief='+encodeURIComponent(existing.id),'Open saved experiment'));
          else{
            const accept=node('button','Mark Try and save private experiment');
            accept.type='button';
            accept.onclick=async()=>{
              accept.disabled=true;
              try{
                const saved=await api('/api/lab/ideas/accept','POST',{date:item.date,decision:'Try'});
                accept.replaceWith(link('/lab?brief='+encodeURIComponent(saved.briefId),'Open saved experiment'));
                await load();
              }catch(error){info.textContent=error.message}
            };
            row.append(accept);
          }
        }
      }
      if(item.findingId)row.append(node('br'),link('/?finding='+encodeURIComponent(item.findingId),'Review the original finding'));
      list.append(row);
    }
  }catch(error){if(request===ideaRequest){form.hidden=true;info.textContent=error.message}}
}
el('ideaRefresh').onclick=showIdeas;
el('ideaForm').onsubmit=async event=>{
  event.preventDefault();
  if(planning)return;
  planning=true;el('ideaRun').disabled=true;
  const findingId=el('ideaChoice').value;
  el('ideaState').textContent='Drafting your experiment…';
  try{
    await api('/api/lab/ideas','POST',findingId?{findingId}:{idea:el('ideaText').value});
    planning=false;
    await showIdeas();
    const first=el('ideaDrafts').querySelector('details');if(first){first.open=true;first.scrollIntoView({block:'center'})}void showSources();
  }catch(error){el('ideaState').textContent=error.message+' Refresh to check today’s slot.'}
  finally{planning=false}
};`;
