// Independently reviewed primary documentation. These are reading suggestions,
// never claims about which exact artifact a creator shared behind a DM.
type ReadingGuide = { matches: RegExp[]; name: string; url: string; takeaway: string };
export const readingGuides: ReadingGuide[] = [
  {
    matches: [/\btailscale\b/i, /\b(tailnet|serve|server|private network|self[- ]host\w*|projects?)\b/i],
    name: "Tailscale Serve",
    url: "https://tailscale.com/kb/1242/tailscale-serve",
    takeaway: "Serve makes an app on your computer reachable inside your private network. If you need a dashboard while travelling, the computer hosting it still has to stay on.",
  },
  {
    matches: [/\btailscale\b/i, /\b(taildrop|files?|send|devices?)\b/i],
    name: "Taildrop",
    url: "https://tailscale.com/kb/1106/taildrop",
    takeaway: "Taildrop moves a file between your own devices. A colleague on the same network still cannot receive it through Taildrop.",
  },
  {
    matches: [/\bwan\s*2\.2\b/i, /\b(video|local|computer|ti2v)\b/i],
    name: "Wan 2.2 model card",
    url: "https://huggingface.co/Wan-AI/Wan2.2-TI2V-5B",
    takeaway: "The 5B model can generate 720p video at 24 frames per second. The example for one graphics card calls for at least 24 GB of video memory. Check your hardware before counting on free local rendering.",
  },
  {
    matches: [/\bapp store\b/i, /\b(pre[- ]?submit|review|submission|rejection|compliance)\b/i],
    name: "Apple’s app review checklist",
    url: "https://developer.apple.com/app-store/review/guidelines/#app-completeness",
    takeaway: "A reviewer needs to reach the feature you submit. Check links on a fresh installation and supply a working demo account if sign-in is required. Passing this check alone cannot guarantee approval.",
  },
  {
    matches: [/\b(?:mcp|deferred tool loading)\b/i, /\b(filter\w*|code execution|load\w* tools)\b/i],
    name: "Anthropic’s example of code execution with MCP",
    url: "https://www.anthropic.com/research/code-execution-with-mcp",
    takeaway: "A script can select the rows you need before the model reads a spreadsheet. Compare its answers against the full sheet on questions with known answers. A smaller input is only useful if the filter keeps the evidence.",
  },
  {
    matches: [/\bprompt injection\b/i, /\b(recruit\w*|profile|documents?|instructions?)\b/i],
    name: "OWASP’s prompt injection guide",
    url: "https://genai.owasp.org/llmrisk/llm01-prompt-injection/",
    takeaway: "A recruiting assistant can draft a note from a public profile without permission to send it. OWASP recommends limiting privileges and requiring human approval for consequential actions.",
  },
];
