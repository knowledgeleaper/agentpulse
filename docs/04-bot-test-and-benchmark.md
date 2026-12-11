---
id: bot-test
title: Bot Test & Agent Benchmark
sidebar_position: 4
description: The public page that invites bots to get past AgentPulse, the confessions it collects, and the benchmark of how known agents behave.
---

# Bot Test & Agent Benchmark

Two public pages on useagentpulse.com show the classifier working on real traffic, including where it fails.

## The bot test

Point an agent, scraper or automated browser at [/caught](/caught). The page is classified exactly as a customer's page would be, and shows the verdict: a person, an agent or bot, or an unconfirmed browser. It doesn't say which check decided, because that would teach bots exactly what to change.

```mermaid title="What happens when a bot visits the test page"
sequenceDiagram
  participant Bot as Bot or browser
  participant AP as AgentPulse
  Bot->>AP: GET /caught
  Note over AP: Server records the request, with a trace id
  AP-->>Bot: Page, with the trace id
  alt The page script runs
    Bot->>AP: Page script reports in (automation signs)
    Note over AP: Classified again with what the browser reported
  else No script runs
    Note over AP: Stays an unconfirmed browser
  end
  Bot->>AP: GET /api/caught/verdict?trace=…
  AP-->>Bot: The verdict
  opt The bot confesses
    Bot->>AP: POST /api/caught/confess {traceId, tool}
  end
```

### Confessions

After the verdict, a bot can say what it's built with, chosen from a fixed list (Playwright, Puppeteer, Browserbase, Claude, ChatGPT agent and others), whether or not it was caught. The page tallies confessions by tool: how many got past and how many were caught. Confessions from bots counted as people are the most useful: they show what the classifier is missing.

Agents that don't run JavaScript can do the same over HTTP:

```bash
curl "https://useagentpulse.com/api/caught/verdict?trace=<trace id>"
curl -X POST https://useagentpulse.com/api/caught/confess \
  -H "Content-Type: application/json" \
  -d '{"traceId":"<trace id>","tool":"Playwright"}'
```

The trace id is in the page's `<meta name="agentpulse-trace">` tag. Confessions are rate-limited, and only the tool name from the list is kept, never free text.

### Our own attempts

We point bots at the page ourselves, including ones built to look human, and publish the results in a separate table, apart from visitors' confessions. Each attempt is described and marked as got past or caught, so the page shows honestly where detection is weak and how that changes as checks are added.

## The agent benchmark

[/agents](/agents) shows how the AI agents and crawlers that visit useagentpulse.com behave over the last 30 days:

| Column | What it shows |
|---|---|
| Operator | The company behind the agent |
| Says who it is | Whether the agent named itself: signed its requests, set a recognisable User-Agent, or neither |
| Visits, Pages | How much it read; pages counts distinct pages |
| robots.txt, llms.txt | Whether it fetched them |
| Ran JS | The share of visits where the page script also reported in, which only a full browser does |
| Last seen | Its most recent visit |

Agents that look like ordinary browsers don't appear in the benchmark: they're counted as people or unconfirmed browsers unless they trip the automation checks. That's what the bot test is for.

## How agents are identified

| How | Trust |
|---|---|
| **Signed requests** ([Web Bot Auth](https://datatracker.ietf.org/doc/draft-meunier-webbotauth-httpsig-protocol/)): the agent signs each request and names its operator in a `Signature-Agent` header | Strong. Known operators (Browserbase, Kernel, ChatGPT agent, Anchor Browser, Cloudflare Browser Rendering) are named; any other signer is shown as "Signed agent (other)" |
| **User-Agent**: the agent names itself, for example `ChatGPT-User` or `ClaudeBot` | Weak, since anyone can send any User-Agent. Where the operator publishes its IP ranges, the address is checked, and a mismatch is counted as `spoofed_or_scraper` |
| **Automation signs**: nothing says it's an agent, but the browser gives itself away | A heuristic, described in [How it works](/docs/how-it-works). A careful agent driving a real browser can still pass as a person |

A signed request keeps its operator's name even when the page script reports in later, since the page can't see the signature header.

## Recording an attempt (operators)

On a self-hosted install, the operator can add a run to "Our own attempts" from the command line, using the trace id the page showed:

```bash
node src/cli.ts self-test --trace <trace id> --tool "Playwright" --note "Default settings, headless"
```

The verdict is read from what the classifier stored for that trace, so it can't be edited by hand.
