import { describe, expect, it } from "vitest";
import { BROWSER_IDLE_SECONDS, BrowserSessionHolder } from "../../src/worker/agents/browser-session";

function harness() {
  let clock = 1_800_000_000_000;
  let connects = 0;
  const closed: number[] = [];
  const schedules: number[] = [];
  const holder = new BrowserSessionHolder({
    connect: async () => {
      connects += 1;
      const n = connects;
      return {
        n,
        close: async () => {
          closed.push(n);
        },
      };
    },
    now: () => clock,
    scheduleCheck: async (delaySeconds) => {
      schedules.push(delaySeconds);
    },
  });
  return {
    holder,
    advance: (ms: number) => {
      clock += ms;
    },
    connects: () => connects,
    closed,
    schedules,
  };
}

describe("BrowserSessionHolder (one Kitesurf session per agent, idle close)", () => {
  it("idles out after 60 seconds by default", () => {
    expect(BROWSER_IDLE_SECONDS).toBe(60);
  });

  it("reuses one browser connection across tool calls", async () => {
    const h = harness();
    const a = await h.holder.acquire();
    const b = await h.holder.acquire();
    expect(a).toBe(b);
    expect(h.connects()).toBe(1);
  });

  it("connects only once when two tool calls acquire at the same time", async () => {
    const h = harness();
    const [a, b] = await Promise.all([h.holder.acquire(), h.holder.acquire()]);
    expect(a).toBe(b);
    expect(h.connects()).toBe(1);
  });

  it("schedules a single idle check after use, not one per call", async () => {
    const h = harness();
    await h.holder.acquire();
    await h.holder.acquire();
    expect(h.schedules).toEqual([BROWSER_IDLE_SECONDS]);
  });

  it("closes the browser when the idle check runs after the idle window", async () => {
    const h = harness();
    await h.holder.acquire();
    h.advance(BROWSER_IDLE_SECONDS * 1000);
    expect(await h.holder.closeIfIdle()).toBe("closed");
    expect(h.closed).toEqual([1]);
    expect(h.holder.isOpen()).toBe(false);
  });

  it("reschedules for the remaining time when the browser was used recently", async () => {
    const h = harness();
    await h.holder.acquire();
    h.advance(45_000);
    await h.holder.acquire();
    h.advance(15_000);
    expect(await h.holder.closeIfIdle()).toBe("rescheduled");
    expect(h.closed).toEqual([]);
    expect(h.schedules).toEqual([BROWSER_IDLE_SECONDS, 45]);
  });

  it("does nothing when the idle check finds no open browser (for example after eviction)", async () => {
    const h = harness();
    expect(await h.holder.closeIfIdle()).toBe("none");
  });

  it("opens a new connection on the next call after an idle close", async () => {
    const h = harness();
    await h.holder.acquire();
    h.advance(BROWSER_IDLE_SECONDS * 1000);
    await h.holder.closeIfIdle();
    const again = (await h.holder.acquire()) as unknown as { n: number };
    expect(again.n).toBe(2);
    expect(h.connects()).toBe(2);
  });

  it("drops a broken connection so the next call reconnects", async () => {
    const h = harness();
    await h.holder.acquire();
    h.holder.invalidate();
    expect(h.closed).toEqual([1]);
    await h.holder.acquire();
    expect(h.connects()).toBe(2);
  });
});
