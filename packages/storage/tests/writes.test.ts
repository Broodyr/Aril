import { describe, it, expect } from "vitest";
import { MemoryStorage } from "@enkryptcom/utils";
import { Storage, createLocalLocks } from "../src";

/** The background and a page: a storage each, over the same data. */
const contexts = (count = 2) => {
  const storage = new MemoryStorage();
  const locks = createLocalLocks();
  return Array.from(
    { length: count },
    () => new Storage("ns", { storage, locks }),
  );
};
it("lists its own keys", async () => {
  const storage = new MemoryStorage();
  const [ns, other] = ["ns", "ns/2"].map(
    (name) => new Storage(name, { storage, locks: createLocalLocks() }),
  );
  await ns.set("one", 1);
  await ns.set("a/b-c", 2);
  await other.set("three", 3);
  expect((await other.keys()).sort()).toEqual(["three"]);
  await ns.remove("one");
  expect(await ns.keys()).toContain("a/b-c");
  expect(await ns.keys()).not.toContain("one");
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 1));

describe("Writes from two contexts at once", () => {
  it("both land when they are to different keys", async () => {
    const [a, b] = contexts();
    await Promise.all([a.set("one", { v: 1 }), b.set("two", { v: 2 })]);
    expect(await a.get("one")).toEqual({ v: 1 });
    expect(await a.get("two")).toEqual({ v: 2 });
  });

  it("both land when they add to the same key", async () => {
    const [a, b] = contexts();
    const add = (storage: Storage, item: number) =>
      storage.update<number[]>("list", async (list) => {
        await tick();
        return [...(list ?? []), item];
      });
    await Promise.all(
      Array.from({ length: 20 }, (_, i) => add(i % 2 ? a : b, i)),
    );
    expect((await a.get("list")).sort((x, y) => x - y)).toEqual(
      Array.from({ length: 20 }, (_, i) => i),
    );
  });

  it("a plain write doesn't fall inside another's update", async () => {
    const [a, b] = contexts();
    await a.set("key", { v: 1 });
    const update = a.update("key", async (current) => {
      await tick();
      return { v: (current as any).v + 1 };
    });
    await Promise.all([update, b.set("key", { v: 10 })]);
    expect(await a.get("key")).toEqual({ v: 10 });
  });

  it("a clear waits for a write under way, and removes it too", async () => {
    const [a, b] = contexts();
    let started: () => void;
    const underWay = new Promise<void>((resolve) => (started = resolve));
    const update = b.update("key", async () => {
      started();
      await tick();
      return { v: 2 };
    });
    await underWay;
    await Promise.all([update, a.clear()]);
    expect(await b.get("key")).toBeNull();
  });
});

describe("update", () => {
  it("changes, keeps or removes, and answers with what is stored", async () => {
    const [storage] = contexts();
    expect(await storage.update("k", (c) => (c === null ? 1 : 0))).toBe(1);
    expect(await storage.update("k", () => undefined)).toBe(1);
    expect(await storage.update("k", () => null)).toBeNull();
    expect(await storage.get("k")).toBeNull();
  });

  it("writes nothing when the change fails, and lets go of the key", async () => {
    const [a, b] = contexts();
    await a.set("k", { v: 1 });
    await expect(
      a.update<{ v: number }>("k", (current) => {
        current!.v = 2;
        throw new Error("refused");
      }),
    ).rejects.toThrow("refused");
    expect(await b.get("k")).toEqual({ v: 1 });
    await b.set("k", { v: 3 });
    expect(await a.get("k")).toEqual({ v: 3 });
  });
});
