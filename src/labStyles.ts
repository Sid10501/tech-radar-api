// Build with Grover. The same preference and font files serve the archive.
export const LAB_STYLES = String.raw`
:root{
  color-scheme:dark;--bg:#0b0e14;--ink:#e6e9f0;--muted:#a0abc1;--panel:#111624;
  --line:#2a3247;--accent:#f3a720;--teal:#53c7ba;--wash:#191f31;--input:#0e131f;
  --mono:"JetBrains Mono",monospace;--heading:"Space Grotesk",Inter,system-ui,sans-serif
}
:root[data-theme=light]{
  color-scheme:light;--bg:#f7f8fa;--ink:#111624;--muted:#505c73;--panel:white;
  --line:#d4dbe7;--accent:#8a5000;--teal:#126e65;--wash:#eef2f9;--input:white;
}
*{box-sizing:border-box;min-width:0}
[hidden]{display:none!important}
body{background:var(--bg);color:var(--ink);font:16px/1.6 Inter,system-ui,sans-serif;margin:0;overflow-wrap:anywhere}
main,.bar{width:min(1184px,93%);margin:auto}
header{border-bottom:1px solid var(--line)}
.bar,.brand,.row,.panel-head,nav,.tools,.inbox-line,#filters{display:flex;align-items:center;gap:16px}
.bar,.panel-head,.inbox-line{justify-content:space-between}
.bar{height:64px}
.brand{font:700 18px var(--heading)}
.bar a{color:var(--ink);font-size:14px;text-decoration:none}
.bar .logo{font:650 17px var(--mono)}
.logo span{color:var(--accent)}
.bar a:hover{color:var(--accent)}
#theme{padding:0;background:none;border:0;color:var(--ink);font:22px system-ui;width:38px}
main{padding:20px 0 64px}
nav{gap:28px;border-bottom:1px solid var(--line);margin-bottom:26px}
nav a{color:var(--muted);font-size:15px;font-weight:550;padding:0 0 13px;border-bottom:2px solid transparent;text-decoration:none}
nav a[aria-current],nav a:hover{color:var(--ink);border-color:var(--accent)}
a{color:var(--accent);text-underline-offset:4px}
h1,h2,h3,p{margin:0 0 12px}
h1,h2,h3{font-family:var(--heading);font-weight:650;line-height:1.18;letter-spacing:-.025em;text-wrap:balance}
h1{font-size:clamp(28px,3vw,38px)}
h2{font-size:23px}h3{font-size:19px}
p{color:var(--muted)}
.grid,.split{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.55fr);align-items:start;gap:22px}
.split{grid-template-columns:minmax(0,1.5fr) minmax(220px,1fr)}
.panel{border-radius:12px;border:1px solid var(--line);background:var(--panel);padding:clamp(18px,2vw,28px);margin-bottom:16px}
.panel-head h1{margin:0}
#login{max-width:480px;margin:6vh auto}
label{display:block;font-size:14px;font-weight:550;margin:14px 0 6px}
input,textarea,select,button{font:inherit;color:inherit;border:1px solid var(--line);background:var(--input);border-radius:8px;padding:10px 12px;max-width:100%;width:100%}
input::placeholder,textarea::placeholder{color:var(--muted)}
textarea{resize:vertical;min-height:90px}
button{cursor:pointer;font-size:15px;line-height:1.4;background:#f0a51e;color:#0b0e14;font-weight:650;width:auto;min-height:42px;padding-inline:18px;border-color:transparent}
button:hover:not(:disabled){background:#ffc24d}
button:disabled{opacity:.6;cursor:not-allowed}
button.secondary{color:var(--ink);border-color:var(--line);background:transparent;font-weight:500}
button.secondary:hover:not(:disabled){border-color:var(--muted);background:var(--wash)}
button.quiet,#toggleSources{background:transparent;color:var(--muted);font-size:14px;font-weight:500;padding:0;text-decoration:underline;text-underline-offset:4px}
button.quiet:hover,#toggleSources:hover{background:none;color:var(--accent)}
input[type=checkbox]{width:18px;height:18px;accent-color:#e8930c}
.row>*{flex:1}.bar .row>*,.row input[type=checkbox]{flex:none}
#status:not(:empty){border-left:3px solid var(--teal);padding:10px 16px;margin-bottom:14px;background:var(--panel);white-space:pre-wrap}
#status.error:not(:empty){border-color:#eb7258}
.card{border-top:1px solid var(--line);padding:14px 0}
.hint,.meta{font-size:14px;color:var(--muted);line-height:1.55}
pre{white-space:pre-wrap;overflow-wrap:anywhere;font:15px/1.6 Inter,system-ui}
details{border-top:1px solid var(--line);padding-top:12px;margin-top:14px}
details[open]>summary{margin-bottom:12px}
summary{cursor:pointer;font-weight:600;line-height:1.4;padding-block:6px}
summary::marker{color:var(--accent)}
fieldset{border:0;border-top:1px solid var(--line);margin:20px 0;padding:8px 0}
legend{color:var(--teal);font-weight:600;padding-right:12px}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.tools{flex-wrap:wrap;gap:8px 18px;font-size:14px}
.inbox-line{margin:2px 0 14px}
#sourceStatus,#ideaState{color:var(--muted);font-size:14px;margin:0}
#sourceSettings p{font-size:14px;margin:6px 0 14px}
#budgetMeter{width:100%;height:10px;accent-color:var(--teal)}
.budget strong{font-size:24px}
#projectResearch{margin:0 0 16px;border:0;padding:0}
#projectResearch summary{color:var(--teal);font-size:15px}
#projectResearch article{max-width:820px;padding:18px 0;border-top:1px solid var(--line)}
#projectResearch .byline{color:var(--teal);margin-bottom:6px}
#projectResearch button.quiet{color:var(--accent);text-align:left;min-height:34px}
#projectResearch .evidence{list-style:none;padding:0;margin:0 0 14px;font-size:14px}
#projectResearch li{margin:3px 0}
.reader{display:grid;grid-template-columns:minmax(290px,34%) 1fr;border-block:1px solid var(--line)}
.queue{border-right:1px solid var(--line)}
#filters{gap:9px;padding:14px 16px 14px 0;border-bottom:1px solid var(--line)}
#filters input,#filters select{height:42px;padding:7px 10px}
#filters select{width:118px}
#sourceGroups{height:clamp(420px,64vh,780px);overflow-y:auto;scrollbar-width:thin;scrollbar-color:var(--line) transparent}
.story{display:block;text-align:left;background:none;width:100%;border:0;border-left:3px solid transparent;border-bottom:1px solid var(--line);border-radius:0;color:var(--ink);padding:16px 18px}
.story:hover:not(:disabled){background:var(--panel)}
.story[aria-current]{border-left-color:var(--accent);background:var(--wash)}
.story:focus-visible{outline-offset:-3px}
.byline{color:var(--muted);font:13px/1.6 var(--mono)}
.story strong{display:block;font-weight:550;line-height:1.5;margin-top:5px;font-size:16px}
#reading{padding:clamp(24px,4vw,54px);max-width:820px}
#reading:focus{outline:none}
#reading .byline{color:var(--teal);margin-bottom:15px}
#reading h2{font-size:clamp(25px,2.6vw,34px);margin-bottom:18px}
.story-copy{color:var(--ink);font-size:17px;line-height:1.75}
.proposal{padding:0 0 0 20px;border-left:2px solid var(--accent);margin-block:28px}
.proposal h3{margin-bottom:8px}
.proposal p{color:var(--ink);line-height:1.65}
.proposal button{margin-top:5px}
#reading footer{border-top:1px solid var(--line);padding-top:18px}
.empty{padding:20px}
.back{display:none}
#ideas{max-width:880px;margin:auto}
#ideaState{margin-block:12px 24px}
#ideaDrafts strong{display:block;color:var(--teal);font:500 14px var(--mono)}
#ideaDrafts p{color:var(--ink);margin:4px 0 20px}
#ideaDrafts button,#ideaDrafts a{display:inline-block;margin:5px 10px 7px 0}
#ideaDrafts summary{font:650 21px/1.4 var(--heading)}
#plannerForm{margin-bottom:30px}
#briefs button{text-align:left;width:100%;margin-bottom:12px}
#briefs small{display:block;color:var(--muted);margin-top:5px}
#login button,#captureButton,#ideaRun,#saveButton,#xSearch{margin-top:12px}
.publication{background:var(--wash);padding:14px;border-radius:10px}
.publication label{margin-top:0}
#editHeading{scroll-margin:16px}
@media(max-width:740px){
  main,.bar{width:calc(100% - 32px)}
  main{padding-top:16px}
  nav{justify-content:space-between;gap:8px;margin-bottom:20px}
  nav a{font-size:14px;text-align:center}
  .grid,.split,.reader{display:block}
  .row:not(label,.bar .row){display:block}
  .bar,.brand,.bar .row{gap:10px}
  .brand{font-size:16px}.bar a{font-size:13px}
  #filters{padding:12px 0}
  #sourceGroups{height:auto;overflow:visible}
  .queue{border:none}
  .story{padding:14px 10px}
  .story[aria-current]{background:none;border-left-color:transparent}
  .reader:not(.viewing) #reading,.reader.viewing .queue{display:none}
  .reader.viewing #reading{padding:0 0 22px}
  .inbox-line{align-items:center;gap:8px}
  #toggleSources{flex:none}
  .back{display:block;margin:14px 0;padding:6px 10px}
  .fromInbox .grid{display:flex;flex-direction:column-reverse}
  .fromInbox .grid>*{width:100%}
  .panel-head button{padding:8px 10px}
  .tools{justify-content:space-between}
}
`;
