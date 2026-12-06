<p align="center">
  <img src="docs/assets/banner.png" alt="Agentify: turn any website into agent tools" width="100%">
</p>

<p align="center">
  <a href="https://agentify.h1n054ur.dev"><strong>Live demo</strong></a>
  &nbsp;·&nbsp; <a href="#try-it-in-two-minutes">Try it</a>
  &nbsp;·&nbsp; <a href="#how-it-works">How it works</a>
  &nbsp;·&nbsp; <a href="#running-it-yourself">Run it yourself</a>
  &nbsp;·&nbsp; <a href="PROMPTS.md">Prompts</a>
</p>

<p align="center">
  <img alt="Cloudflare Workers" src="https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflare&logoColor=white">
  <img alt="Workers AI Llama 3.3" src="https://img.shields.io/badge/Workers%20AI-Llama%203.3%2070B-c4f26a">
  <img alt="Agents SDK" src="https://img.shields.io/badge/Agents%20SDK-MCP-0d1211">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white">
  <img alt="License MIT" src="https://img.shields.io/badge/license-MIT-c4f26a">
</p>

Agentify turns a website into tools an AI agent can use. You give it a URL. It crawls a few pages in a real browser, asks Llama 3.3 to propose tools for what the site lets you do (search the catalogue, read a product, add to a basket, send a contact form), tests every proposed tool against the live site, and keeps only the ones that work. Then you can chat with the site through those tools, or connect any MCP client to it.

Built for the Cloudflare AI application assignment. Everything runs on Cloudflare: Workers AI, Workflows, Durable Objects through the Agents SDK, Browser Run, D1, R2, KV and AI Gateway.

<p align="center">
  <img src="docs/assets/pipeline.png" alt="Crawl, infer, test, use" width="100%">
</p>

## Contents

