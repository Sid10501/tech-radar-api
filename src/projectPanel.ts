export const PROJECT_PANEL = String.raw`
  <details id="projectResearch" hidden>
    <summary id="projectTitle">Project matches</summary>
    <div id="projectList"></div>
  </details>`;

export const PROJECT_SCRIPT = String.raw`
let projectData=null;
async function refreshProjects(request){
  projectData=null;
  renderProjects();
  if(!sourceData.researchEnabled || !sourceData.total)return;
  try{
    const data=await api('/api/lab/inbox/research');
    if(request!==sourceRequest)return;
    projectData=data;
  }catch{
    if(request!==sourceRequest)return;
    projectData={status:'unavailable',suggestions:[]};
  }
  renderProjects();
}
function openProjectStory(id){
  selectedSource=id;
  el('projectResearch').open=false;
  el('sourceSearch').value='';
  el('sourceFilter').value='all';
  renderSources();
  el('reader').classList.add('viewing');
  el('reading').focus();
  el('reading').scrollIntoView({block:'start'});
}
function renderProjects(){
  const panel=el('projectResearch'), list=el('projectList');
  list.replaceChildren();
  panel.hidden=!projectData || projectData.status==='off';
  if(panel.hidden)return;
  const stories=new Map(sourceData.groups.flatMap(g=>g.items).map(i=>[i.id,i]));
  const matches=projectData.suggestions.filter(m=>stories.has(m.stories[0].id)&&
    !state.briefs.some(b=>b.inboxItemId===m.stories[0].id || b.findingIds.includes(m.finding.id)));
  el('projectTitle').textContent=matches.length?matches.length+(matches.length===1?' test':' tests')+' for '+[...new Set(matches.map(m=>m.project))].join(', '):'Project matches';
  if(!matches.length){
    const message=projectData.status==='unavailable'?'Could not read project memory. Refresh the inbox to retry.':
      projectData.status==='no_projects'?'No active projects found in the project table in GLOBAL_MEMORY.md.':
      'No new tests today. Matches need an inbox story and a related finding for an active project.';
    list.append(node('p',message,'hint'));
    return;
  }
  list.append(node('p','Radar matched topics in your inbox with findings linked to active projects. Sources may repeat the same claim. The targets below are suggestions.','hint'));
  for(const proposal of matches){
    const card=node('article');
    card.append(node('div',proposal.project+' / '+proposal.sources+(proposal.sources===1?' inbox source':' inbox sources'),'byline'),
      node('h3',proposal.title),node('p',proposal.test),node('p',proposal.goal));
    const evidence=node('ul',undefined,'evidence');
    const finding=node('li');
    finding.append(node('span','Archive · ','hint'),link('/?finding='+encodeURIComponent(proposal.finding.id),proposal.finding.title),
      node('span',' · “'+proposal.finding.term+'”','hint'));
    evidence.append(finding);
    for(const {id,term} of proposal.stories){
      const item=stories.get(id);
      if(!item)continue;
      const row=node('li'), button=node('button',item.headline||(item.kind==='x'?item.excerpt.slice(0,80):item.title),'quiet');
      button.onclick=()=>openProjectStory(id);
      row.append(node('span',sourceTitle(item)+' · ','hint'),button,node('span',' · “'+term+'”','hint'));
      evidence.append(row);
    }
    const plan=node('button','Plan private test');
    plan.onclick=()=>planFromInbox(stories.get(proposal.stories[0].id),undefined,proposal);
    card.append(evidence,plan);
    list.append(card);
  }
}`;
