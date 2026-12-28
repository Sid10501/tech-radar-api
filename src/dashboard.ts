import { buildFindingPrompt } from "./buildPrompt.js";
import type { Run } from "./runner.js";
import { SID_REVIEW_SCRIPT } from "./reviewWorkbench.js";

export function dashboardReasonKey(reason: string): string {
  return reason.trim().replace(/^triage\s+/i, "").toLowerCase();
}

export function dedupeDashboardReasons(reasons: string[]): string[] {
  const seen = new Set<string>();
  return reasons.filter((reason) => {
    const key = dashboardReasonKey(reason);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export const DASHBOARD_HTML = (runs: Run[]) => `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <link rel="icon" href="data:,">
  <title>Tech Radar</title>
  <link rel="stylesheet" href="/radar-fonts.css">
  <link rel="alternate" type="application/rss+xml" title="Tech Radar findings" href="/api/public/findings/rss">
  <style>
    /* Shared Build with Grover palette. Set a scheme for native inputs too. */
    :root {
      color-scheme: dark;
      --ink: #E6E9F0;
      --body: #CFD5E3;
      --muted: #9AA4B8;
      --line: #2A3247;
      --edge: #67748F;
      --bg: #0B0E14;
      --panel: #111624;
      --wash: #191F30;
      --selected: #20283B;
      --accent: #E8930C;
      --on-accent: #0B0E14;
      --teal: #2AA79B;
      --teal-soft: #122C31;
      --success: #6AD3C7;
      --amber-soft: #382B18;
      --warning: #FFC24D;
      --red-soft: #39202B;
      --error: #FFB3B2;
      --heading: "Space Grotesk",Inter,system-ui,sans-serif;
      --mono: "JetBrains Mono",ui-monospace,monospace;
    }
    :root[data-theme="light"] {
      color-scheme: light;
      --ink: #0B0E14;
      --body: #34415A;
      --muted: #5B667E;
      --line: #DDE1E9;
      --edge: #7A869D;
      --bg: #F7F8FA;
      --panel: #FFFFFF;
      --wash: #EEF1F6;
      --selected: #E7ECF4;
      --accent: #8A5000;
      --on-accent: #FFFFFF;
      --teal: #126F67;
      --teal-soft: #DDF3EF;
      --success: #0A655B;
      --amber-soft: #FFF0CF;
      --warning: #784300;
      --red-soft: #FFEBEA;
      --error: #982D33;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--ink);
      font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    button, input { font: inherit; }
    button { cursor: pointer; }
    a { color: inherit; }
    html,
    body {
      height: 100%;
    }
    .app {
      height: 100vh;
      min-height: 0;
      display: grid;
      grid-template-rows: 64px minmax(0, 1fr);
      overflow: hidden;
    }
    .topbar {
      display: grid;
      grid-template-columns: auto minmax(156px, 560px) minmax(max-content, 1fr) 40px;
      gap: 14px;
      align-items: center;
      padding: 0 18px;
      background: var(--bg);
      border-bottom: 1px solid var(--line);
    }
    .logo {
      display: flex;
      align-items: baseline;
      gap: 14px;
      text-decoration: none;
      font: 650 18px/1.3 var(--heading);
      letter-spacing: -.03em;
    }
    .mark { font: 600 16px var(--mono); letter-spacing: -.04em; }
    .mark span, .logo:hover { color: var(--accent); }
    .theme-switch {
      display: grid;
      place-items: center;
      width: 40px;
      height: 40px;
      color: var(--body);
      background: none;
      border: 0;
      border-radius: 8px;
    }
    .theme-switch:hover { color: var(--accent); background: var(--wash); }
    .theme-switch .moon, :root[data-theme="light"] .theme-switch .sun { display: none; }
    :root[data-theme="light"] .theme-switch .moon { display: inline; }
    .search {
      min-width: 0;
      width: 100%;
      height: 38px;
      border: 1px solid var(--edge);
      background: var(--panel);
      border-radius: 8px;
      color: var(--ink);
      padding: 0 12px;
      outline: none;
    }
    .search::placeholder { color: var(--muted); }
    .top-actions {
      display: flex;
      justify-content: end;
      align-items: center;
      gap: 8px;
    }
    .button {
      height: 38px;
      border: 1px solid var(--edge);
      border-radius: 8px;
      background: var(--panel);
      color: var(--ink);
      padding: 0 12px;
      font-size: 14px;
      font-weight: 600;
      display: inline-grid;
      place-items: center;
      white-space: nowrap;
    }
    .button:hover, .inline-action:hover, .mobile-back:hover, .filter:not([disabled]):hover {
      border-color: var(--accent);
    }
    .button.primary, .inline-action.primary {
      background: var(--accent);
      border-color: var(--accent);
      color: var(--on-accent);
    }
    .short-label { display: none; }
    .sid-unlocked #unlock, .sid-unlocked .queue-filter-summary { display: none; }
    .owner-tools { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 10px; }
    .owner-tools[hidden] { display: none; }
    .owner-tools a {
      display: grid;
      align-items: center;
      min-height: 40px;
      padding: 7px;
      border-radius: 8px;
      background: var(--teal-soft);
      color: var(--success);
      font-size: 13px;
      font-weight: 600;
      text-align: center;
      text-decoration: none;
    }
    .owner-tools a:hover { text-decoration: underline; }
    .item:focus-visible { outline-offset: -4px; }
    :focus-visible, .search:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
    .workspace {
      display: grid;
      grid-template-columns: minmax(300px, 390px) minmax(0, 1fr);
      grid-template-rows: auto auto minmax(0, 1fr);
      grid-template-areas:
        "queue toolbar"
        "queue audit"
        "queue content";
      height: 100%;
      min-height: 0;
      overflow: hidden;
    }
    .queue {
      grid-area: queue;
      background: var(--panel);
      border-right: 1px solid var(--line);
      min-width: 0;
      min-height: 0;
      display: grid;
      grid-template-rows: auto minmax(0, 1fr);
    }
    .queue-head {
      padding: 16px;
      border-bottom: 1px solid var(--line);
    }
    .queue-title {
      font: 600 19px/1.2 var(--heading);
      display: flex;
      justify-content: space-between;
      gap: 12px;
      align-items: baseline;
      margin-bottom: 12px;
      font-weight: 600;
    }
    .count {
      font-family: var(--mono);
      color: var(--muted);
      font-size: 12px;
      font-weight: 600;
    }
    .queue-head.compact {
      padding: 14px 16px 12px;
    }
    .queue-status-line {
      min-width: 0;
      display: flex;
      align-items: center;
      gap: 6px;
      color: var(--muted);
      font-size: 12px;
      font-weight: 600;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .queue-filter-summary {
      display: flex;
      gap: 10px;
      margin-top: 9px;
      color: var(--muted);
      font-size: 11px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .queue-filter-summary strong {
      color: var(--ink);
      font-size: 13px;
    }
    .primary-filters,
    .secondary-filters { display: flex; }
    .mode-note-wide { display: none; }
    .mode-note-compact { display: inline; }
    .filter.more-filter { display: none; }
    .health-chip {
      min-width: 0;
      color: var(--body);
      background: var(--bg);
      border: 1px solid var(--line);
      border-radius: 8px;
      padding: 7px 8px;
      font-size: 12px;
      font-weight: 600;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .filter-toolbar {
      grid-area: toolbar;
      position: sticky;
      top: 0;
      z-index: 5;
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 7px;
      padding: 12px 24px;
      border-bottom: 1px solid var(--line);
      background: var(--bg);
    }
    .toolbar-filter-group {
      display: flex;
      flex-wrap: wrap;
      gap: 7px;
      min-width: 0;
    }
    .filter {
      flex: 0 0 auto;
      border: 1px solid var(--edge);
      border-radius: 6px;
      background: var(--bg);
      color: var(--body);
      padding: 6px 10px;
      font-size: 12px;
      font-weight: 600;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-height: 30px;
    }
    .filter.active {
      background: var(--teal-soft);
      border-color: var(--teal);
      color: var(--success);
    }
    .filter[disabled] {
      color: var(--muted);
      border-color: var(--line);
      border-style: dashed;
      cursor: not-allowed;
    }
    .filter span {
      color: inherit;
      opacity: .94;
      margin-left: 3px;
    }
    .audit-toggle {
      margin-left: auto;
    }
    .audit-panel {
      grid-area: audit;
      margin: 12px 24px 0;
      border: 1px solid var(--line);
      border-radius: 8px;
      background: var(--panel);
    }
    .audit-metrics {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
      gap: 6px;
      padding: 12px;
    }
    .audit-summary-mobile,
    .audit-mobile-details {
      display: none;
    }
    .private-only-filter { display: none; }
    .sid-unlocked .private-only-filter { display: inline-flex; }
    .list {
      overflow: auto;
      min-height: 0;
    }
    .item {
      width: 100%;
      border: 0;
      border-bottom: 1px solid var(--line);
      background: var(--panel);
      text-align: left;
      padding: 14px 16px;
    }
    .item:hover { background: var(--wash); }
    .item.selected {
      background: var(--selected);
      box-shadow: inset 3px 0 0 var(--accent);
    }
    .item-top {
      display: flex;
      gap: 10px;
      justify-content: space-between;
      align-items: start;
      margin-bottom: 6px;
    }
    .item-title {
      color: var(--ink);
      font-size: 16px;
      font-family: var(--heading);
      font-weight: 600;
      line-height: 1.4;
      overflow-wrap: anywhere;
    }
    .pill {
      flex: 0 0 auto;
      border-radius: 6px;
      padding: 4px 8px;
      font-size: 11px;
      font-weight: 600;
      text-transform: capitalize;
    }
    .pill.strong { background: var(--teal-soft); color: var(--success); }
    .pill.review { background: var(--amber-soft); color: var(--warning); }
    .pill.weak { background: var(--red-soft); color: var(--error); }
    .item-meta {
      color: var(--muted);
      font-size: 13px;
      line-height: 1.5;
    }
    .item-evidence {
      display: flex;
      flex-wrap: wrap;
      gap: 5px;
      margin-top: 7px;
    }
    .evidence-chip {
      color: var(--body);
      background: var(--wash);
      border: 1px solid var(--line);
      border-radius: 6px;
      padding: 3px 6px;
      font-size: 11px;
      font-weight: 600;
    }
    .evidence-chip.muted {
      color: var(--muted);
    }
    .content {
      grid-area: content;
      min-width: 0;
      min-height: 0;
      overflow: auto;
    }
    .detail-shell {
      min-height: 100%;
    }
    .detail {
      max-width: 1040px;
      margin: 0 auto;
      padding: 14px 24px 24px;
    }
    .mobile-detail-bar {
      display: none;
    }
    .mobile-back {
      min-height: 40px;
      border: 1px solid var(--edge);
      border-radius: 8px;
      background: var(--bg);
      color: var(--ink);
      padding: 8px 10px;
      font-size: 12px;
      font-weight: 600;
    }
    .mobile-detail-context {
      min-width: 0;
      display: flex;
      gap: 8px;
      color: var(--muted);
      font-size: 11px;
      font-weight: 600;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .hero {
      background: var(--panel);
      border: 1px solid var(--line);
      border-radius: 8px;
      overflow: hidden;
    }
    .hero-main {
      padding: 22px;
    }
    .breadcrumb {
      font-family: var(--mono);
      color: var(--muted);
      font-size: 12px;
      margin-bottom: 10px;
    }
    .headline {
      font: 700 clamp(26px, 3vw, 36px)/1.15 var(--heading);
      letter-spacing: -.035em;
      max-width: 820px;
      margin-bottom: 12px;
    }
    .summary {
      color: var(--body);
      font-size: 16px;
      line-height: 1.6;
      max-width: 74ch;
    }
    .hero-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin-top: 18px;
    }
    .inline-action {
      border: 1px solid var(--edge);
      border-radius: 8px;
      background: var(--bg);
      color: var(--ink);
      padding: 9px 12px;
      font-size: 14px;
      font-weight: 600;
      text-decoration: none;
    }
    .private-strip {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 1px;
      background: var(--line);
      border-top: 1px solid var(--line);
    }
    .private-cell {
      min-width: 0;
      background: var(--wash);
      padding: 13px 16px;
    }
    .cell-label {
      color: var(--muted);
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: .04em;
      font-weight: 600;
      margin-bottom: 5px;
    }
    .cell-value {
      font-size: 13px;
      font-weight: 600;
      overflow-wrap: anywhere;
    }
    .side .hint { font-size: 13px; color: var(--muted); }
    .owner-note { font-size: 13px; line-height: 1.5; margin-top: 12px; color: var(--body); }
    .owner-note strong { color: var(--accent); }
    #sid-review-panel { scroll-margin-top: 64px; border-top: 3px solid var(--teal); }
    #sid-review-panel label { display: grid; gap: 5px; margin-bottom: 14px; font-weight: 700; }
    #sid-review-panel :is(select, input, textarea) {
      width: 100%;
      min-width: 0;
      border: 1px solid var(--edge);
      border-radius: 6px;
      background: var(--bg);
      color: var(--ink);
      padding: 9px;
      line-height: 1.45;
      font-family: inherit;
      font-size: 16px;
      font-weight: 400;
    }
    #sid-review-panel textarea { min-height: 84px; resize: vertical; }
    #sid-review-panel fieldset { min-width: 0; border: 1px solid var(--line); border-radius: 8px; }
    #sid-review-panel button:not(.inline-action) {
      color: var(--on-accent); background: var(--accent); border: 0; border-radius: 8px; padding: 11px 14px;
      font-weight: 700;
    }
    #sid-review-panel button:disabled { opacity: .6; cursor: wait; }
    #sid-review-panel .hint { color: var(--muted); font-size: 13px; }
    .panel-body.markdown > :first-child { margin-top: 0; }
    .panel-body.markdown > :last-child { margin-bottom: 0; }
    .markdown a, .panel-body a:not(.inline-action, .workflow-link) { text-underline-offset: 3px; color: var(--accent); }
    .body-grid > *, .side > * { min-width: 0; }
    .hero, .panel, .item-meta { overflow-wrap: anywhere; }
    .body-grid {
      display: grid;
      grid-template-columns: minmax(0, 1fr) clamp(224px, 21vw, 280px);
      gap: 16px;
      margin-top: 16px;
      align-items: start;
    }
    .panel {
      border: 1px solid var(--line);
      border-radius: 8px;
      background: var(--panel);
      overflow: hidden;
    }
    .panel + .panel { margin-top: 12px; }
    .panel-head {
      font-family: var(--heading);
      padding: 12px 16px;
      border-bottom: 1px solid var(--line);
      color: var(--ink);
      font-size: 17px;
      font-weight: 600;
    }
    .panel-body {
      padding: 16px;
      color: var(--body);
      font-size: 15px;
      line-height: 1.6;
    }
    .markdown h1, .markdown h2, .markdown h3 {
      color: var(--ink);
      line-height: 1.22;
    }
    .markdown h1 { font-size: 22px; }
    .markdown h2 { font-size: 17px; margin-top: 20px; }
    .markdown h3 { font-size: 14px; margin-top: 16px; }
    .markdown p, .markdown li { color: var(--body); }
    .markdown ul { padding-left: 20px; }
    .markdown pre, .markdown code { font-family: var(--mono); }
    .markdown pre {
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      background: var(--bg);
      border: 1px solid var(--line);
      border-radius: 8px;
      padding: 12px;
      font-size: 12px;
    }
    .side { display: grid; gap: 12px; }
    .side .panel + .panel { margin-top: 0; }
    .workflow-map {
      display: grid;
      gap: 8px;
    }
    .workflow-link {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      gap: 10px;
      align-items: center;
      padding: 10px;
      border: 1px solid var(--line);
      border-radius: 8px;
      background: var(--wash);
      text-decoration: none;
      color: inherit;
    }
    .workflow-link:hover {
      border-color: var(--edge);
      background: var(--selected);
    }
    .workflow-main {
      min-width: 0;
    }
    .workflow-title {
      color: var(--ink);
      font-size: 13px;
      font-weight: 600;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .workflow-meta {
      margin-top: 4px;
      color: var(--muted);
      font-size: 11px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .row {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      gap: 10px;
      align-items: center;
      padding: 9px 0;
      border-bottom: 1px solid var(--line);
    }
    .row:last-child { border-bottom: 0; }
    .row-label {
      color: var(--body);
      font-size: 12px;
      overflow: hidden;
      white-space: nowrap;
      text-overflow: ellipsis;
    }
    .badge {
      max-width: 145px;
      border-radius: 6px;
      background: var(--wash);
      color: var(--body);
      padding: 4px 7px;
      font-size: 11px;
      font-weight: 600;
    }
    details {
      border-top: 1px solid var(--line);
      padding: 12px 14px;
    }
    details:first-of-type { border-top: 0; }
    summary {
      color: var(--teal);
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    .details-content {
      margin-top: 12px;
      color: var(--body);
      font-size: 13px;
      line-height: 1.55;
    }
    .empty {
      margin: 28px;
      padding: 36px;
      border: 1px dashed var(--edge);
      border-radius: 8px;
      color: var(--muted);
      text-align: center;
      background: var(--panel);
    }
    .loading-list {
      padding: 14px 16px;
      display: grid;
      gap: 12px;
    }
    .skeleton {
      border-radius: 8px;
      background: linear-gradient(90deg, var(--wash) 0%, var(--bg) 48%, var(--wash) 100%);
      background-size: 220% 100%;
      animation: shimmer 1.1s linear infinite;
    }
    .skeleton.item-line { height: 74px; }
    .skeleton.detail-line { height: 18px; margin: 10px 0; }
    @keyframes shimmer {
      from { background-position: 100% 0; }
      to { background-position: -120% 0; }
    }
    .toast {
      position: fixed;
      right: 18px;
      bottom: 18px;
      background: var(--ink);
      color: var(--bg);
      max-width: calc(100vw - 36px);
      overflow-wrap: anywhere;
      z-index: 10;
      border-radius: 8px;
      padding: 10px 12px;
      font-size: 13px;
      display: none;
    }
    @media (prefers-reduced-motion: reduce) { .skeleton { animation: none; } }
    @media (max-width: 980px) {
      html,
      body {
        height: 100dvh;
        overflow: hidden;
      }
      .app {
        height: 100dvh;
        grid-template-rows: auto minmax(0, 1fr);
      }
      .topbar {
        grid-template-columns: auto minmax(0, 1fr) 40px;
        gap: 8px;
        padding: 10px 12px;
      }
      .logo {
        min-width: 0;
        gap: 8px;
      }
      .theme-switch { grid-row: 2; grid-column: 3; }
      .top-actions {
        grid-column: 2 / -1;
        min-width: 0;
        width: 100%;
        display: grid;
        grid-template-columns: repeat(5, minmax(0, 1fr));
        gap: 4px;
      }
      .sid-unlocked .top-actions { grid-template-columns: repeat(4, minmax(0, 1fr)); }
      .button {
        min-width: 0;
        width: 100%;
        height: 40px;
        padding: 0 2px;
        font-size: 12px;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .wide-label { display: none; }
      .short-label { display: inline; }
      .search {
        grid-column: 1 / 3;
        grid-row: 2;
        height: 38px;
        font-size: 16px;
      }
      .workspace {
        grid-template-columns: 1fr;
        grid-template-rows: auto auto minmax(0, 1fr);
        grid-template-areas:
          "toolbar"
          "audit"
          "queue";
        height: 100%;
        min-height: 0;
        overflow: hidden;
      }
      .queue {
        height: 100%;
        max-height: none;
        min-height: 0;
        border-right: 0;
        border-bottom: 0;
        grid-template-rows: auto minmax(0, 1fr);
      }
      .content {
        display: none;
        height: 100%;
        min-height: 0;
        overflow: auto;
      }
      .mobile-detail-open .queue { display: none; }
      .mobile-detail-open .workspace {
        grid-template-rows: minmax(0, 1fr);
        grid-template-areas: "content";
      }
      .mobile-detail-open .content {
        display: block;
        height: 100%;
        overflow: auto;
      }
      .queue-head {
        padding: 10px 12px;
      }
      .queue-title {
      font: 600 19px/1.2 var(--heading);
        margin-bottom: 8px;
      }
      .queue-filter-summary {
        gap: 8px;
        margin-top: 7px;
      }
      .detail-shell {
        min-height: 100%;
      }
      #detail-body {
        display: none;
      }
      .mobile-detail-open #detail-body {
        display: block;
      }
      .filter-toolbar {
        position: static;
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto auto;
        gap: 6px;
        min-height: 44px;
        padding: 8px 12px;
        border-bottom: 1px solid var(--line);
        background: var(--wash);
        color: var(--body);
        font-size: 11px;
      }
      .mobile-detail-open .filter-toolbar,
      .mobile-detail-open .audit-panel {
        display: none;
      }
      .audit-panel {
        margin: 0;
        border-width: 0 0 1px;
        border-radius: 0;
        box-shadow: none;
      }
      .audit-panel[hidden] {
        display: none;
      }
      .audit-summary-mobile {
        display: block;
        min-height: 34px;
        padding: 9px 12px;
        font-weight: 600;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .audit-metrics {
        display: none;
      }
      .audit-mobile-details {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 6px;
        max-height: 92px;
        overflow: auto;
        padding: 0 12px 9px;
      }
      .health-chip {
        padding: 6px 7px;
      }
      .primary-filters {
        display: grid;
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: 4px;
        min-width: 0;
      }
      .primary-filter {
        width: 100%;
        min-width: 0;
        padding-inline: 5px;
      }
      .primary-filter [data-count-for] { display: none; }
      .filter.more-filter { display: inline-flex; }
      .secondary-filters {
        grid-column: 1 / -1;
        display: none;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 6px;
        padding-top: 2px;
      }
      .secondary-filters.open { display: grid; }
      .secondary-filter { width: 100%; }
      .filter-toolbar {
        overflow: visible;
      }
      .filter {
        min-height: 36px;
        padding: 5px 4px;
      }
      .list {
        min-height: 0;
        overflow: auto;
        -webkit-overflow-scrolling: touch;
      }
      .item {
        padding: 12px;
      }
      .item-title {
        font-size: 15px;
      }
      .item-meta { font-size: 12px; }
      .item-evidence {
        margin-top: 6px;
      }
      .detail {
        max-width: none;
        min-height: 100%;
        padding: 0;
      }
      .mobile-detail-bar {
        position: sticky;
        top: 0;
        z-index: 5;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 10px 12px;
        border-bottom: 1px solid var(--line);
        background: var(--panel);
        backdrop-filter: blur(10px);
      }
      .hero {
        border-radius: 0;
        border-left: 0;
        border-right: 0;
        box-shadow: none;
      }
      .hero-main {
        padding: 16px 14px;
      }
      .headline {
        font-size: 22px;
        line-height: 1.12;
      }
      .summary {
        font-size: 15px;
      }
      .hero-actions {
        gap: 6px;
      }
      .inline-action {
        min-height: 40px;
        padding: 10px;
        font-size: 13px;
      }
      .body-grid {
        grid-template-columns: 1fr;
        gap: 10px;
        margin-top: 10px;
        padding: 0 10px 14px;
      }
      .panel {
        border-radius: 7px;
      }
      .panel-head {
        padding: 10px 12px;
      }
      .panel-body {
        padding: 12px;
      }
      .side {
        gap: 10px;
      }
      .private-strip { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .private-cell { padding: 10px 14px; }
      .private-cell:first-child { grid-column: 1 / -1; display: flex; align-items: baseline; gap: 10px; }
      .private-cell:first-child .cell-label { margin-bottom: 0; }
    }
    @media (max-width: 560px) {
      .logo > div:last-child {
        max-width: 96px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .top-actions .button {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
    }
    @media (max-width: 430px) {
      .logo > div:last-child {
        display: none;
      }
      .mark { font-size: 15px; }
      .primary-filter { font-size: 11px; }
      .primary-filters { gap: 3px; }
      .filter-toolbar { gap: 4px; padding-inline: 8px; }
    }
  </style>
</head>
<body>
  <div id="dashboard-root" class="app">
    <header class="topbar">
      <a class="logo" href="https://www.sidharthgrover.com/radar" referrerpolicy="no-referrer" aria-label="Build with Grover · Public Tech Radar">
        <div class="mark">bwg<span>&gt;</span></div><div>Tech Radar</div>
      </a>
      <input id="search" type="search" class="search" aria-label="Search findings" placeholder="Search findings, tools or sources">
      <div class="top-actions">
        <a href="/lab" class="button" style="text-decoration:none"><span class="wide-label">Radar Lab</span><span class="short-label">Lab</span></a>
        <button id="release-notes" class="button"><span class="wide-label">Release notes</span><span class="short-label">Notes</span></button>
        <button id="refresh" class="button" title="Refresh findings" aria-label="Refresh findings"><span class="wide-label">Refresh</span><span class="short-label">↻</span></button>
        <button id="unlock" class="button"><span class="wide-label">Unlock</span><span class="short-label">Unlock</span></button>
        <button id="add-url" class="button primary"><span class="wide-label">Add URL</span><span class="short-label">Add</span></button>
      </div>
      <button id="theme-switch" class="theme-switch" type="button" aria-label="Switch to light theme" title="Switch to light theme">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <g class="sun"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/></g>
          <path class="moon" d="M20.8 14a9 9 0 1 1-10.9-10.8A8 8 0 0 0 20.8 14Z"/>
        </svg>
      </button>
    </header>
    <div class="workspace">
      <div id="filter-toolbar" class="filter-toolbar" aria-label="Filter findings">
        <div class="toolbar-filter-group primary-filters">
          <button class="filter primary-filter active" data-filter="all">All <span data-count-for="all">0</span></button>
          <button class="filter primary-filter" data-filter="strong">Strong <span data-count-for="strong">0</span></button>
          <button class="filter primary-filter" data-filter="review">Review <span data-count-for="review">0</span></button>
          <button class="filter primary-filter" data-filter="weak">Weak <span data-count-for="weak">0</span></button>
        </div>
        <button id="more-filters" class="filter more-filter" type="button" aria-expanded="false" aria-controls="secondary-filters">More</button>
        <div id="secondary-filters" class="toolbar-filter-group secondary-filters" aria-hidden="false">
          <button class="filter secondary-filter" data-filter="enrich">Needs enrichment <span data-count-for="enrich">0</span></button>
          <button class="filter secondary-filter" data-filter="repo">Repo/docs <span data-count-for="repo">0</span></button>
          <button class="filter secondary-filter" data-filter="ocr">OCR <span data-count-for="ocr">0</span></button>
          <button class="filter secondary-filter private-only-filter" data-filter="project">Project fit <span data-count-for="project">0</span></button>
          <button class="filter secondary-filter private-only-filter" data-filter="recovery">Recovery queue <span data-count-for="recovery">0</span></button>
          <button class="filter secondary-filter private-only-filter" data-filter="skip">Skip <span data-count-for="skip">0</span></button>
        </div>
        <button id="audit-toggle" class="filter audit-toggle" type="button" aria-expanded="false" aria-controls="audit-panel">Audit</button>
      </div>
      <section id="audit-panel" class="audit-panel" hidden>
        <div id="audit-summary-mobile" class="audit-summary-mobile">Latest batch health unavailable</div>
        <div id="audit-metrics" class="audit-metrics" aria-label="Latest batch health"></div>
        <div id="audit-mobile-details" class="audit-mobile-details"></div>
      </section>
      <aside class="queue">
        <div class="queue-head compact">
          <div class="queue-title"><span>Findings</span><span id="count" class="count">0 total</span></div>
          <div class="queue-status-line">
            <span id="mode-note-wide" class="mode-note-wide">Public view</span>
            <span id="mode-note-compact" class="mode-note-compact">Public view</span>
            <span aria-hidden="true">·</span>
            <span id="active-filter-label">All</span>
            <span aria-hidden="true">·</span>
            <a href="/api/public/findings/rss" aria-label="Subscribe to public findings via RSS">RSS</a>
          </div>
          <div id="queue-filter-summary" class="queue-filter-summary" aria-label="Finding quality summary">
            <span><strong id="strong-count">0</strong> Strong</span>
            <span><strong id="review-count">0</strong> Review</span>
            <span><strong id="weak-count">0</strong> Weak</span>
          </div>
          <nav id="owner-tools" class="owner-tools" aria-label="Private Radar Lab" hidden>
            <a href="/lab#inbox">Research inbox</a>
            <a href="/lab#ideas">Idea planner</a>
          </nav>
        </div>
        <div id="finding-list" class="list"></div>
      </aside>
      <main id="detail" class="content">
        <div class="detail-shell">
          <div id="detail-body"></div>
        </div>
      </main>
    </div>
  </div>
  <div id="toast" class="toast"></div>
  <script>
    window.__RUNS__ = ${JSON.stringify(runs)};
    const buildFindingPrompt = ${buildFindingPrompt.toString()};
    const dashboardReasonKey = ${dashboardReasonKey.toString()};
    const dedupeDashboardReasons = ${dedupeDashboardReasons.toString()};
    const state = { findings: [], selectedId: null, detail: null, query: "", filter: "all", privateUnlocked: false, requestSeq: 0, loading: true, detailCache: new Map(), audit: null, recovery: new Map(), savedRecoveries: [], auditSeq: 0, filterCounts: {}, mobileDetailOpen: false, secondaryFiltersOpen: false, view: "findings", releaseNotes: [], releaseNotesLoading: false, releaseNotesRequestSeq: 0 };
    const token = new URLSearchParams(location.search).get("token") || "";
    state.privateUnlocked = Boolean(token);
    const $ = (id) => document.getElementById(id);
    function applyTheme(value) {
      const light = value === "light";
      document.documentElement.dataset.theme = light ? "light" : "dark";
      const label = light ? "Switch to dark theme" : "Switch to light theme";
      $("theme-switch").setAttribute("aria-label", label);
      $("theme-switch").title = label;
    }
    let preferredTheme;
    try { preferredTheme = localStorage.getItem("radar-theme"); } catch {}
    applyTheme(preferredTheme);
    $("theme-switch").addEventListener("click", () => {
      const next = document.documentElement.dataset.theme === "light" ? "dark" : "light";
      applyTheme(next);
      try { localStorage.setItem("radar-theme", next); } catch {}
    });
    window.addEventListener("storage", event => {
      if (event.key === "radar-theme") applyTheme(event.newValue);
    });
    ${SID_REVIEW_SCRIPT}

    function requestHeaders() {
      const currentToken = new URLSearchParams(location.search).get("token") || "";
      return currentToken ? { Authorization: "Bearer " + currentToken } : {};
    }

    function isMobileViewport() {
      return window.matchMedia("(max-width: 980px)").matches;
    }

    const mobileHistoryMarker = "tech-radar-dashboard";

    function mobileCurrentView() {
      if (!state.mobileDetailOpen) return "findings";
      if (state.view === "release-notes") return "release-notes";
      if (state.selectedId) return "finding";
      return "findings";
    }

    function mobileHistorySnapshot(overrides = {}) {
      return {
        marker: mobileHistoryMarker,
        view: mobileCurrentView(),
        findingId: state.selectedId,
        selectedId: state.selectedId,
        filter: state.filter,
        query: state.query,
        scrollTop: $("finding-list").scrollTop,
        ...overrides,
      };
    }

    function initializeMobileHistoryRoot() {
      if (!isMobileViewport()) return;
      history.replaceState(mobileHistorySnapshot({ view: "findings" }), "", location.href);
    }

    function ensureMobileHistoryRoot() {
      if (!isMobileViewport()) return;
      if (history.state?.marker === mobileHistoryMarker) return;
      history.replaceState(mobileHistorySnapshot(), "", location.href);
    }

    function pushMobileView(view, findingId = null) {
      if (!isMobileViewport()) return;
      ensureMobileHistoryRoot();
      history.replaceState(mobileHistorySnapshot(), "", location.href);
      const nextEntry = mobileHistorySnapshot({ view, findingId, selectedId: findingId, scrollTop: 0 });
      history.pushState(nextEntry, "", location.href);
    }

    function closeMobileView() {
      if (isMobileViewport() && history.state?.marker === mobileHistoryMarker && history.state.view !== "findings") {
        history.back();
        return;
      }
      invalidateReleaseNotesLoad();
      state.view = "findings";
      setMobileDetailOpen(false);
      renderDetail();
    }

    function restoreMobileListFallback(message) {
      invalidateReleaseNotesLoad();
      state.view = "findings";
      state.detail = null;
      state.selectedId = visibleFindings()[0]?.id || null;
      setMobileDetailOpen(false);
      history.replaceState(mobileHistorySnapshot({ view: "findings" }), "", location.href);
      renderList();
      renderDetail();
      showToast(message);
    }

    async function restoreMobileHistory(entry) {
      if (!entry || entry.marker !== mobileHistoryMarker) return;
      state.filter = entry.filter || "all";
      state.query = entry.query || "";
      state.selectedId = entry.selectedId || null;
      $("search").value = state.query;
      syncFilterControls();

      if (entry.view === "release-notes") {
        await loadReleaseNotes({ historyMode: "restore" });
        return;
      }
      invalidateReleaseNotesLoad();
      if (entry.view === "finding" && entry.findingId) {
        if (!state.findings.some((finding) => finding.id === entry.findingId)) {
          restoreMobileListFallback("Finding is no longer available.");
          return;
        }
        state.view = "findings";
        await selectFinding(entry.findingId, { openDetail: true, historyMode: "restore" });
        return;
      }

      state.view = "findings";
      setMobileDetailOpen(false);
      renderList();
      renderDetail();
      const list = $("finding-list");
      requestAnimationFrame(() => {
        list.scrollTop = entry.scrollTop || 0;
      });
    }

    function setMobileDetailOpen(open) {
      state.mobileDetailOpen = Boolean(open);
      $("dashboard-root").classList.toggle("mobile-detail-open", state.mobileDetailOpen);
    }

    function invalidateReleaseNotesLoad() {
      state.releaseNotesRequestSeq += 1;
      state.releaseNotesLoading = false;
    }

    function isCurrentReleaseNotesRequest(requestId) {
      return requestId === state.releaseNotesRequestSeq && state.view === "release-notes";
    }

    const secondaryFilters = new Set(["repo", "enrich", "ocr", "project", "skip", "recovery"]);

    function setSecondaryFiltersOpen(open) {
      if (open) setAuditPanelOpen(false);
      state.secondaryFiltersOpen = Boolean(open);
      const tray = $("secondary-filters");
      const button = $("more-filters");
      const mobile = isMobileViewport();
      tray.classList.toggle("open", mobile && state.secondaryFiltersOpen);
      tray.setAttribute("aria-hidden", String(mobile && !state.secondaryFiltersOpen));
      button.setAttribute("aria-expanded", String(state.secondaryFiltersOpen));
      syncFilterControls();
    }

    function syncFilterControls() {
      document.querySelectorAll(".filter[data-filter]").forEach((button) => {
        button.classList.toggle("active", button.dataset.filter === state.filter);
        button.setAttribute("aria-pressed", String(button.dataset.filter === state.filter));
      });
      const secondaryActive = secondaryFilters.has(state.filter);
      const more = $("more-filters");
      more.classList.toggle("active", secondaryActive);
      more.setAttribute("aria-label", secondaryActive ? "More filters, " + filterLabel() + " active" : "More filters");
    }

    async function syncSession() {
      const res = await fetch("/api/session", { headers: requestHeaders(), credentials: "same-origin" });
      if (!res.ok) return;
      const session = await res.json();
      state.privateUnlocked = Boolean(session.privateUnlocked);
      updateStats();
    }

    async function loadRuns() {
      window.__RUNS__ = [];
      if (!state.privateUnlocked) return;
      const res = await fetch("/runs", { headers: requestHeaders(), credentials: "same-origin" });
      if (!res.ok) return;
      const body = await res.json();
      window.__RUNS__ = Array.isArray(body) ? body : [];
      if (window.__RUNS__.some((run) => run.status === "running" || run.status === "pending")) {
        setTimeout(loadFindings, 8000);
      }
    }

    function escapeHtml(value) {
      return String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
    }

    function evidenceText(f) {
      const bits = [];
      if (f.evidence.caption) bits.push("caption");
      if (f.evidence.transcript) bits.push("transcript");
      if (f.evidence.ocr) bits.push("OCR");
      if (f.evidence.visualReading) bits.push("visual reading");
      if (f.evidence.repo) bits.push("repo");
      if (f.evidence.docs) bits.push("docs");
      return bits.join(" + ") || "metadata only";
    }

    function evidenceChips(f) {
      const items = [
        ["caption", f.evidence.caption],
        ["transcript", f.evidence.transcript],
        ["OCR", f.evidence.ocr],
        ["visual reading", f.evidence.visualReading],
        ["repo", f.evidence.repo],
        ["docs", f.evidence.docs],
      ];
      return items
        .filter(([, present]) => present)
        .map(([label]) => '<span class="evidence-chip">' + escapeHtml(label) + '</span>')
        .join("") || '<span class="evidence-chip muted">metadata only</span>';
    }

    const triageReasonLabels = {
      repo_backed: "Repository or docs found",
      concept_explainer: "Explains a concept",
      no_public_artifact_expected: "No public tool expected",
      dm_gated: "Link via message",
      unresolved_shortlink: "Short link unresolved",
      unknown_tool: "Tool unidentified",
      concept_only: "Concept only",
      educational_post: "Educational",
      no_artifact_expected: "No public tool expected",
      repo_found_source_weak: "Source unclear",
      incomplete_capture: "Incomplete capture",
      shortlink_unresolved: "Shortlink unresolved",
      dm_gated_no_link: "Link via message",
    };

    function triageLabel(value) {
      return triageReasonLabels[value] || String(value || "").replace(/_/g, " ");
    }

    function prioritizedQualityReasons(f) {
      const chips = [];
      if (f.diagnostics?.duplicateGroup) {
        chips.push(f.diagnostics.duplicateGroup.count + " duplicates");
      }
      for (const reason of f.triage?.reasons || []) chips.push("triage " + triageLabel(reason));
      const priority = [
        "duplicate/retry history",
        "source uncertainty",
        "low repo signal",
        "repo found, source weak",
        "needs transcript",
        "needs OCR",
        "dm gated",
      ];
      for (const reason of priority) {
        if ((f.quality.reasons || []).includes(reason)) chips.push(reason);
      }
      for (const reason of f.quality.reasons || []) {
        if (!chips.includes(reason)) chips.push(reason);
      }
      return dedupeDashboardReasons(chips.filter(Boolean)).slice(0, 3);
    }

    function qualityReasonChips(f) {
      return prioritizedQualityReasons(f)
        .map((reason) => {
          const attr = reason.startsWith("triage ") ? "data-triage-chip" : "data-reason-chip";
          return '<span class="evidence-chip muted" ' + attr + '>' + escapeHtml(reason.replace(/^triage /, "")) + '</span>';
        })
        .join("");
    }

    function triageChips(f) {
      const reasons = f.triage?.reasons || [];
      if (!reasons.length) return '<span class="evidence-chip muted">No special reason</span>';
      return reasons
        .map(triageLabel)
        .filter((label, index, all) => all.indexOf(label) === index)
        .map((label) => '<span class="evidence-chip muted" data-triage-chip>' + escapeHtml(label) + '</span>')
        .join("");
    }

    function coverageLabel(level) {
      return level === "strong" ? "Strong coverage" : level === "review" ? "Partial coverage" : "Limited coverage";
    }

    function evidenceBadge(value, yes = "yes", no = "not captured") {
      return value ? yes : no;
    }

    function isSourceBackedPublicArtifact(f) {
      return f.source?.classification === "public_artifact";
    }

    function hasArtifactEvidence(f) {
      return f.evidence.repo || f.evidence.docs || isSourceBackedPublicArtifact(f);
    }

    function isEnrichmentCandidate(f) {
      if (f.enrichment?.status) return f.enrichment.status === "needs-enrichment";
      if (f.triage?.retryable === false) return false;
      return f.quality.level === "weak" || !hasArtifactEvidence(f);
    }

    function matchesQuery(f) {
      const q = state.query.trim().toLowerCase();
      if (!q) return true;
      return [
        f.displayTitle,
        f.title,
        f.displaySummary,
        f.summary,
        f.source.platform,
        ...(state.privateUnlocked ? [f.targetProject, f.verdict, f.recommendedAction] : []),
        ...(f.tags || []),
      ].filter(Boolean).join(" ").toLowerCase().includes(q);
    }

    function matchesFilter(f) {
      if (state.filter === "strong") return f.quality.level === "strong";
      if (state.filter === "review") return f.quality.level === "review";
      if (state.filter === "weak") return f.quality.level === "weak";
      if (state.filter === "repo") return hasArtifactEvidence(f);
      if (state.filter === "enrich") return !(state.privateUnlocked && f.recommendedAction === "Skip") && isEnrichmentCandidate(f);
      if (state.filter === "project") return state.privateUnlocked && f.targetProject && f.targetProject !== "none" && f.targetProject !== "unknown";
      if (state.filter === "ocr") return f.evidence.ocr;
      if (state.filter === "skip") return state.privateUnlocked && f.recommendedAction === "Skip";
      return true;
    }

    function visibleFindings() {
      if (state.filter === "recovery" && state.privateUnlocked) {
        const byId = new Map(state.findings.map(finding => [finding.id, finding]));
        return [...state.recovery.keys()].map(id => byId.get(id)).filter(finding => finding && matchesQuery(finding));
      }
      return state.findings.filter((finding) => matchesFilter(finding) && matchesQuery(finding));
    }

    function resetFilterToAll() {
      state.filter = "all";
      syncFilterControls();
    }

    function filterLabel() {
      const labels = {
        strong: "Strong",
        review: "Review",
        weak: "Weak",
        repo: "Repo/docs",
        enrich: "Needs enrichment",
        project: "Project fit",
        ocr: "OCR",
        skip: "Skip",
        recovery: "Recovery queue",
      };
      return labels[state.filter] || "All";
    }

    function emptyListMessage() {
      const q = state.query.trim();
      if (q && state.filter !== "all") {
        return "No " + filterLabel().toLowerCase() + " findings match “" + escapeHtml(q) + "”. Try All or clear the search.";
      }
      if (q) return "No findings match “" + escapeHtml(q) + "”.";
      if (state.filter !== "all") return "No " + filterLabel().toLowerCase() + " findings yet.";
      return "No findings loaded yet.";
    }

    function selectFirstVisibleIfNeeded() {
      const findings = visibleFindings();
      if (!findings.some((finding) => finding.id === state.selectedId)) {
        state.selectedId = findings[0]?.id || null;
        state.detail = null;
      }
      return findings;
    }

    function showToast(message) {
      const el = $("toast");
      el.textContent = message;
      el.style.display = "block";
      setTimeout(() => { el.style.display = "none"; }, 2200);
    }

    const reasonCountLabels = [
      ["weak_quality", "Weak quality"],
      ["missing_repo_or_docs", "Missing links"],
      ["missing_transcript", "Missing transcript"],
      ["missing_ocr", "Missing OCR"],
      ["source_uncertainty", "Source uncertainty"],
      ["low_repo_signal", "Low repo signal"],
      ["concept_only", "Concept only"],
      ["educational_post", "Educational"],
      ["no_artifact_expected", "No artifact expected"],
      ["repo_found_source_weak", "Repo weak"],
      ["incomplete_capture", "Incomplete capture"],
      ["shortlink_unresolved", "Shortlink unresolved"],
      ["dm_gated_no_link", "DM gated"],
    ];

    function renderBatchHealth() {
      const audit = state.audit;
      const enrichmentReasons = audit?.enrichmentReasons || {};
      if (!audit) {
        $("audit-metrics").innerHTML = "";
        $("audit-summary-mobile").textContent = "Latest batch health unavailable";
        $("audit-mobile-details").innerHTML = '<div class="health-chip">No audit data</div>';
        return;
      }

      const repoDocs = (audit.evidence?.repo ?? 0) + (audit.evidence?.docs ?? 0);
      const desktopEntries = [
        ["Latest", audit.total ?? 0],
        ["Repo/docs", repoDocs],
        ["Transcript", audit.evidence?.transcript ?? 0],
        ["Enrich", audit.needsEnrichment ?? 0],
        ...reasonCountLabels.map(([key, label]) => [label, enrichmentReasons[key] ?? 0]),
      ];
      $("audit-metrics").innerHTML = desktopEntries
        .map(([label, value]) => '<div class="health-chip">' + escapeHtml(label) + ": " + escapeHtml(value) + "</div>")
        .join("");
      $("audit-summary-mobile").textContent = "Latest " + (audit.total ?? 0) + " · Repo/docs " + repoDocs + " · Enrich " + (audit.needsEnrichment ?? 0);

      const mobileReasonEntries = reasonCountLabels
        .map(([key, label]) => [label, enrichmentReasons[key] ?? 0])
        .filter(([, value]) => value > 0);
      const mobileEntries = [
        ["Transcript", audit.evidence?.transcript ?? 0],
        ...mobileReasonEntries,
      ];
      $("audit-mobile-details").innerHTML = mobileEntries
        .map(([label, value]) => '<div class="health-chip">' + escapeHtml(label) + ": " + escapeHtml(value) + "</div>")
        .join("")
        + (mobileReasonEntries.length ? "" : '<div class="health-chip">No flagged reasons</div>');
    }

    function setAuditPanelOpen(open) {
      if (open) setSecondaryFiltersOpen(false);
      const panel = $("audit-panel");
      const button = $("audit-toggle");
      panel.hidden = !open;
      button.setAttribute("aria-expanded", String(open));
    }

    function updateStats() {
      const counts = { strong: 0, review: 0, weak: 0 };
      for (const finding of state.findings) counts[finding.quality.level] += 1;
      $("strong-count").textContent = counts.strong;
      $("review-count").textContent = counts.review;
      $("weak-count").textContent = counts.weak;
      document.querySelectorAll("[data-count-for]").forEach((span) => {
        const key = span.dataset.countFor;
        span.textContent = state.filterCounts[key] ?? 0;
      });
      document.querySelectorAll(".filter").forEach((button) => {
        const key = button.dataset.filter || "all";
        const count = state.filterCounts[key] ?? 0;
        button.disabled = key !== "all" && count === 0;
        if (button.disabled && button.classList.contains("active")) {
          state.filter = "all";
        }
      });
      renderBatchHealth();
      $("count").textContent = state.loading ? "Loading" : visibleFindings().length + " of " + state.findings.length;
      if (!state.loading && state.privateUnlocked && state.filter === "recovery" && state.savedRecoveries.length) {
        $("count").textContent = visibleFindings().length + " findings · " + state.savedRecoveries.length + " saved recoveries";
      }
      const modeLabel = state.privateUnlocked ? "Sid view" : "Public view";
      $("mode-note-wide").textContent = modeLabel;
      $("mode-note-compact").textContent = modeLabel;
      $("active-filter-label").textContent = filterLabel();
      $("unlock").querySelector(".wide-label").textContent = state.privateUnlocked ? "Unlocked" : "Unlock";
      $("unlock").querySelector(".short-label").textContent = state.privateUnlocked ? "Sid" : "Unlock";
      $("dashboard-root").classList.toggle("sid-unlocked", state.privateUnlocked);
      $("owner-tools").hidden = !state.privateUnlocked;
      $("search").placeholder = state.privateUnlocked ? "Search findings, tools or projects" : "Search findings, tools or sources";
      syncFilterControls();
    }

    async function loadAudit() {
      const owner = state.privateUnlocked;
      const requestId = ++state.auditSeq;
      let body;
      try {
        const res = await fetch(owner ? "/api/audit" : "/api/public/audit", { headers: owner ? requestHeaders() : {}, credentials: "same-origin" });
        if (res.ok) body = await res.json();
      } catch { /* A refresh can retry a failed audit read. */ }
      if (requestId !== state.auditSeq || owner !== state.privateUnlocked) return;
      state.audit = body?.audit || null;
      state.filterCounts = body?.filters || {};
      state.savedRecoveries = owner ? body?.savedRecoveries || [] : [];
      state.recovery = new Map((owner ? body?.recovery || [] : []).map(row => [row.id, row]));
    }

    async function refreshAuditView() {
      await loadAudit();
      const previousId = state.selectedId;
      renderList();
      if (state.selectedId && state.selectedId !== previousId) await selectFinding(state.selectedId);
      else renderDetail();
    }

    function recoveryPanel(finding) {
      const row = state.privateUnlocked && state.recovery.get(finding.id);
      if (!row) return "";
      return sectionPanel("Recovery review", [(row.label || row.reason) + ". " + row.nextAction,
        "Current slide OCR: " + row.currentSlides,
        "Previous slide OCR: " + row.previousSlides,
        "Current capture signals: " + (row.capturedSignals.join(", ") || "none recorded") + ". Historical per-channel counts are unavailable."
      ].join("\\n\\n"));
    }

    function savedRecoveryCards() {
      if (!state.privateUnlocked || state.filter !== "recovery") return "";
      return state.savedRecoveries.map(row =>
        '<details class="panel" data-saved-recovery="' + escapeHtml(row.id) + '"><summary class="panel-head">' +
        escapeHtml(row.title) + '</summary><div class="panel-body"><p>Failed run · ' + escapeHtml(row.failureDate) +
        '</p><p>' + escapeHtml(row.failure || "Failure reason unavailable") + '</p><p>' + escapeHtml(row.sourceUrl) +
        '</p><p>' + escapeHtml(row.caption) + '</p><strong>Saved slide readings</strong><ol>' +
        row.slides.map(slide => '<li value="' + escapeHtml(slide.index) + '"><strong>' + escapeHtml(slide.topic) +
          '</strong><p style="white-space:pre-wrap">' + escapeHtml(slide.text) + '</p></li>').join("") +
        '</ol><div data-private-result role="status" style="white-space:pre-wrap"></div>' +
        '<button class="button" data-check-result>Check result</button> ' +
        '<button class="button" data-retry-research disabled>Run private research</button></div></details>').join("");
    }

    function bindSavedRecovery(card, row) {
      const result = card.querySelector("[data-private-result]");
      const retry = card.querySelector("[data-retry-research]");
      const check = card.querySelector("[data-check-result]");
      const path = "/api/recoveries/" + encodeURIComponent(row.id) + "/research";
      let busy = false;
      let loaded = false;
      let actionId;
      async function request(start) {
        if (busy || !state.privateUnlocked) return;
        busy = true;
        retry.disabled = check.disabled = true;
        result.textContent = start ? "Running private research…" : "Loading private result…";
        try {
          const options = { credentials: "same-origin", headers: requestHeaders() };
          if (start) {
            actionId ||= crypto.randomUUID();
            Object.assign(options, { method: "POST", headers: { ...options.headers, "Content-Type": "application/json" },
              body: JSON.stringify({ actionId, evidenceHash: row.evidenceHash }) });
          }
          const response = await fetch(path, options);
          const body = await response.json();
          if (!response.ok) throw new Error(body.error || "Private research request failed (" + response.status + ").");
          const attempt = body.attempt;
          loaded = true;
          result.textContent = attempt ? [attempt.evidenceHash !== row.evidenceHash ? "From an earlier version of the saved slides." : "",
            "Private research " + attempt.status, attempt.result, attempt.error].filter(Boolean).join("\\n\\n") : "No private research result yet.";
          retry.disabled = attempt?.status === "running";
          if (attempt) actionId = undefined;
        } catch (error) {
          result.textContent = error.message + " Check the result before retrying.";
        } finally {
          busy = false;
          check.disabled = false;
        }
      }
      card.addEventListener("toggle", () => { if (card.open && !loaded) request(false); });
      check.addEventListener("click", () => request(false));
      retry.addEventListener("click", () => request(true));
    }

    function projectName(f) {
      return f.targetProject && !["none", "unknown"].includes(f.targetProject) ? f.targetProject : "";
    }

    function renderList() {
      updateStats();
      const list = $("finding-list");
      if (state.loading) {
        list.innerHTML = '<div class="loading-list" aria-label="Loading findings"><div class="skeleton item-line"></div><div class="skeleton item-line"></div><div class="skeleton item-line"></div><div class="skeleton item-line"></div></div>';
        return;
      }
      const findings = selectFirstVisibleIfNeeded();
      const savedCards = savedRecoveryCards();
      if (!findings.length && !savedCards) {
        list.innerHTML = '<div class="empty">' + emptyListMessage() + '</div>';
        renderDetail();
        return;
      }
      list.innerHTML = savedCards + findings.map((f) => \`
        <button class="item \${f.id === state.selectedId ? "selected" : ""}" data-id="\${escapeHtml(f.id)}" data-mobile-primary="finding" aria-current="\${f.id === state.selectedId}">
          <div class="item-top">
            <div class="item-title">\${escapeHtml(f.displayTitle || f.title)}</div>
            <div class="pill \${f.quality.level}">\${f.quality.level}</div>
          </div>
          <div class="item-meta">\${escapeHtml(f.saved || "unsaved")} · \${escapeHtml(f.source.platform)}\${state.privateUnlocked && projectName(f) ? " · " + escapeHtml(projectName(f)) : ""}</div>
          <div class="item-evidence">\${state.privateUnlocked && state.filter === "recovery" ? escapeHtml(state.recovery.get(f.id)?.label || "") + " " : ""}\${evidenceChips(f)}\${qualityReasonChips(f)}</div>
        </button>\`).join("");
      list.querySelectorAll("[data-saved-recovery]").forEach(card => {
        const row = state.savedRecoveries.find(row => row.id === card.dataset.savedRecovery);
        if (row) bindSavedRecovery(card, row);
      });
      list.querySelectorAll(".item").forEach((button) => button.addEventListener("click", () => selectFinding(button.dataset.id, { openDetail: true, historyMode: "push" })));
    }

    function markdownToHtml(markdown) {
      const safe = escapeHtml(markdown || "");
      if (!safe.trim()) return "<p>No detail captured.</p>";
      return safe
        .replace(/^### (.*)$/gm, "<h3>$1</h3>")
        .replace(/^## (.*)$/gm, "<h2>$1</h2>")
        .replace(/^# (.*)$/gm, "<h1>$1</h1>")
        .replace(/\\*\\*([^*]+)\\*\\*/g, "<strong>$1</strong>")
        .replace(/\\[([^\\]]+)\\]\\((https?:\\/\\/[^)]+)\\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
        .replace(/^- (.*)$/gm, "<li>$1</li>")
        .replace(/(<li>.*<\\/li>)/gs, "<ul>$1</ul>")
        .split(/\\n{2,}/)
        .map((chunk) => /<(h1|h2|h3|ul)/.test(chunk) ? chunk : "<p>" + chunk.replace(/\\n/g, "<br>") + "</p>")
        .join("");
    }

    function textAfter(source, marker, untilMarker) {
      const value = source || "";
      const start = value.indexOf(marker);
      if (start < 0) return "";
      const after = value.slice(start + marker.length);
      if (!untilMarker) return after.trim();
      const end = after.indexOf(untilMarker);
      return (end >= 0 ? after.slice(0, end) : after).trim();
    }

    function extractionDetails(d) {
      const shown = d.sections.shown || "";
      const transcript = textAfterAny(shown, "Key claims from transcript:", ["Video visual reading:", "Learning chapters:", "On-screen text / OCR:", "Extraction path:", "Source links found:", "Linked artifacts:", "Top comments:", "Extraction warnings:"]);
      const chapters = textAfterAny(shown, "Learning chapters:", ["Video visual reading:", "On-screen text / OCR:", "Extraction path:", "Source links found:", "Linked artifacts:", "Top comments:", "Extraction warnings:"]);
      const ocr = textAfterAny(shown, "On-screen text / OCR:", ["Video visual reading:", "Extraction path:", "Source links found:", "Linked artifacts:", "Top comments:", "Extraction warnings:"]);
      const visualReading = textAfterAny(shown, "Video visual reading:", ["Extraction path:", "Source links found:", "Linked artifacts:", "Top comments:", "Extraction warnings:"]);
      const extractionPath = textAfterAny(shown, "Extraction path:", ["Source links found:", "Linked artifacts:", "Top comments:", "Extraction warnings:"]);
      const sourceLinks = textAfterAny(shown, "Source links found:", ["Linked artifacts:", "Top comments:", "Extraction warnings:"]);
      const linkedArtifacts = textAfterAny(shown, "Linked artifacts:", ["Top comments:", "Extraction warnings:"]);
      const comments = textAfterAny(shown, "Top comments:", ["Extraction warnings:"]);
      const caption = textAfter(shown, "> Caption:", "Key claims from transcript:");
      const extractionWarnings = d.sections.extractionWarnings || textAfter(shown, "Extraction warnings:");
      const blocks = [];
      if (caption) blocks.push(\`<details><summary>Caption</summary><div class="details-content markdown">\${markdownToHtml(caption)}</div></details>\`);
      if (transcript) blocks.push(\`<details><summary>Transcript</summary><div class="details-content markdown">\${markdownToHtml(transcript)}</div></details>\`);
      if (chapters) blocks.push(\`<details open><summary>Learning chapters</summary><div class="details-content markdown">\${markdownToHtml(chapters)}</div></details>\`);
      if (ocr) blocks.push(\`<details><summary>OCR text</summary><div class="details-content markdown">\${markdownToHtml(ocr)}</div></details>\`);
      else blocks.push('<details><summary>OCR text</summary><div class="details-content">No on-screen text was captured for this finding.</div></details>');
      if (visualReading) blocks.push(\`<details open><summary>Video visual reading</summary><div class="details-content markdown">\${markdownToHtml(visualReading)}</div></details>\`);
      if (extractionPath) blocks.push(\`<details><summary>Extraction path</summary><div class="details-content markdown">\${markdownToHtml(extractionPath)}</div></details>\`);
      if (sourceLinks) blocks.push(\`<details><summary>Source links</summary><div class="details-content markdown">\${markdownToHtml(sourceLinks)}</div></details>\`);
      if (linkedArtifacts) blocks.push(\`<details><summary>Linked artifacts</summary><div class="details-content markdown">\${markdownToHtml(linkedArtifacts)}</div></details>\`);
      if (comments) blocks.push(\`<details><summary>Top comments</summary><div class="details-content markdown">\${markdownToHtml(comments)}</div></details>\`);
      if (extractionWarnings) blocks.push(\`<details open><summary>Extraction warnings</summary><div class="details-content markdown">\${markdownToHtml(extractionWarnings)}</div></details>\`);
      blocks.push(\`<details><summary>Full finding markdown</summary><div class="details-content markdown">\${markdownToHtml(d.markdown)}</div></details>\`);
      return blocks.join("");
    }

    function textAfterAny(source, marker, untilMarkers) {
      const value = source || "";
      const start = value.indexOf(marker);
      if (start < 0) return "";
      const after = value.slice(start + marker.length);
      const indexes = (untilMarkers || []).map((until) => after.indexOf(until)).filter((index) => index >= 0);
      const end = indexes.length ? Math.min(...indexes) : after.length;
      return after.slice(0, end).trim();
    }

    function sectionPanel(title, markdown) {
      if (!markdown || !markdown.trim()) return "";
      return '<div class="panel"><div class="panel-head">' + escapeHtml(title) + '</div><div class="panel-body markdown">' + markdownToHtml(markdown) + '</div></div>';
    }

    function workflowMapPanel(f) {
      const workflow = f.workflow || {};
      if (workflow.kind === "workflow" && workflow.children?.length) {
        const rows = workflow.children.map((child) => {
          const label = child.title || child.filename || child.url;
          const href = child.filename ? ' href="#" data-workflow-finding="' + escapeHtml(child.filename) + '"' : ' href="' + escapeHtml(child.url) + '" target="_blank" rel="noopener"';
          return \`
            <a class="workflow-link"\${href}>
              <div class="workflow-main">
                <div class="workflow-title">\${escapeHtml(label)}</div>
                <div class="workflow-meta">\${escapeHtml(child.type)} · \${escapeHtml(child.role)} · \${escapeHtml(child.url)}</div>
              </div>
              <div class="badge">\${escapeHtml(child.status || "pending")}</div>
            </a>\`;
        }).join("");
        return '<div class="panel"><div class="panel-head">Workflow map</div><div class="panel-body"><div class="workflow-map">' + rows + '</div></div></div>';
      }
      if (workflow.kind === "artifact" && workflow.parent) {
        return \`
          <div class="panel"><div class="panel-head">Workflow map</div><div class="panel-body"><div class="workflow-map">
            <a class="workflow-link" href="#" data-workflow-finding="\${escapeHtml(workflow.parent.filename)}">
              <div class="workflow-main">
                <div class="workflow-title">\${escapeHtml(workflow.parent.title)}</div>
                <div class="workflow-meta">Parent workflow · \${escapeHtml(workflow.artifactType || workflow.parent.type)} · \${escapeHtml(workflow.role || workflow.parent.role)}</div>
              </div>
              <div class="badge">parent</div>
            </a>
          </div></div></div>\`;
      }
      return "";
    }

    function renderReleaseNotes() {
      const detail = $("detail-body");
      if (state.releaseNotesLoading) {
        detail.innerHTML = '<div class="detail"><section class="hero"><div class="hero-main"><div class="skeleton detail-line" style="width: 180px"></div><div class="skeleton detail-line" style="height: 54px; width: 72%; max-width: 760px"></div><div class="skeleton detail-line" style="width: 86%"></div></div></section></div>';
        return;
      }
      const panels = state.releaseNotes.map((release) => sectionPanel(
        release.date + " - " + release.title,
        release.bodyMarkdown,
      )).join("");
      detail.innerHTML = \`
        <div class="detail">
          <section class="hero">
            <div class="hero-main">
              <div class="breadcrumb">Product loop / Release notes</div>
              <div class="headline">Release notes</div>
              <div class="summary">Improvements shipped into the radar pipeline and dashboard.</div>
              <div class="hero-actions">
                <button class="inline-action primary" data-action="back-findings">Back to findings</button>
              </div>
            </div>
          </section>
          <section class="body-grid">
            <div>\${panels || '<div class="empty">No release notes published yet.</div>'}</div>
          </section>
        </div>\`;
      detail.querySelector("[data-action='back-findings']")?.addEventListener("click", () => {
        closeMobileView();
      });
    }

    function privateSummary(f) {
      if (!state.privateUnlocked) return "";
      const record = reviewState.byId.get(f.id);
      const decision = !record ? "Loading…" : record.unavailable ? "Unavailable" : record.review?.decision || "Undecided";
      const project = record?.review?.projectSlug || projectName(f) || "No project selected";
      return \`
        <div class="private-strip">
          <div class="private-cell"><div class="cell-label">Project</div><div class="cell-value">\${escapeHtml(project)}</div></div>
          <div class="private-cell"><div class="cell-label">Radar suggests</div><div class="cell-value">\${escapeHtml(f.recommendedAction || "Review")}</div></div>
          <div class="private-cell"><div class="cell-label">Your decision</div><div class="cell-value">\${escapeHtml(decision)}</div></div>
        </div>\`;
    }

    function renderDetail() {
      if (state.view === "release-notes") {
        renderReleaseNotes();
        return;
      }
      const detail = $("detail-body");
      if (state.loading) {
        detail.innerHTML = '<div class="detail"><section class="hero"><div class="hero-main"><div class="skeleton detail-line" style="width: 180px"></div><div class="skeleton detail-line" style="height: 54px; width: 72%; max-width: 760px"></div><div class="skeleton detail-line" style="width: 86%"></div><div class="skeleton detail-line" style="width: 64%"></div></div></section></div>';
        return;
      }
      const d = state.detail;
      if (!d) {
        detail.innerHTML = '<div class="empty">Select a finding to read the research.</div>';
        return;
      }
      const f = d.finding;
      const personal = state.privateUnlocked;
      const summary = f.displaySummary || f.summary;
      const research = d.sections.research || d.sections.tldr || f.summary;
      const mainSections = [
        personal ? sectionPanel("Fit for Sid", d.sections.fit) : "",
        reviewPanel(f),
        personal ? sectionPanel("Implementation idea", d.sections.implementation) : "",
        personal ? sectionPanel("Follow-ups", d.sections.followups) : "",
        research && research.trim() !== summary?.trim() ? sectionPanel("What it is", research) : "",
        sectionPanel("Public alternatives", d.sections.publicAlternatives || ""),
        sectionPanel("How to try it", d.sections.kickstarter),
        sectionPanel("Links", d.sections.links),
        workflowMapPanel(f),
        sectionPanel("Workflow audit", d.sections.workflow),
        sectionPanel("Source coverage", d.sections.coverage || ""),
        personal ? sectionPanel("Child artifact intake", d.sections.childArtifacts) : "",
        recoveryPanel(f),
        sectionPanel("Retry history", d.sections.retryHistory),
        personal && d.sections.extendedCapture ? sectionPanel("Extended capture", d.sections.extendedCapture) : "",
      ].filter(Boolean).join("");
      detail.innerHTML = \`
        <div class="detail">
          <div class="mobile-detail-bar">
            <button id="mobile-back" class="mobile-back" data-action="mobile-back">Findings</button>
            <div class="mobile-detail-context">
              <span>\${coverageLabel(f.quality.level)}</span>
              <span>\${escapeHtml(f.source.platform)}</span>
            </div>
          </div>
          <section class="hero">
            <div class="hero-main">
              <div class="breadcrumb">\${personal ? "Private radar" : "Public radar"} / \${escapeHtml(f.source.platform)} / \${coverageLabel(f.quality.level)}</div>
              <div class="headline">\${escapeHtml(f.displayTitle || f.title)}</div>
              <div class="summary">\${escapeHtml(summary)}</div>
              \${personal && f.triage?.kind === "dm_gated" ? '<div class="owner-note"><strong>Link offered by direct message.</strong> Check the original link before crediting a specific tool.</div>' : ""}
              <div class="hero-actions">
                \${personal ? '<button class="inline-action primary" data-action="review" aria-controls="sid-review-panel">Review finding</button>' : ""}
                \${f.source.url ? '<a class="inline-action' + (personal ? '' : ' primary') + '" href="' + escapeHtml(f.source.url) + '" target="_blank" rel="noopener">View original</a>' : ""}
                <button class="inline-action" data-action="copy-build" title="\${state.privateUnlocked ? 'Includes private project fit and implementation notes' : 'Includes source evidence for this finding'}">Copy build prompt</button>
                \${state.privateUnlocked ? '<button class="inline-action" data-action="copy-next">Copy next step</button>' : '<button class="inline-action" data-action="unlock">Unlock private notes</button>'}
              </div>
            </div>
            <div data-copy-fallback hidden><label>Build prompt<textarea readonly rows="8" style="width:100%"></textarea></label></div>
            \${privateSummary(f)}
          </section>
          <section class="body-grid">
            <div>
              \${mainSections}
              <div class="panel"><div class="panel-head">Raw extraction</div>\${extractionDetails(d)}</div>
            </div>
            <aside class="side">
              <div class="panel"><div class="panel-head">Source check</div><div class="panel-body">
                <div class="hint">The score measures how much evidence Radar captured. It doesn’t rate the tool.</div>
                <div class="row"><div class="row-label">Coverage score</div><div class="badge">\${f.quality.score}/100</div></div>
                <div class="row"><div class="row-label">Caption</div><div class="badge">\${evidenceBadge(f.evidence.caption)}</div></div>
                <div class="row"><div class="row-label">Transcript</div><div class="badge">\${evidenceBadge(f.evidence.transcript)}</div></div>
                <div class="row"><div class="row-label">On-screen text</div><div class="badge">\${evidenceBadge(f.evidence.ocr, "captured", "not captured")}</div></div>
                <div class="row"><div class="row-label">Repo or docs</div><div class="badge">\${evidenceBadge(f.evidence.repo || f.evidence.docs)}</div></div>
                \${f.diagnostics?.duplicateGroup ? '<div class="row"><div class="row-label">Duplicate cluster</div><div class="badge">' + escapeHtml(f.diagnostics.duplicateGroup.count) + ' · ' + escapeHtml(f.diagnostics.duplicateGroup.canonicalFindingId) + '</div></div>' : ""}
              </div></div>
              <div class="panel"><div class="panel-head">Triage</div><div class="panel-body">
                <div class="row"><div class="row-label">Kind</div><div class="badge">\${escapeHtml(triageLabel(f.triage?.kind || "unknown"))}</div></div>
                <div class="row"><div class="row-label">Retryable</div><div class="badge">\${f.triage?.retryable ? "yes" : "no"}</div></div>
                <div class="item-evidence">\${triageChips(f)}</div>
              </div></div>
              <div class="panel"><div class="panel-head">Why this score?</div><div class="panel-body">\${escapeHtml(f.quality.reasons.join(", ") || "Needs manual review.")}</div></div>
            </aside>
          </section>
        </div>\`;
      detail.querySelectorAll("[data-action]").forEach((button) => button.addEventListener("click", () => {
        if (button.dataset.action === "mobile-back") closeMobileView();
        if (button.dataset.action === "unlock") unlockPrivateView();
        if (button.dataset.action === "review" && state.privateUnlocked) {
          const panel = $("sid-review-panel");
          panel?.scrollIntoView({ block: "start" });
          panel?.querySelector("[data-review-decision]")?.focus({ preventScroll: true });
        }
        if (button.dataset.action === "copy-build") copyBuildPrompt(d, detail, state.privateUnlocked);
        if (button.dataset.action === "copy-next") {
          const text = nextTaskText(f, d.sections.followups);
          if (!navigator.clipboard?.writeText) return showToast(text);
          navigator.clipboard.writeText(text).then(() => showToast("Next step copied."), () => showToast(text));
        }
      }));
      detail.querySelectorAll("[data-workflow-finding]").forEach((link) => link.addEventListener("click", (event) => {
        event.preventDefault();
        selectFinding(link.dataset.workflowFinding, { openDetail: true, historyMode: "push" });
      }));
      bindReviewPanel(f);
    }

    async function copyBuildPrompt(data, detail, ownerView) {
      const text = buildFindingPrompt(data, ownerView, location.href);
      const fallback = detail.querySelector("[data-copy-fallback]");
      try {
        await navigator.clipboard.writeText(text);
        fallback.hidden = true;
        showToast("Build prompt copied.");
      } catch {
        fallback.hidden = false;
        const field = fallback.querySelector("textarea");
        field.value = text;
        field.focus();
        field.select();
        showToast("Select and copy the build prompt.");
      }
    }

    function detailCacheKey(id) {
      return (state.privateUnlocked ? "private:" : "public:") + id;
    }

    async function fetchFindingDetail(id, requestId) {
      const cacheKey = detailCacheKey(id);
      if (state.detailCache.has(cacheKey)) return state.detailCache.get(cacheKey);
      const path = state.privateUnlocked ? "/api/findings/" : "/api/public/findings/";
      const res = await fetch(path + encodeURIComponent(id), { headers: state.privateUnlocked ? requestHeaders() : {}, credentials: "same-origin" });
      if (requestId !== state.requestSeq || state.selectedId !== id) return null;
      if (!res.ok) return null;
      const detail = await res.json();
      state.detailCache.set(cacheKey, detail);
      return detail;
    }

    function prefetchNextFindings() {
      const selectedIndex = visibleFindings().findIndex((finding) => finding.id === state.selectedId);
      const next = visibleFindings().slice(Math.max(0, selectedIndex + 1), selectedIndex + 4);
      for (const finding of next) {
        const cacheKey = detailCacheKey(finding.id);
        if (state.detailCache.has(cacheKey)) continue;
        const path = state.privateUnlocked ? "/api/findings/" : "/api/public/findings/";
        fetch(path + encodeURIComponent(finding.id), { headers: state.privateUnlocked ? requestHeaders() : {}, credentials: "same-origin" })
          .then((res) => res.ok ? res.json() : null)
          .then((detail) => { if (detail) state.detailCache.set(cacheKey, detail); })
          .catch(() => {});
      }
    }

    function nextTaskText(f, followups) {
      if (!state.privateUnlocked) return "";
      const decision = reviewState.byId.get(f.id)?.review?.decision;
      const title = (f.displayTitle || f.title) + "\\n";
      if (decision === "Dismiss") return title + "Dismissed. No further work planned.";
      if (decision === "Bookmark") return title + "Saved for later. Revisit when the project needs it.";
      const pending = followups?.match(/^[-*] +\\[ \\] +(.+)$/m)?.[1]?.trim();
      if (pending) return title + pending;
      if (decision === "Try") return title + "Write down what success looks like before testing this idea.";
      if (f.recommendedAction === "Retry") return title + "Check the original source for missing links or text.";
      if (f.recommendedAction === "Skip") return title + "Set aside unless a specific project needs it.";
      if (f.recommendedAction === "Create task") return title + "Define one small test for " + (projectName(f) || "your project") + " and how to measure the result.";
      return title + "Check the original source, then choose Try, Bookmark or Dismiss.";
    }

    function isCurrentFindingSelection(id, requestId, historyMode) {
      if (requestId !== state.requestSeq || state.selectedId !== id) return false;
      if (historyMode !== "restore") return true;
      return history.state?.marker === mobileHistoryMarker
        && history.state.view === "finding"
        && history.state.findingId === id;
    }

    async function selectFinding(id, options = {}) {
      const historyMode = options.historyMode || "none";
      if (options.openDetail && isMobileViewport() && historyMode === "push") {
        pushMobileView("finding", id);
      }
      invalidateReleaseNotesLoad();
      state.view = "findings";
      state.selectedId = id;
      if (options.openDetail && isMobileViewport()) setMobileDetailOpen(true);
      const requestId = ++state.requestSeq;
      if (state.privateUnlocked) void loadReview(id);
      renderList();
      const cached = state.detailCache.get(detailCacheKey(id));
      if (cached) {
        state.detail = cached;
        renderDetail();
        prefetchNextFindings();
        return true;
      }
      const current = state.findings.find((finding) => finding.id === id);
      if (current) {
        state.detail = { finding: current, sections: { tldr: current.summary, shown: "", workflow: "", research: current.summary, links: "", kickstarter: "", fit: "", implementation: "", childArtifacts: "", followups: "", retryHistory: "", extractionWarnings: "" }, markdown: "" };
        renderDetail();
      }
      let detail;
      try {
        detail = await fetchFindingDetail(id, requestId);
      } catch {
        if (!isCurrentFindingSelection(id, requestId, historyMode)) return;
        if (historyMode === "restore") {
          restoreMobileListFallback("Could not restore finding.");
        } else {
          showToast("Could not load finding.");
        }
        return false;
      }
      if (!isCurrentFindingSelection(id, requestId, historyMode)) return;
      if (detail) {
        state.detail = detail;
        renderDetail();
        prefetchNextFindings();
        return true;
      }
      if (historyMode === "restore") {
        restoreMobileListFallback("Could not restore finding.");
      } else {
        showToast("Could not load finding.");
      }
      return false;
    }

    async function loadFindings(options = {}) {
      if (!options.preserveView) {
        invalidateReleaseNotesLoad();
        state.view = "findings";
      }
      state.loading = true;
      renderList();
      renderDetail();
      const res = await fetch(state.privateUnlocked ? "/api/findings" : "/api/public/findings", { headers: state.privateUnlocked ? requestHeaders() : {}, credentials: "same-origin" });
      if (!res.ok) {
        state.loading = false;
        $("finding-list").innerHTML = '<div class="empty">Could not load findings.</div>';
        return;
      }
      const body = await res.json();
      state.findings = body.findings || [];
      state.detailCache.clear();
      state.loading = false;
      selectFirstVisibleIfNeeded();
      renderList();
      refreshAuditView();
      if (options.preserveView && state.view === "release-notes") {
        renderDetail();
        return;
      }
      const entry = options.linkedFinding;
      if (entry && state.findings.some(finding => finding.id === entry)) {
        await selectFinding(entry, { openDetail: true, historyMode: "push" });
      } else if (state.selectedId) await selectFinding(state.selectedId);
      else renderDetail();
    }

    async function loadReleaseNotes(options = {}) {
      const historyMode = options.historyMode || "none";
      if (isMobileViewport() && historyMode === "push") pushMobileView("release-notes");
      state.view = "release-notes";
      if (isMobileViewport()) setMobileDetailOpen(true);
      const requestId = ++state.releaseNotesRequestSeq;
      state.releaseNotesLoading = true;
      renderReleaseNotes();
      try {
        const res = await fetch("/api/public/release-notes", { credentials: "same-origin" });
        if (!isCurrentReleaseNotesRequest(requestId)) return;
        if (!res.ok) {
          state.releaseNotesLoading = false;
          state.releaseNotes = [];
          showToast("Could not load release notes.");
          renderReleaseNotes();
          return;
        }
        const body = await res.json();
        if (!isCurrentReleaseNotesRequest(requestId)) return;
        state.releaseNotesLoading = false;
        state.releaseNotes = body.releases || [];
        renderReleaseNotes();
      } catch {
        if (!isCurrentReleaseNotesRequest(requestId)) return;
        state.releaseNotesLoading = false;
        state.releaseNotes = [];
        showToast("Could not load release notes.");
        renderReleaseNotes();
      }
    }

    $("search").addEventListener("input", (event) => {
      state.query = event.target.value;
      if (state.query.trim() && state.filter !== "all") resetFilterToAll();
      const previousId = state.selectedId;
      setMobileDetailOpen(false);
      renderList();
      if (state.selectedId && state.selectedId !== previousId) selectFinding(state.selectedId);
    });
    $("more-filters").addEventListener("click", () => setSecondaryFiltersOpen(!state.secondaryFiltersOpen));
    setSecondaryFiltersOpen(false);
    $("audit-toggle").addEventListener("click", () => setAuditPanelOpen($("audit-panel").hidden));
    setAuditPanelOpen(false);

    document.querySelectorAll(".filter[data-filter]").forEach((button) => button.addEventListener("click", () => {
      if (button.disabled) return;
      state.filter = button.dataset.filter || "all";
      setSecondaryFiltersOpen(false);
      const previousId = state.selectedId;
      setMobileDetailOpen(false);
      renderList();
      if (state.selectedId && state.selectedId !== previousId) selectFinding(state.selectedId);
    }));
    $("refresh").addEventListener("click", () => state.view === "release-notes" ? loadReleaseNotes({ historyMode: "none" }) : loadFindings());
    $("release-notes").addEventListener("click", () => loadReleaseNotes({ historyMode: "push" }));

    async function unlockPrivateView() {
      if (state.privateUnlocked) return true;
      const password = prompt("Enter password to unlock Sid-specific project fit and actions");
      if (!password) return false;
      const res = await fetch("/api/unlock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ password }),
      });
      if (!res.ok) {
        showToast("Password did not unlock Sid view.");
        return false;
      }
      state.privateUnlocked = true;
      updateStats();
      showToast("Sid view unlocked.");
      await loadRuns();
      await loadFindings();
      return true;
    }

    $("unlock").addEventListener("click", () => unlockPrivateView());
    $("add-url").addEventListener("click", async () => {
      if (!state.privateUnlocked) {
        const unlocked = await unlockPrivateView();
        if (!unlocked) return;
      }
      const url = prompt("Paste an Instagram, TikTok, YouTube, GitHub, or article URL");
      if (!url) return;
      const res = await fetch("/runs", { method: "POST", headers: { ...requestHeaders(), "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ url }) });
      showToast(res.ok ? "Queued for research." : "Could not queue URL.");
    });

    window.addEventListener("resize", () => {
      if (!isMobileViewport()) setMobileDetailOpen(false);
      setSecondaryFiltersOpen(isMobileViewport() ? state.secondaryFiltersOpen : false);
    });

    window.addEventListener("popstate", (event) => {
      if (!isMobileViewport()) return;
      void restoreMobileHistory(event.state);
    });

    initializeMobileHistoryRoot();

    renderList();
    renderDetail();
    syncSession().finally(async () => {
      await loadRuns();
      await loadFindings({ preserveView: true, linkedFinding: new URLSearchParams(location.search).get("finding") });
    });
  </script>
</body>
</html>`;
