# Agentify

Agentify takes a website URL, discovers its actions, and saves checked tools for chat and MCP clients. Tools use declarative JSON recipes run by a fixed runner.

Live demo: [agentify.h1n054ur.dev](https://agentify.h1n054ur.dev)

TODO: Add a short walkthrough of the finished demo.

## Assignment components

| Component | Coverage |
| --- | --- |
| LLM | Llama 3.3 on Workers AI via AI Gateway infers tool recipes. |
| Coordination | Cloudflare Workflows handles discovery and checks. Agents SDK Durable Objects coordinate each site's chat and MCP tools. |
| Input | Enter a website URL in the home page form, then request tools in the chat. |
| Memory | Durable Object SQLite stores agent state. D1 stores discovered sites and tools. |

TODO: Link each component to its implementation.

## Architecture

```mermaid
flowchart TB
    Chat[Chat UI] --> API[Hono API and MCP routes]
    API --> Site[Site agent]
    API --> MCP[MCP server per site]
    Site --> Workflow[Agentify workflow]
    Workflow --> Crawl[Kitesurf crawl and checks]
    Crawl --> AI[Workers AI via AI Gateway]
    AI --> Storage[D1, R2 snapshots]
    Site --> Runner[Tool runner on Kitesurf]
    MCP --> Runner
```

TODO: Describe the request flow and saved data.

## Running locally

Use Bun, then install dependencies, apply local migrations, and start the app:

```sh
bun install
bun run db:migrate:local
bun run dev
```

TODO: Add the required local bindings and environment values once the app configuration is ready.

## Deploying

CI verifies pushes to main and pull requests. A push to main deploys after verification passes, using `CLOUDFLARE_API_TOKEN` from secrets and `CLOUDFLARE_ACCOUNT_ID` from variables.

The Worker needs `DEMO_SHOP_COOKIE_SECRET` for stable demo carts. Set it with `wrangler secret put DEMO_SHOP_COOKIE_SECRET`.

```sh
bun run db:migrate:remote
bun run build
bunx wrangler deploy
```

TODO: Add resource setup and first deployment instructions.

## Tests

```sh
bun run typecheck
bun run lint
bunx vitest run
```

TODO: Describe test coverage and demo checks.

## Limits and safety

- Crawls and tools stay on the same origin.
- Private hosts are refused.
- Crawls respect robots.txt.
- Crawls stop at about 10 pages.
- Write tools need approval in the chat.
- Requests have a per-IP rate limit.

TODO: Document the final limits and remaining caveats.

## Contributing

Run `git config core.hooksPath .githooks` to enable the UTC commit check.

## License

[MIT](LICENSE), copyright 2026 Hani Umer.
