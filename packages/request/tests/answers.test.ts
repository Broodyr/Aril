import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { MiddlewareFunction } from "@enkryptcom/types";
import Request from "../src";

// Offline: what a request is answered with when something goes wrong.

const { sockets } = vi.hoisted(() => ({ sockets: [] as any[] }));
vi.mock("isomorphic-ws", () => ({
  default: class {
    static CLOSING = 2;

    readyState = 0;

    sent: any[] = [];

    listeners: Record<string, (event: any) => void> = {};

    constructor() {
      sockets.push(this);
    }

    addEventListener(type: string, listener: (event: any) => void) {
      this.listeners[type] = listener;
    }

    // eslint-disable-next-line class-methods-use-this
    removeEventListener() {}

    open() {
      this.readyState = 1;
      this.listeners.open({});
    }

    send(data: string) {
      const { id, method } = JSON.parse(data);
      this.sent.push(method);
      this.listeners.message({
        data: JSON.stringify({ jsonrpc: "2.0", id, result: "from node" }),
      });
    }

    close() {
      this.readyState = 3;
    }
  },
}));

const URLS = [
  ["no node", ""],
  ["an HTTP node", "https://node.example"],
  ["a WebSocket node that is down", "wss://node.example"],
];
const own: MiddlewareFunction = (request, response, next) => {
  if (request.method !== "own") return next();
  return response(null, "from wallet");
};
const throws: MiddlewareFunction = (request, response, next) => {
  if (request.method === "throws") throw new Error("broken");
  return next();
};
const rejects: MiddlewareFunction = async (request, response, next) => {
  if (request.method === "rejects") throw new Error("broken");
  return next();
};
const throwsNothing: MiddlewareFunction = (request, response, next) => {
  // eslint-disable-next-line @typescript-eslint/no-throw-literal
  if (request.method === "throws nothing") throw undefined;
  return next();
};
const middlewares = [own, throws, rejects, throwsNothing];

beforeEach(() => {
  vi.useFakeTimers();
  sockets.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe.each(URLS)("With %s", (_name, url) => {
  const ask = (method: string) =>
    Request(url, middlewares)
      .request({ method })
      .catch((e) => e);

  it("the wallet's own methods answer", async () => {
    expect(await ask("own")).toBe("from wallet");
  });

  it("a method that throws answers with its error", async () => {
    expect(await ask("throws")).toMatchObject({ message: "broken" });
    expect(await ask("rejects")).toMatchObject({ message: "broken" });
    expect(await ask("throws nothing")).toMatchObject({ code: -32603 });
  });

  it("a request without a method is refused", async () => {
    expect((await ask("")).message).toContain("method");
  });
});

describe("Without a node", () => {
  it("an unknown method isn't supported", async () => {
    await expect(
      Request("", middlewares).request({ method: "other" }),
    ).rejects.toMatchObject({ code: 4200 });
  });
});

describe("A WebSocket node", () => {
  it("gets the waiting calls once it is connected", async () => {
    const client = Request("wss://node.example", middlewares);
    const answers = [1, 2].map(() => client.request({ method: "eth_call" }));
    await vi.advanceTimersByTimeAsync(20_000);
    sockets.at(-1).open();
    expect(await Promise.all(answers)).toEqual(["from node", "from node"]);
    expect(await client.request({ method: "eth_call" })).toBe("from node");
    expect(sockets.at(-1).sent).toHaveLength(3);
  });

  it("that stays down gives an error after a while", async () => {
    const answer = Request("wss://node.example", middlewares)
      .request({ method: "eth_call" })
      .catch((e) => e);
    await vi.advanceTimersByTimeAsync(31_000);
    expect((await answer).message).toContain("No connection");
  });
});

describe("An HTTP node's error", () => {
  const error = { code: 3, message: "execution reverted", data: "0x08c379a0" };
  const answerWith = (status: number, json: () => unknown) => {
    vi.stubGlobal("fetch", async () => ({
      status,
      statusText: "Bad",
      json: async () => json(),
    }));
    return Request("https://node.example", [])
      .request({ method: "eth_call" })
      .catch((e) => e);
  };

  it("keeps its code and data, whatever the HTTP status", async () => {
    for (const status of [200, 400, 500])
      // eslint-disable-next-line no-await-in-loop
      expect(
        await answerWith(status, () => ({ jsonrpc: "2.0", id: 1, error })),
      ).toMatchObject(error);
  });

  it("arrives even without the request's id", async () => {
    expect(
      await answerWith(200, () => ({ jsonrpc: "2.0", id: null, error })),
    ).toMatchObject(error);
  });

  it("is the HTTP one when the answer can't be read", async () => {
    const page = () => {
      throw new SyntaxError("not JSON");
    };
    expect((await answerWith(502, page)).message).toBe("Bad");
    expect((await answerWith(200, () => ({}))).message).toBe("Bad");
  });
});
