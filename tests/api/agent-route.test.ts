import { env, runInDurableObject, SELF } from "cloudflare:test";
import { getAgentByName } from "agents";
import type { UIMessage } from "ai";
import { beforeEach, describe, expect, it } from "vitest";
import type { SiteChatAgent } from "../../src/worker/agents/site-chat-agent";
import { guardAgentRoute } from "../../src/worker/api/agent-route";
import { chatInstanceName, VISITOR_COOKIE } from "../../src/worker/api/visitor";
import { clearSites, seedSite } from "./helpers";

const VISITOR_A = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const VISITOR_B = "5f6e7d8c-9b0a-4f1e-a2d3-c4b5a6978877";
const cookieFor = (visitor: string) => ({ cookie: `${VISITOR_COOKIE}=${visitor}` });

beforeEach(clearSites);

describe("guardAgentRoute", () => {
  const exists = (ids: string[]) => async (id: string) => ids.includes(id);

  it("lets a SiteAgent through for an existing site", async () => {
    await expect(
      guardAgentRoute({ className: "SiteAgent", name: "shop-example-com" }, exists(["shop-example-com"])),
    ).resolves.toBeUndefined();
  });

  it("refuses other Durable Object classes with a JSON 404", async () => {
    const res = await guardAgentRoute(
      { className: "SiteMcp", name: "shop-example-com" },
      exists(["shop-example-com"]),
    );
    expect(res?.status).toBe(404);
    expect(await res?.json()).toEqual({ error: { code: "not_found", message: expect.any(String) } });
  });

  it("refuses malformed names without looking them up", async () => {
    let lookedUp = false;
    const res = await guardAgentRoute({ className: "SiteAgent", name: "Not.Valid" }, async () => {
      lookedUp = true;
      return true;
    });
    expect(res?.status).toBe(404);
    expect(lookedUp).toBe(false);
  });

  it("refuses sites that were never agentified", async () => {
    const res = await guardAgentRoute({ className: "SiteAgent", name: "unknown-example" }, exists([]));
    expect(res?.status).toBe(404);
  });

  it("lets a visitor through to their own chat instance for an existing site", async () => {
    await expect(
      guardAgentRoute(
        { className: "SiteChatAgent", name: chatInstanceName("shop-example-com", VISITOR_A) },
        exists(["shop-example-com"]),
        VISITOR_A,
      ),
    ).resolves.toBeUndefined();
  });

  it("refuses a chat instance that belongs to another visitor", async () => {
    const res = await guardAgentRoute(
      { className: "SiteChatAgent", name: chatInstanceName("shop-example-com", VISITOR_A) },
      exists(["shop-example-com"]),
      VISITOR_B,
    );
    expect(res?.status).toBe(404);
    expect(await res?.json()).toEqual({ error: { code: "not_found", message: expect.any(String) } });
  });

  it("refuses a chat instance without a visitor cookie, or for a missing site", async () => {
    const name = chatInstanceName("shop-example-com", VISITOR_A);
    expect(
      (await guardAgentRoute({ className: "SiteChatAgent", name }, exists(["shop-example-com"]), null))
        ?.status,
    ).toBe(404);
    expect((await guardAgentRoute({ className: "SiteChatAgent", name }, exists([]), VISITOR_A))?.status).toBe(
      404,
    );
  });

  it("refuses a bare site id as a chat instance name", async () => {
    const res = await guardAgentRoute(
      { className: "SiteChatAgent", name: "shop-example-com" },
      exists(["shop-example-com"]),
      VISITOR_A,
    );
    expect(res?.status).toBe(404);
  });
});

