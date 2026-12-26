// Owner workspace. Share the archive's ink, paper, and gold palette.
export const LAB_STYLES = String.raw`
:root {
  color-scheme:light; --ink:#17241d; --green:#1d4936; --accent:#245b41; --gold:#e7bd4d;
  --muted:#51675b; --line:#d7e1d9; --wash:#eef3ed; --panel:#fff; --bg:#f6f8f4;
}
*{box-sizing:border-box;min-width:0}
body{margin:0;color:var(--ink);background:var(--bg);font:16px/1.55 Inter,system-ui,sans-serif;overflow-wrap:anywhere}
main,.bar{width:min(1152px,94%);margin:auto}
header{background:var(--ink);color:#fffdf5}
.bar,.brand,.row,.panel-head,nav,.tools{display:flex;align-items:center;gap:12px}
.bar{min-height:60px;justify-content:space-between}
.bar a{color:inherit;font-weight:650;font-size:14px;text-decoration:none}
.brand b{background:var(--gold);color:var(--ink);border-radius:8px;padding:4px 6px;font-size:16px}
.brand{font-size:17px;font-weight:750}
.bar a:hover{text-decoration:underline}
main{padding:26px 0 72px}
a{color:var(--accent);text-underline-offset:3px}
h1,h2,h3,p{margin:0 0 12px}
h1,h2,h3{line-height:1.2;letter-spacing:-.025em;text-wrap:balance}
h1{font-size:clamp(26px,3vw,35px)}
h2{font-size:22px} h3{font-size:17px}
p{color:var(--muted)}
nav{gap:24px;border-bottom:1px solid var(--line);margin-bottom:24px}
nav a{color:var(--muted);font-size:16px;font-weight:650;padding:6px 0 14px;border-bottom:3px solid transparent;text-decoration:none}
nav a[aria-current]{border-color:var(--green);color:var(--ink)}
nav a:hover{color:var(--accent);border-color:var(--gold)}
.grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.5fr);align-items:start;gap:24px}
.split{display:grid;grid-template-columns:minmax(0,1fr) minmax(240px,29%);align-items:start;gap:24px}
.panel{background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:clamp(16px,2vw,26px);margin-bottom:18px}
.panel-head{justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:8px}
.panel-head h1{margin:0}
.panel-head button{margin:0}
#login{max-width:490px;margin:6vh auto;background:var(--panel);padding:clamp(20px,4vw,40px)}
label{display:block;font-size:14px;font-weight:600;margin:14px 0 6px}
input,textarea,select,button{font:inherit;color:inherit;border:1px solid #a8bdaf;background:white;border-radius:9px;padding:10px 12px;max-width:100%;width:100%}
textarea{resize:vertical;min-height:86px}
button{cursor:pointer;background:var(--green);border-color:var(--green);color:white;font-weight:650;margin-top:10px;min-height:44px}
button:hover:not(:disabled){filter:brightness(1.13)}
button:disabled{opacity:.64;cursor:not-allowed}
button.secondary{background:var(--bg);color:var(--accent);border-color:#b6c8bb}
button.secondary:hover{background:#e2ebdf}
input[type=checkbox]{width:18px;height:18px;flex:none;accent-color:var(--accent)}
.row>*{flex:1}.row input[type=checkbox]{flex:none}
#status:not(:empty){padding:12px;border-left:4px solid var(--accent);margin-bottom:18px;white-space:pre-wrap;background:#e1efe5}
#status.error:not(:empty){border-color:#b23924;background:#fff0ec;color:#8d271b}
.card{border-top:1px solid var(--line);padding:14px 0}
.card strong{display:block;margin:5px 0}
.card p{margin:0}
.meta,.hint,.tools button,.panel-head button{font-size:14px;color:var(--muted)}
#inbox .meta{font-variant-numeric:tabular-nums}
.meta{font-weight:550}
.hint{line-height:1.55}
pre{white-space:pre-wrap;overflow-wrap:anywhere;font:15px/1.6 system-ui}
details{border-top:1px solid var(--line);padding-top:12px;margin-top:14px}
details[open]>summary{margin-bottom:12px}
summary{cursor:pointer;font-weight:650;line-height:1.4;padding-block:6px}
summary::marker{color:var(--accent)}
fieldset{border:1px solid var(--line);border-radius:10px;margin:20px 0;padding:16px}
legend{color:var(--accent);font-weight:700}
[hidden]{display:none!important}
:focus-visible{outline:3px solid #357c66;outline-offset:3px}
header :focus-visible{outline-color:var(--gold)}
.tools{flex-wrap:wrap;gap:10px}
.tools button,.panel-head button,#ideaDrafts button,#sourceGroups button,#ideaRefresh{width:auto}
#sourceGroups>.panel,#ideaDrafts>details{margin:0 0 14px}
#sourceGroups>.panel>summary,#ideaDrafts>details>summary{font-size:18px}
#sourceGroups>.panel[open]{border-color:#aac2af}
.question{background:#edf5ed;padding:16px;border-radius:12px;margin:12px 0}
.question p{color:var(--ink);font-size:17px;line-height:1.55;font-weight:550;margin:0}
.question .hint{display:block;margin-top:8px}
#filters{display:flex;gap:10px;margin:18px 0 16px;flex-wrap:wrap}
#filters input{flex:2 1 225px}
#filters select{flex:1 1 165px}
#sourceStatus,#ideaState{margin-top:8px;font-variant-numeric:tabular-nums}
#ideaState{margin-bottom:20px}
#ideaDrafts strong{color:var(--ink);font-size:14px;display:block}
#ideaDrafts button{margin:6px 10px 8px 0}
#ideaDrafts a{display:inline-block;margin:8px 0}
#ideaDrafts p{color:#374b40;margin-top:2px}
#briefs button{text-align:left}
#briefs button small{display:block;font-size:13px;font-weight:500;margin-top:5px}
#sources .card{margin-top:16px}
#connections{font-size:15px}
#connections strong{display:block}
#connections p{font-size:14px;margin-top:5px}
#connections h2{font-size:18px}
#allowlist{padding-left:18px;font-size:14px}
#budgetMeter{width:100%;height:12px;accent-color:#f4ca5d}
.budget{background:#183929;color:white;border:none}
.budget h2{font-size:17px}
.budget p{color:#d8e7de;font-size:14px;margin:8px 0 0}
.budget strong{font-size:26px;letter-spacing:-.03em}
#sourceGroups:empty{display:none}
#plannerForm{margin-top:6px}
#published{accent-color:#975600}
.publication{background:#fff6d8;padding:14px;border-radius:12px}
.publication label{margin-top:0}
@media(max-width:820px){
  main{padding-top:18px}
  .split,.grid{grid-template-columns:1fr;gap:6px}
  #inbox aside{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,250px),1fr));gap:12px}
  .row:not(label){display:block}
  .bar,.brand{gap:8px}
  .bar a{font-size:13px}
  nav{justify-content:space-between;gap:8px;margin-bottom:18px}
  nav a{font-size:14px;padding-bottom:10px}
}
@media(max-width:520px){
  main,.bar{width:calc(100% - 28px)}
  .brand{font-size:15px}
  nav a{font-size:13px;text-align:center}
  .panel-head{align-items:center}
  .panel-head button{padding:8px 10px}
  .tools{gap:0 10px}
  #filters{margin-top:12px}
  .question{padding:12px}
  .question p{font-size:16px}
  .panel{border-radius:12px}
  #sourceGroups>.panel>summary,#ideaDrafts>details>summary{font-size:17px}
}
`;