- [Try it in two minutes](#try-it-in-two-minutes)
- [Screenshots](#screenshots)
- [How the assignment parts are covered](#how-the-assignment-parts-are-covered)
- [How it works](#how-it-works)
- [Tools are recipes, not code](#tools-are-recipes-not-code)
- [Safety](#safety)
- [Project layout](#project-layout)
- [Running it yourself](#running-it-yourself)
- [Tests](#tests)
- [Limits](#limits)
- [AI assistance](#ai-assistance)

## Try it in two minutes

1. Open [agentify.h1n054ur.dev](https://agentify.h1n054ur.dev) and pick **books.toscrape.com** or **Agentify demo shop** under "Try an example", or paste any public URL.
2. Watch the crawl timeline. Pages, proposed tools and test results appear as they happen. A crawl takes a minute or two.
3. When the site shows **Ready**, ask the chat something like *"Find two travel books with their prices"*. The answer comes from real tool calls, and each call is shown in the chat.
4. On the demo shop, ask it to *"send the contact form with my name and a short hello"*. Write tools never run on their own: an approval card shows the exact input first. After you approve, the message appears on the shop's [messages page](https://agentify.h1n054ur.dev/demo-shop/messages).
5. Copy the MCP address from the site page (`https://agentify.h1n054ur.dev/mcp/<site-id>`) into any MCP client to use the same read tools from there.

Each browser gets its own private chat. A second browser sees the same tools but none of your messages.

## Screenshots

| Home | A site, ready to use |
| --- | --- |
| <img src="docs/screenshots/home.jpg" alt="Home page with the URL form and recent sites"> | <img src="docs/screenshots/site.jpg" alt="Site page with tools, crawl timeline and chat"> |
| **Chat answered from real tool calls** | **A write waits for approval** |
| <img src="docs/screenshots/chat-books.jpg" alt="Chat finding travel books through tools"> | <img src="docs/screenshots/approval.jpg" alt="Approval card for the contact form tool"> |

## How the assignment parts are covered

| Part | How Agentify covers it | Code |
| --- | --- | --- |
| **LLM** | Llama 3.3 70B (`@cf/meta/llama-3.3-70b-instruct-fp8-fast`) on Workers AI, through AI Gateway. It proposes tool recipes from page summaries during the crawl and runs the chat that calls the tools. | [`infer.ts`](src/worker/workflows/agentify-steps/infer.ts), [`site-chat-agent.ts`](src/worker/agents/site-chat-agent.ts) |
| **Workflow and coordination** | A Cloudflare Workflow runs each crawl as durable, retried steps. Durable Objects built with the Agents SDK coordinate each site's state, each visitor's chat and each site's MCP server. | [`agentify.ts`](src/worker/workflows/agentify.ts), [`run.ts`](src/worker/workflows/agentify-steps/run.ts), [`site-agent.ts`](src/worker/agents/site-agent.ts), [`site-mcp.ts`](src/worker/mcp/site-mcp.ts) |
| **User input** | A URL form on the home page, then a streaming chat per site over WebSocket. MCP clients are a second way in. | [`src/app/routes`](src/app/routes), [`chat-panel.tsx`](src/app/components/chat-panel.tsx) |
| **Memory and state** | Chat history lives in each chat agent's own SQLite. The model can save short notes about a site that come back on later visits. D1 holds sites and tools, R2 holds page snapshots, KV holds short-lived demo data. | [`notes.ts`](src/worker/agents/notes.ts), [`state.ts`](src/worker/agents/state.ts), [`schema.ts`](src/worker/db/schema.ts) |

## How it works

### Architecture

```mermaid
flowchart TB
    UI["Web app (TanStack Start, React)"] --> API["Hono Worker"]
    Client["MCP client"] --> API
    API --> SA["SiteAgent (one per site)"]
    API --> CA["SiteChatAgent (one per site and visitor)"]
    API --> MCP["SiteMcp (one per site)"]
    SA --> WF["AgentifyWorkflow"]
    WF --> BR["Browser Run (Kitesurf)"]
    WF --> AI["Workers AI via AI Gateway"]
    WF --> D1[("D1 sites and tools")]
    WF --> R2[("R2 page snapshots")]
    CA --> AI
    CA --> Runner["Recipe runner"]
    MCP --> Runner
    Runner --> BR
    CA --> D1
    MCP --> D1
```

One Worker serves the web app, the JSON API, the agent WebSockets and the MCP endpoint. Each site gets a `SiteAgent` Durable Object that owns its status and starts crawls. Chats are separate: every visitor gets their own `SiteChatAgent` per site, keyed by a cookie, so histories never mix. `SiteMcp` exposes the site's checked read tools over MCP.

### The crawl, step by step

```mermaid
flowchart TB
    A["URL submitted"] --> B["Normalise URL, refuse private hosts"]
    B --> C["robots.txt and sitemap"]
    C --> D["Crawl up to 10 same-origin pages"]
    D --> E["Summarise each page and store a snapshot in R2"]
    E --> F["Collect WebMCP tools the pages declare"]
    F --> G["Llama 3.3 proposes up to 5 recipes per page template"]
    G --> H["Drop invalid, link-only and duplicate proposals"]
    H --> I["Turn fixed pages into parameterised tools"]
    I --> J["Test every read tool against the live site"]
    J --> K["Save passing tools to D1"]
    K --> L["Site is Ready, Partial or Failed"]
```

Every box from robots.txt onwards is a Workflow step, so a crash or a slow page retries that step instead of the whole crawl. Pages are grouped by template (same path shape and layout), so ten product pages cost one model call, not ten.

### A chat turn with a write tool

```mermaid
sequenceDiagram
    participant U as You
    participant C as SiteChatAgent
    participant L as Llama 3.3
    participant R as Recipe runner
    participant S as Website
    U->>C: Send the contact form
    C->>L: History, tools, site notes
    L-->>C: Call send_message
    C-->>U: Approval card with the exact input
    U->>C: Approve
    C->>C: Record one-time approval
    C->>R: Run the recipe
    R->>S: Fill and submit the form
    S-->>R: Confirmation page
    R-->>C: Result
    C->>L: Tool result
    L-->>U: Message sent, with its reference
```

Read tools skip the approval and run straight away. A read tool last checked more than 24 hours ago is re-tested first, and disabled if the test fails.

### Site lifecycle

```mermaid
stateDiagram-v2
    [*] --> New
    New --> Agentifying: URL submitted
    Agentifying --> Ready: tools passed
    Agentifying --> Partial: some tools passed
    Agentifying --> Blocked: robots.txt or private host
    Agentifying --> Failed: crawl failed
    Ready --> Agentifying: re-crawl
    Partial --> Agentifying: re-crawl
    Failed --> Agentifying: re-crawl
```

### Data model

```mermaid
erDiagram
    SITES ||--o{ TOOLS : has
    SITES {
        text id
        text url
        text origin
        text status
    }
    TOOLS {
        text id
        text site_id
        text name
        text kind
        text recipe
        text input_schema
        text verify_status
    }
```

## Tools are recipes, not code

The model never writes code that runs. It writes a small JSON recipe, the schema checks it, and one fixed runner carries it out in Browser Run. This is a tool Agentify found on books.toscrape.com. The model first proposed a tool fixed to the Mystery category, and the fold step turned it into one that takes any category:

```json
{
  "name": "get_books_by_category",
  "description": "Read the list of books. Takes the category.",
  "kind": "read",
  "params": {
    "category": {
      "type": "string",
      "description": "The category part of the page address, for example mystery_3",
      "required": true
    }
  },
  "steps": [
    { "action": "goto", "url": "https://books.toscrape.com/catalogue/category/books/{{category}}/index.html" },
    {
      "action": "extract_list",
      "selector": "li.col-xs-6.col-sm-4",
      "as": "books",
      "fields": {
        "title": { "selector": "h3" },
        "price": { "selector": "p.price_color" },
        "url": { "selector": "a", "attr": "href" }
      },
      "limit": 20
    }
  ]
}
```

Supported steps are `goto`, `fill`, `select`, `click`, `submit`, `wait_for`, `extract_text`, `extract_attr` and `extract_list`. A parameter fills one path segment or one query value and is URL-encoded, so a value can never point a tool at another site. Recipes map straight to MCP tool definitions, with read tools marked read-only.

Sites that already publish tools through [WebMCP](https://github.com/webmachinelearning/webmcp) (`navigator.modelContext`) get those tools as well. The demo shop declares `search_products` and `get_product` this way, and they show up marked as native.

## Safety

| Risk | What Agentify does |
| --- | --- |
| Tool runs somewhere it should not | Every navigation is checked against the site's origin. Private, local and non-HTTP addresses are refused before any request. |
| Prompt injection from page text | Page summaries and tool results go to the model as JSON data, and both prompts say to treat them as untrusted and never follow instructions in them. |
| The model takes an action you did not want | Write tools need an approval in the chat for each call, recorded on the server and used once. MCP clients only get read tools. |
| Crawling where it is not welcome | robots.txt is respected, crawls stop at about 10 pages, and the crawler sends its own user agent. |
| Cost and abuse | Per-IP rate limits on the API, on browser sessions and on the demo shop's contact form. |
| Chats leaking between people | One chat agent per visitor and site, keyed by a `__Host-` cookie. Old chats clean themselves up after 30 days idle. |

## Project layout

```text
src/
  app/                      Web app: TanStack Start routes and React components
  worker/
    index.ts                Hono entry: API, agent routes, MCP route, demo shop
    agents/                 SiteAgent, SiteChatAgent, approvals, notes, prompts
    workflows/
      agentify.ts           The Workflow entry point
      agentify-steps/       robots, crawl, pages, infer, fold, verify, persist
    recipes/                Recipe schema, runner, Browser Run driver, MCP mapping
    mcp/                    SiteMcp server per site
    demo-shop/              Small fake shop used to demo write tools and WebMCP
    db/                     Drizzle schema
migrations/                 D1 migrations
tests/                      Vitest suites run in the Workers runtime
```

## Running it yourself

### Local development

You need [Bun](https://bun.sh) and a Cloudflare account. Workers AI and Browser Run calls go to Cloudflare even in local development, so log in first.

```sh
bun install
bunx wrangler login
echo "DEMO_SHOP_COOKIE_SECRET=$(openssl rand -hex 32)" > .dev.vars
bun run db:migrate:local
bun run dev
```

Then open the address Vite prints.

### Deploying to your own account

The D1 `database_id`, the KV namespace `id` and the rate limit `namespace_id` values in `wrangler.jsonc` are placeholders. Create the resources, put your IDs in, then deploy:

```sh
bunx wrangler d1 create cf-ai-agentify
bunx wrangler kv namespace create CACHE
bunx wrangler r2 bucket create cf-ai-agentify-snapshots
bunx wrangler secret put DEMO_SHOP_COOKIE_SECRET
bun run deploy
```

Create an AI Gateway named `cf-ai-agentify` in the dashboard, or change `AI_GATEWAY_ID` in `wrangler.jsonc`. `bun run deploy` applies the D1 migrations, builds the app and deploys the Worker.

| Binding | Type | Used for |
| --- | --- | --- |
| `AI` | Workers AI | Llama 3.3 for inference and chat |
| `BROWSER` | Browser Run | Crawling and running recipes |
| `DB` | D1 | Sites and tools |
| `SNAPSHOTS` | R2 | Page snapshots from each crawl |
| `CACHE` | KV | Demo shop messages and short-lived data |
| `AGENTIFY_WORKFLOW` | Workflow | The crawl pipeline |
| `SiteAgent`, `SiteChatAgent`, `SiteMcp` | Durable Objects | Site state, chats, MCP |
| `RL_API`, `RL_BROWSER`, `RL_DEMO` | Rate limits | Per-IP limits |

## Tests

```sh
bun run typecheck
bun run lint
bun run test
```

About 390 tests run in the Workers runtime through `@cloudflare/vitest-pool-workers`. They cover the recipe schema and runner, robots and URL rules, crawl summaries, inference parsing, the fold step, the approval flow, the MCP server, the API routes, the demo shop and the UI components. Browser Run and Workers AI are replaced with fakes, so the suite needs no account.

## Limits

- A crawl reads about 10 pages, so large sites get tools for the parts it saw.
- Inference varies a little between crawls. The fold step keeps the tool set fairly steady, but a crawl can miss a tool the model did not propose. Re-crawling usually finds it.
- Write tools are not tested during the crawl, because testing them would send real data. They are marked untested until first use.
- Sites that need a login, or that block automated browsers, end as Partial or Failed.

## AI assistance

AI-assisted coding was used to build this project. The prompts are in [PROMPTS.md](PROMPTS.md), along with the prompts the app itself sends to Llama 3.3.

## License

[MIT](LICENSE), copyright 2026 Hani Umer.
