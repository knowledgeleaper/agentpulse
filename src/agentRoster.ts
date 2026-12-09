export type Identification = 'user_agent' | 'signature' | 'none';

export interface RosterAgent {
  name: string;
  operator: string;
  identifies: Identification;
  // Classifier actor names whose visits belong to this agent; empty when it can't be told apart from a browser
  actorNames: string[];
  note: string;
}

export const ROSTER: RosterAgent[] = [
  { name: 'ChatGPT agent', operator: 'OpenAI', identifies: 'signature', actorNames: ['ChatGPT agent'], note: 'Drives a browser and signs its requests.' },
  { name: 'ChatGPT-User', operator: 'OpenAI', identifies: 'user_agent', actorNames: ['ChatGPT-User'], note: 'Fetches a page when someone asks ChatGPT about it. Checked against OpenAI\'s IP ranges.' },
  { name: 'Claude-User', operator: 'Anthropic', identifies: 'user_agent', actorNames: ['Claude-User'], note: 'Fetches a page when someone asks Claude about it.' },
  { name: 'Perplexity-User', operator: 'Perplexity', identifies: 'user_agent', actorNames: ['Perplexity-User'], note: 'Fetches a page for a Perplexity answer.' },
  { name: 'Grok', operator: 'xAI', identifies: 'user_agent', actorNames: ['Grok'], note: 'Counted when it sends GrokBot or xAI-Grok. xAI doesn\'t document these, and Grok is reported to browse as plain Chrome too.' },
  { name: 'Muse', operator: 'Meta', identifies: 'none', actorNames: [], note: 'No published User-Agent or signature. It runs Chrome on a cloud machine, so it counts as a person unless it trips the automation checks.' },
  { name: 'Meta-ExternalFetcher', operator: 'Meta', identifies: 'user_agent', actorNames: ['Meta-ExternalFetcher'], note: 'Fetches a link someone shared with Meta AI.' },
  { name: 'Browserbase', operator: 'Browserbase', identifies: 'signature', actorNames: ['Browserbase'], note: 'Cloud browsers. Signed sessions are named here; unsigned ones look like Chrome and show up as browser agents when they give themselves away.' },
  { name: 'Kernel', operator: 'Kernel', identifies: 'signature', actorNames: ['Kernel'], note: 'Cloud browsers. Signing is opt-in per customer, so most Kernel traffic is unsigned Chrome.' },
  { name: 'Anchor Browser', operator: 'Anchor', identifies: 'signature', actorNames: ['Anchor Browser'], note: 'Cloud browsers that sign requests.' },
  { name: 'OAI-SearchBot', operator: 'OpenAI', identifies: 'user_agent', actorNames: ['OAI-SearchBot'], note: 'Indexes pages for ChatGPT search.' },
  { name: 'Claude-SearchBot', operator: 'Anthropic', identifies: 'user_agent', actorNames: ['Claude-SearchBot'], note: 'Indexes pages for Claude\'s search.' },
  { name: 'PerplexityBot', operator: 'Perplexity', identifies: 'user_agent', actorNames: ['PerplexityBot'], note: 'Indexes pages for Perplexity.' },
  { name: 'xAI-SearchBot', operator: 'xAI', identifies: 'user_agent', actorNames: ['xAI-SearchBot'], note: 'Indexes pages for Grok\'s search. Seen in the wild; xAI hasn\'t documented it.' },
  { name: 'GPTBot', operator: 'OpenAI', identifies: 'user_agent', actorNames: ['GPTBot'], note: 'Collects training data.' },
  { name: 'ClaudeBot', operator: 'Anthropic', identifies: 'user_agent', actorNames: ['ClaudeBot'], note: 'Collects training data.' },
];

export const ROSTER_ACTOR_NAMES = new Set(ROSTER.flatMap((a) => a.actorNames));
