const isPlain = (value: object): boolean => {
  const tag = Object.prototype.toString.call(value);
  return tag === "[object Object]";
};

/** Whether two values as storage returns them hold the same data. Anything it
 * doesn't know how to compare counts as different. */
export const isSame = (a: any, b: any): boolean => {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  if (Array.isArray(a) || Array.isArray(b))
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, i) => isSame(item, b[i]))
    );
  if (ArrayBuffer.isView(a) && ArrayBuffer.isView(b)) {
    const bytes = (view: ArrayBufferView) =>
      new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
    return (
      Object.prototype.toString.call(a) === Object.prototype.toString.call(b) &&
      isSame(Array.from(bytes(a)), Array.from(bytes(b)))
    );
  }
  const tag = Object.prototype.toString.call(a);
  if (tag !== Object.prototype.toString.call(b)) return false;
  if (tag === "[object Date]") return a.getTime() === b.getTime();
  if (tag === "[object Map]" || tag === "[object Set]")
    return isSame(Array.from(a), Array.from(b));
  if (!isPlain(a)) return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every(
      (key) =>
        Object.prototype.hasOwnProperty.call(b, key) && isSame(a[key], b[key]),
    )
  );
};
