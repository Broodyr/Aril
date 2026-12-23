import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import Request from "../src";
import { sockets } from "./fake-socket";

// Offline: what becomes of a connection, and of what was asked over it, when
// the network changes or nobody needs it any more.

vi.mock("isomorphic-ws", async () => ({
  default: (await import("./fake-socket")).default,
}));

const OLD = "wss://old.example";
const NEW = "wss://new.example";
const at = (url: string) => sockets.filter((s) => s.url === url);
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const ask = (client: any, method = "eth_call") => {
  const asked = { state: "open", value: undefined as any };
  client.request({ method }).then(
    (value: unknown) => Object.assign(asked, { state: "answered", value }),
    (value: unknown) => Object.assign(asked, { state: "failed", value }),
  );
  return asked;
};

beforeEach(() => {
  vi.useFakeTimers();
  sockets.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Another WebSocket node", () => {
  const start = async () => {
    const client = Request(OLD, []);
    await pass(10);
    at(OLD)[0].open();
    return client;
  };

  it("ends the old connection for good", async () => {
    const client = await start();
    client.changeNetwork(NEW);
    await pass(100);
    expect(at(OLD)[0].readyState).toBe(3);
    await pass(120_000);
    expect(at(OLD)).toHaveLength(1);
  });

  it("ends one that never got through as well", async () => {
    const client = Request(OLD, []);
    await pass(10);
    at(OLD)[0].lose("down");
    client.changeNetwork(NEW); // while it waits to try again
    await pass(120_000);
    expect(at(OLD)).toHaveLength(1);
    // the new one has given up some tries by now, and goes on trying
    while (at(NEW).at(-1)!.readyState !== 0) await pass(100);
    at(NEW).at(-1)!.open();
    const asked = ask(client);
    await pass(1);
    at(NEW).at(-1)!.answer(0, "0x2");
    await pass(1);
    expect(asked).toEqual({ state: "answered", value: "0x2" });
  });

  it("the old one's end leaves the new one's calls alone", async () => {
    const client = await start();
    client.changeNetwork(NEW);
    await pass(10);
    at(NEW)[0].open();
    const asked = ask(client);
    await pass(1000); // the old one has closed by now
    expect(at(OLD)[0].readyState).toBe(3);
    expect(asked.state).toBe("open");
    at(NEW)[0].answer(0, "from new");
    await pass(1);
    expect(asked).toEqual({ state: "answered", value: "from new" });
  });

  it("calls under way fail at once, sent or not", async () => {
    const client = await start();
    const sent = ask(client);
    await pass(1);
    expect(at(OLD)[0].sent).toHaveLength(1);
    at(OLD)[0].lose("dropped");
    const waiting = ask(client);
    await pass(1);
    client.changeNetwork(NEW);
    await pass(1);
    expect(sent.state).toBe("failed");
    expect(waiting).toMatchObject({
      state: "failed",
      value: { code: 4901, message: expect.stringMatching(/was changed/) },
    });
    await pass(10);
    at(NEW)[0].open();
    await pass(60_000);
    expect(at(NEW)[0].sent).toEqual([]);
  });

  it("nothing the old one still says counts", async () => {
    const client = await start();
    const heard: unknown[] = [];
    client.on("notification", (n: unknown) => heard.push(n));
    const asked = ask(client);
    await pass(1);
    client.changeNetwork(NEW);
    await pass(10);
    at(NEW)[0].open();
    const next = ask(client);
    await pass(1);
    at(OLD)[0].answer(0, "from old");
    // also if it answered with the number of a newer call
    at(OLD)[0].say({
      jsonrpc: "2.0",
      id: at(NEW)[0].sent[0].id,
      result: "from old",
    });
    at(OLD)[0].say({ jsonrpc: "2.0", method: "eth_subscription", params: {} });
    await pass(1);
    expect(asked).toMatchObject({ state: "failed", value: { code: 4901 } });
    expect(next.state).toBe("open");
    expect(heard).toEqual([]);
    at(NEW)[0].say({ jsonrpc: "2.0", method: "eth_subscription", params: {} });
    expect(heard).toHaveLength(1);
  });

  it("several changes in a row leave one connection", async () => {
    const client = await start();
    client.changeNetwork(NEW);
    client.changeNetwork("wss://third.example");
    client.changeNetwork(NEW);
    await pass(10);
    sockets.filter((s) => s.readyState === 0).forEach((s) => s.open());
    await pass(60_000);
    expect(sockets.filter((s) => s.readyState < 2).map((s) => s.url)).toEqual([
      NEW,
    ]);
  });
});

describe("A client that is disconnected", () => {
  it("ends its calls and stays that way", async () => {
    const client = Request(OLD, []);
    await pass(10);
    const waiting = ask(client);
    client.disconnect();
    client.changeNetwork(NEW);
    await pass(1);
    expect(waiting).toMatchObject({ state: "failed", value: { code: 4900 } });
    const late = ask(client);
    await pass(1);
    expect(late).toMatchObject({ state: "failed", value: { code: 4900 } });
    await pass(120_000);
    expect(sockets).toHaveLength(1);
  });

  it("with an HTTP node: answers under way still come, new calls fail", async () => {
    let answer = (_result: unknown) => {};
    const fetched = vi.fn(
      () =>
        new Promise((resolve) => {
          answer = (result) =>
            resolve({ json: async () => ({ jsonrpc: "2.0", result }) });
        }),
    );
    vi.stubGlobal("fetch", fetched);
    const client = Request("https://node.example", []);
    const asked = ask(client);
    await pass(1);
    client.disconnect();
    const late = ask(client);
    await pass(1);
    expect(late).toMatchObject({ state: "failed", value: { code: 4900 } });
    answer("0x1");
    await pass(1);
    expect(asked).toEqual({ state: "answered", value: "0x1" });
    expect(fetched).toHaveBeenCalledTimes(1);
  });
});
