import { LAB_STYLES } from "./labStyles.js";
import { SOURCE_PANEL, SOURCE_SCRIPT } from "./sourcePanel.js";
import { IDEA_PANEL, IDEA_SCRIPT } from "./ideaPanel.js";
export const LAB_DASHBOARD_HTML = String.raw`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Radar Lab · Tech Radar</title>
<style>${LAB_STYLES}</style></head><body>
<header><div class="bar"><div class="brand"><b>TR</b> Radar Lab</div><a href="/">← All findings</a></div></header>
<main>
<div id="status" role="status" aria-live="polite">Loading your workspace…</div>
<section id="login" class="panel" hidden><h1>Open your private Lab</h1><p>Review newsletters, plan a test or update an experiment.</p><form id="unlock"><label for="password">Owner password</label><input id="password" type="password" autocomplete="current-password" required><button>Unlock Radar Lab</button></form></section>
<div id="workspace" hidden>
<nav aria-label="Radar Lab">
<a href="#inbox" id="toInbox">Inbox</a>
<a href="#ideas" id="toIdeas">Idea planner</a>
<a href="#experiments" id="toExperiments">Experiments</a>
</nav>
${SOURCE_PANEL}
${IDEA_PANEL}
<section id="experiments" hidden>
<h1>Experiments</h1>
<p>Open a saved test or start one with a discussion or a Radar finding.</p>
<div class="grid"><div>
<div class="panel"><h2>Saved experiments</h2><div id="briefs"></div><button id="newBrief" class="secondary">New experiment</button></div>
<div class="panel"><h2>Add evidence</h2><p class="hint">Paste a public GitHub issue, GitHub discussion or Hacker News thread. Choose the relevant sources in the experiment form.</p><form id="capture"><label for="sourceUrl">Discussion URL</label><input id="sourceUrl" type="url" placeholder="https://github.com/owner/repo/issues/123" required><button id="captureButton">Capture discussion</button></form><div id="sources"></div></div></div>
<section class="panel"><h2 id="editHeading">New experiment</h2><p class="hint">Private by default. Link a finding or select at least one discussion to save.</p><form id="editor">
<label for="title">Title</label><input id="title" maxlength="200" required>
<label for="problem">Observed problem</label><textarea id="problem" required></textarea>
<label for="workarounds">Current workarounds — one per line</label><textarea id="workarounds"></textarea>
<label for="disagreements">Disagreements and uncertainty — one per line</label><textarea id="disagreements"></textarea>
<label for="existingSolutions">Existing solutions — one per line</label><textarea id="existingSolutions"></textarea>
<label>Captured evidence</label><div id="evidenceChoices"></div>
<div class="row"><div><label for="projectSlug">Project slug (optional)</label><input id="projectSlug" placeholder="tech-radar-api" pattern="[a-z0-9][a-z0-9-]{0,99}"></div><div><label for="findingIds">Radar finding filenames</label><textarea id="findingIds" placeholder="2026-09-01-example.md"></textarea></div></div>
<fieldset><legend>How will you test it?</legend><label for="question">Question</label><textarea id="question" required></textarea><label for="successCriteria">What would count as success?</label><textarea id="successCriteria" required></textarea><label for="experimentStatus">Status</label><select id="experimentStatus"><option>planned</option><option>running</option><option>passed</option><option>failed</option><option>inconclusive</option></select><label for="result">Observed result</label><textarea id="result"></textarea><label for="evidenceUrls">Result evidence URLs — one per line</label><textarea id="evidenceUrls" placeholder="https://github.com/owner/repo/pull/123"></textarea><p class="hint">Completed experiments require both a result and an evidence URL. Keep untested ideas planned.</p></fieldset>
<div class="publication"><label class="row"><input id="published" type="checkbox"><span>Publish this reviewed brief and source metadata to Project Universe</span></label><p class="hint">Add at least one captured discussion before publishing a finding-linked draft. Raw captures and comments remain owner-only. The full brief, including its result and links, becomes public when checked.</p></div><button id="saveButton">Save private experiment</button></form></section></div></section></div>
</main><script>
const el=id=>document.getElementById(id);let state={evidence:[],briefs:[]},editing=null,editorSelection=0,initialSelectionPending=true;const requestedBrief=new URLSearchParams(location.search).get('brief');
function status(message,error=false){el('status').textContent=message;el('status').classList.toggle('error',error)}
async function api(url,method='GET',data){const response=await fetch(url,{method,headers:data?{'Content-Type':'application/json'}:{},body:data?JSON.stringify(data):undefined});const value=await response.json();if(!response.ok){if(response.status===401){el('login').hidden=false;el('workspace').hidden=true;status('')}throw new Error(response.status===401?(url==='/api/unlock'?'Check your owner password and try again.':''):value.error||'Request failed')}return value}
function node(tag,text,cls){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n}
function link(url,text){const n=node('a',text);n.href=url;n.target='_blank';n.rel='noopener noreferrer';return n}
function render(){el('sources').replaceChildren();el('briefs').replaceChildren();const selected=new Set([...document.querySelectorAll('#evidenceChoices input:checked')].map(n=>n.value));el('evidenceChoices').replaceChildren();for(const item of state.evidence){const card=node('div',undefined,'card');card.append(link(item.url,item.title),node('div',item.source+' · '+item.status+' · '+new Date(item.retrievedAt).toLocaleString(),'meta'));for(const warning of item.warnings)card.append(node('p',warning,'hint'));const details=node('details');details.append(node('summary','Read captured source ('+item.comments.length+' replies)'),node('pre',item.body));for(const comment of item.comments){const reply=node('div',undefined,'card');reply.append(link(comment.url,(comment.author||'Comment')+(comment.parentId?' · reply to '+comment.parentId:'')),node('pre',comment.body));details.append(reply)}card.append(details);el('sources').append(card);const label=node('label'),checkbox=node('input');checkbox.type='checkbox';checkbox.value=item.id;checkbox.checked=selected.has(item.id);label.append(checkbox,document.createTextNode(' '+item.title));el('evidenceChoices').append(label)}if(!state.evidence.length)el('sources').append(node('p','No captured sources yet.'));for(const brief of state.briefs){const button=node('button',brief.title,'secondary');button.append(node('small',brief.experiment.status+' · '+brief.visibility));button.type='button';button.onclick=()=>selectExperiment(brief);el('briefs').append(button)}if(!state.briefs.length)el('briefs').append(node('p','Save a draft from the idea planner or start a new experiment here.'))}
function edit(brief){unsaved=false;editorSelection++;editing=brief;el('editor').reset();for(const key of ['title','problem','projectSlug'])el(key).value=brief?.[key]||'';for(const key of ['workarounds','disagreements','existingSolutions','findingIds'])el(key).value=(brief?.[key]||[]).join('\n');for(const key of ['question','successCriteria','result'])el(key).value=brief?.experiment[key]||'';el('experimentStatus').value=brief?.experiment.status||'planned';el('evidenceUrls').value=(brief?.experiment.evidenceUrls||[]).join('\n');el('published').checked=brief?.visibility==='public';for(const input of document.querySelectorAll('#evidenceChoices input'))input.checked=!!brief?.evidenceIds.includes(input.value);el('editHeading').textContent=brief?'Edit experiment':'New experiment';updateSaveLabel();status(brief?'Editing '+brief.title:'Choose a source and define your test.')}
async function load(){state=await api('/api/lab');el('login').hidden=true;el('workspace').hidden=false;render();if(initialSelectionPending){initialSelectionPending=false;showView();if(requestedBrief&&editorSelection===0&&currentView()==='experiments'){const match=state.briefs.find(brief=>brief.id===requestedBrief);if(match){edit(match);el('editor').scrollIntoView({block:'start'});el('title').focus()}else status('Linked brief was not found in this owner workspace.',true)}}}
let unsaved=false;
function updateSaveLabel(){
  el('saveButton').textContent=el('published').checked?(editing?.visibility==='public'?'Update public experiment':'Publish experiment'):(editing?.visibility==='public'?'Make private and save':'Save private experiment');
}
el('published').onchange=updateSaveLabel;
el('editor').oninput=()=>{unsaved=true};
function selectExperiment(brief){
  if(unsaved&&!confirm('Discard your unsaved experiment changes?'))return;
  edit(brief);el('title').focus();
}
function currentView(){
  const name=(location.hash||'').slice(1);
  return ['inbox','ideas','experiments'].includes(name)?name:requestedBrief?'experiments':'inbox';
}
function showView(){
  if(el('workspace').hidden)return;
  const active=currentView();
  for(const [id,button] of [['inbox','toInbox'],['ideas','toIdeas'],['experiments','toExperiments']]){
    el(id).hidden=id!==active;
    if(id===active)el(button).setAttribute('aria-current','page');
    else el(button).removeAttribute('aria-current');
  }
  if(active==='inbox'&&!sourceData)void showSources();
  if(active==='ideas'&&el('ideaForm').hidden)void showIdeas();
}
window.addEventListener('hashchange',()=>{status('');showView();window.scrollTo(0,0)});
${IDEA_SCRIPT}
${SOURCE_SCRIPT}
el('unlock').onsubmit=async event=>{event.preventDefault();try{await api('/api/unlock','POST',{password:el('password').value});el('password').value='';await load();if(!requestedBrief)status('')}catch(error){status(error.message,true)}};
el('capture').onsubmit=async event=>{event.preventDefault();el('captureButton').disabled=true;status('Capturing source and replies…');try{const {evidence}=await api('/api/lab/capture','POST',{url:el('sourceUrl').value});await load();for(const input of document.querySelectorAll('#evidenceChoices input'))if(input.value===evidence.id)input.checked=true;unsaved=true;if(!editing&&!el('title').value)el('title').value=evidence.title.slice(0,200);status('Captured '+evidence.title+'. Coverage: '+evidence.status+'. Review the source before writing your brief.')}catch(error){status(error.message,true)}finally{el('captureButton').disabled=false}};
el('newBrief').onclick=()=>selectExperiment(null);
const lines=id=>el(id).value.split('\n').map(v=>v.trim()).filter(Boolean);
function editorInput(){return {title:el('title').value,problem:el('problem').value,workarounds:lines('workarounds'),disagreements:lines('disagreements'),existingSolutions:lines('existingSolutions'),projectSlug:el('projectSlug').value.trim()||null,findingIds:lines('findingIds'),evidenceIds:[...document.querySelectorAll('#evidenceChoices input:checked')].map(n=>n.value),experiment:{question:el('question').value,successCriteria:el('successCriteria').value,status:el('experimentStatus').value,result:el('result').value.trim()||null,evidenceUrls:lines('evidenceUrls')},visibility:el('published').checked?'public':'private'}}
el('editor').onsubmit=async event=>{event.preventDefault();const input=editorInput(),selection=editorSelection,saving=editing;el('saveButton').disabled=true;try{const {brief}=await api(saving?'/api/lab/briefs/'+saving.id:'/api/lab/briefs',saving?'PATCH':'POST',saving?{...input,expectedUpdatedAt:saving.updatedAt}:input);await load();if(editorSelection===selection){if(JSON.stringify(editorInput())===JSON.stringify(input)){edit(brief);status('Saved '+brief.visibility+' brief. '+(brief.visibility==='public'?'It is now available in the public lab feed.':'Only the owner can read it.'))}else{editing=brief;el('saveButton').textContent='Save changes';status('Saved the submitted version. Newer edits remain unsaved.')}}}catch(error){if(editorSelection===selection)status(error.message,true)}finally{el('saveButton').disabled=false}};
load().then(()=>{if(el('status').textContent==='Loading your workspace…')status('')}).catch(error=>status(error.message,true));
</script></body></html>`;