describe("/agents/* on the Worker entry", () => {
  it("routes /agents/site-chat-agent/<siteId> to the visitor's chat (get-messages answers JSON)", async () => {
    await seedSite("routed-example", "https://routed.example", "ready", Date.now());

    const res = await SELF.fetch("https://agentify.test/agents/site-chat-agent/routed-example/get-messages", {
      headers: cookieFor(VISITOR_A),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await res.json()).toEqual([]);
  });

  it("keeps a separate chat history for each visitor on the same site", async () => {
    await seedSite("routed-example", "https://routed.example", "ready", Date.now());
    const message: UIMessage = { id: "m1", role: "user", parts: [{ type: "text", text: "only for A" }] };
    const stub = await getAgentByName(env.SiteChatAgent, chatInstanceName("routed-example", VISITOR_A));
    await runInDurableObject(stub, (agent: SiteChatAgent) => agent.persistMessages([message]));

    const url = "https://agentify.test/agents/site-chat-agent/routed-example/get-messages";
    const a = await SELF.fetch(url, { headers: cookieFor(VISITOR_A) });
    const b = await SELF.fetch(url, { headers: cookieFor(VISITOR_B) });

    expect(await a.json()).toEqual([expect.objectContaining({ id: "m1" })]);
    expect(await b.json()).toEqual([]);
  });

  it("refuses another visitor's chat instance addressed by its full name", async () => {
    await seedSite("routed-example", "https://routed.example", "ready", Date.now());
    const url = `https://agentify.test/agents/site-chat-agent/${chatInstanceName("routed-example", VISITOR_A)}`;

    const own = await SELF.fetch(`${url}/get-messages`, { headers: cookieFor(VISITOR_A) });
    const other = await SELF.fetch(`${url}/get-messages`, { headers: cookieFor(VISITOR_B) });
    const socket = await SELF.fetch(url, { headers: { ...cookieFor(VISITOR_B), upgrade: "websocket" } });

    expect(own.status).toBe(200);
    expect(other.status).toBe(404);
    expect(await other.json()).toEqual({ error: { code: "not_found", message: expect.any(String) } });
    expect(socket.status).toBe(404);
    expect(socket.webSocket).toBeNull();
  });

  it("refuses the chat route without a visitor cookie", async () => {
    await seedSite("routed-example", "https://routed.example", "ready", Date.now());

    const res = await SELF.fetch("https://agentify.test/agents/site-chat-agent/routed-example/get-messages");

    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("not_found");
  });

  it("upgrades the bare site id to the caller's chat WebSocket", async () => {
    await seedSite("routed-example", "https://routed.example", "ready", Date.now());
    const connectionId = crypto.randomUUID();
    const res = await SELF.fetch(
      `https://agentify.test/agents/site-chat-agent/routed-example?_pk=${connectionId}`,
      {
        headers: { ...cookieFor(VISITOR_A), upgrade: "websocket" },
      },
    );

    expect(res.status).toBe(101);
    const socket = res.webSocket;
    if (!socket) throw new Error("Expected a WebSocket");
    socket.accept();
    try {
      for (const visitor of [VISITOR_A, VISITOR_B]) {
        const stub = await getAgentByName(env.SiteChatAgent, chatInstanceName("routed-example", visitor));
        await runInDurableObject(stub, (agent: SiteChatAgent) => {
          expect(agent.getConnection(connectionId)?.id).toBe(
            visitor === VISITOR_A ? connectionId : undefined,
          );
        });
      }
    } finally {
      socket.close();
    }
  });

  it("refuses a bare site id WebSocket without a visitor cookie", async () => {
    await seedSite("routed-example", "https://routed.example", "ready", Date.now());
    const res = await SELF.fetch("https://agentify.test/agents/site-chat-agent/routed-example", {
      headers: { upgrade: "websocket" },
    });
    expect(res.status).toBe(404);
    expect(res.webSocket).toBeNull();
  });

  it.each([
    "site-agent/routed-example/sub/site-chat-agent/x/get-messages",
    "site-chat-agent/routed-example/sub/site-agent/x",
    "site-agent/routed-example/get-messages/sub",
  ])("rejects HTTP and WebSocket requests to /agents/%s", async (path) => {
    await seedSite("routed-example", "https://routed.example", "ready", Date.now());
    for (const transport of ["http", "websocket"]) {
      const headers = new Headers(cookieFor(VISITOR_A));
      if (transport === "websocket") headers.set("upgrade", "websocket");
      const res = await SELF.fetch(`https://agentify.test/agents/${path}`, { headers });
      expect(res.status, transport).toBe(404);
      expect(res.webSocket).toBeNull();
      expect(await res.json()).toEqual({ error: { code: "not_found", message: expect.any(String) } });
    }
  });

  it.each(["site-agent", "site-chat-agent"])(
    "also rejects sub-agent routes at the %s object",
    async (parent) => {
      const isChat = parent === "site-chat-agent";
      const name = isChat ? chatInstanceName("routed-example", VISITOR_A) : "routed-example";
      const child = isChat ? "site-agent" : "site-chat-agent";
      const stub = isChat
        ? await getAgentByName(env.SiteChatAgent, name)
        : await getAgentByName(env.SiteAgent, name);
      const res = await stub.fetch(`https://agentify.test/agents/${parent}/${name}/sub/${child}/x`);
      expect(res.status).toBe(404);
      expect(await res.text()).toBe("Not found");
    },
  );

  it("does not serve chat history from the shared per-site agent", async () => {
    await seedSite("routed-example", "https://routed.example", "ready", Date.now());

    const res = await SELF.fetch("https://agentify.test/agents/site-agent/routed-example/get-messages");

    expect(res.status).not.toBe(200);
  });

  it("answers a JSON 404 for a site that does not exist", async () => {
    const res = await SELF.fetch("https://agentify.test/agents/site-agent/missing-example/get-messages");

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: { code: "not_found", message: expect.any(String) } });
  });

  it("does not expose SiteMcp through the agents prefix", async () => {
    await seedSite("routed-example", "https://routed.example", "ready", Date.now());

    const res = await SELF.fetch("https://agentify.test/agents/site-mcp/routed-example");

    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("not_found");
  });

  it("answers a JSON 404 for an unknown agent class instead of the app shell", async () => {
    const res = await SELF.fetch("https://agentify.test/agents/nope/routed-example");

    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toContain("application/json");
  });
});
