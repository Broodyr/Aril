import { describe, it, expect, vi, afterEach } from "vitest";
import { MemoryStorage } from "@enkryptcom/utils";
import { Storage, createLocalLocks } from "../src";

const OLD = {
  enkrypt_keyInfo: { "0xabc": { name: "EVM Account 1", pathIndex: 0 } },
  enkrypt_mnemonic: { ciphertext: "0x01", salt: "0x02", version: 1 },
  list: [1, [2, { three: 3 }], null],
  bytes: new Uint8Array([1, 2, 3]),
  when: new Date(5),
  map: new Map([["a", { b: 1 }]]),
  removed: undefined,
  "a/b:layout": { odd: "key" },
};
const present = Object.keys(OLD).filter((key) => OLD[key]);

const oldLayout = async () => {
  const area = new MemoryStorage();
  await area.set({ ns: OLD });
  return area;
};
const expectMoved = async (area: MemoryStorage) => {
  const storage = new Storage("ns", { storage: area });
  for (const key of present) expect(await storage.get(key)).toEqual(OLD[key]);
  expect(await storage.get("removed")).toBeNull();
  expect((await area.keys()).sort()).toEqual(
    ["ns:layout", ...present.map((key) => `ns/${key}`)].sort(),
  );
};

/** An area that stops working after so many operations, as when the browser
 * is closed (`dies`) or the disk is full (`writesOnly`). */
const failing = (
  area: MemoryStorage,
  allowed: number,
  { writesOnly = false } = {},
) => {
  let left = allowed;
  const guard = (write: boolean) => {
    if (writesOnly && !write) return;
    if (left-- <= 0) throw new Error("gone");
  };
  return {
    get: async (key: string) => (guard(false), area.get(key)),
    keys: async () => (guard(false), area.keys()),
    // one entry at a time, as they are separate writes in IndexedDB
    set: async (items: Record<string, any>) => {
      for (const key of Object.keys(items)) {
        guard(true);
        await area.set({ [key]: items[key] });
      }
    },
    remove: async (key: string) => (guard(true), area.remove(key)),
    clear: async () => (guard(true), area.clear()),
    exhausted: () => left < 0,
  };
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Move from one object per namespace", () => {
  it("keeps every key and removes the old object", async () => {
    const area = await oldLayout();
    await new Storage("ns", { storage: area }).get("anything");
    await expectMoved(area);
  });

  it("happens before the first write", async () => {
    const area = await oldLayout();
    await new Storage("ns", { storage: area }).set("list", [9]);
    const storage = new Storage("ns", { storage: area });
    expect(await storage.get("list")).toEqual([9]);
    expect(await storage.get("enkrypt_mnemonic")).toEqual(OLD.enkrypt_mnemonic);
  });

  it("starts over wherever it was interrupted", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let cuts = 0;
    for (let allowed = 0; ; allowed++) {
      const area = await oldLayout();
      const dying = failing(area, allowed);
      const run = new Storage("ns", { storage: dying }).set("new", { v: 1 });
      const finished = await run.then(
        () => true,
        () => false,
      );
      if (finished && !dying.exhausted()) break;
      cuts++;
      const storage = new Storage("ns", { storage: area });
      for (const key of present)
        expect(await storage.get(key), `cut at ${allowed}`).toEqual(OLD[key]);
      expect(await area.keys()).not.toContain("ns");
    }
    expect(cuts).toBeGreaterThan(2 * present.length);
  });

  it("never removes the old object before the copies were read back", async () => {
    const area = await oldLayout();
    const seen: string[] = [];
    await new Storage("ns", {
      storage: {
        get: async (key: string) => (seen.push(`get ${key}`), area.get(key)),
        set: async (items: Record<string, any>) => {
          seen.push(...Object.keys(items).map((key) => `set ${key}`));
          await area.set(items);
        },
        remove: async (key: string) => (
          seen.push(`remove ${key}`),
          area.remove(key)
        ),
        clear: () => area.clear(),
        keys: () => area.keys(),
      },
    }).get("list");
    const removal = seen.indexOf("remove ns");
    for (const key of present) {
      expect(seen.indexOf(`set ns/${key}`)).toBeLessThan(
        seen.indexOf(`get ns/${key}`),
      );
      expect(seen.indexOf(`get ns/${key}`)).toBeLessThan(removal);
    }
    expect(seen.indexOf("set ns:layout")).toBeLessThan(removal);
  });

  it("refuses a copy that reads back differently, and keeps the old object", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const area = await oldLayout();
    const broken = new Storage("ns", {
      storage: {
        get: (key) => area.get(key as string),
        set: (items) =>
          area.set(
            "ns/list" in items ? { ...items, "ns/list": [1, [2]] } : items,
          ),
        remove: (key) => area.remove(key as string),
        clear: () => area.clear(),
        keys: () => area.keys(),
      },
    });
    expect(await broken.get("list")).toEqual(OLD.list);
    await expect(broken.set("list", [])).rejects.toThrow(/not copied/);
    expect(await area.get("ns")).toEqual({ ns: OLD });
    await expectMoved(area);
  });

  it("still reads, but doesn't write, when there is no room to move", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const area = await oldLayout();
    const full = new Storage("ns", {
      storage: failing(area, 0, { writesOnly: true }),
    });
    expect(await full.get("enkrypt_mnemonic")).toEqual(OLD.enkrypt_mnemonic);
    await expect(full.set("list", [])).rejects.toThrow();
    await expect(full.update("list", () => [])).rejects.toThrow();
    expect(await area.get("ns")).toEqual({ ns: OLD });
  });

  it("runs once when two contexts start together", async () => {
    const area = await oldLayout();
    const locks = createLocalLocks();
    const [a, b] = [1, 2].map(
      () => new Storage("ns", { storage: area, locks }),
    );
    await Promise.all([
      a.set("list", ["a"]),
      b.set("enkrypt_keyInfo", { b: 1 }),
      b.get("bytes"),
    ]);
    expect(await b.get("list")).toEqual(["a"]);
    expect(await a.get("enkrypt_keyInfo")).toEqual({ b: 1 });
    expect(await a.get("enkrypt_mnemonic")).toEqual(OLD.enkrypt_mnemonic);
  });

  it("forgets what an interrupted move copied and the old object lost since", async () => {
    const area = await oldLayout();
    await area.set({ "ns/gone": { stale: true }, "ns/list": ["stale"] });
    await expectMoved(area);
  });

  it("leaves an object alone that an older version wrote after the move", async () => {
    const area = await oldLayout();
    await new Storage("ns", { storage: area }).set("list", [9]);
    await area.set({ ns: { list: ["older version"] } });
    expect(await new Storage("ns", { storage: area }).get("list")).toEqual([9]);
    expect(await area.get("ns")).toEqual({ ns: { list: ["older version"] } });
  });

  it("clear leaves nothing of either layout", async () => {
    const area = await oldLayout();
    await area.set({ "ns/half": { copied: true }, other: 1 });
    await new Storage("ns", { storage: area }).clear();
    expect(await area.keys()).toEqual(["other", "ns:layout"]);
    expect(
      await new Storage("ns", { storage: area }).get("enkrypt_mnemonic"),
    ).toBeNull();
  });
});
