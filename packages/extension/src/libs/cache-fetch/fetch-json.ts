export interface JsonAnswer {
  ok: boolean;
  status: number;
  json: any;
}

/** Fetches JSON, and gives up when it isn't there after `timeout` ms. */
export const fetchJson = async (
  url: string,
  init: RequestInit,
  timeout: number,
): Promise<JsonAnswer> => {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  const tooLate = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`No answer from ${new URL(url).host}`));
      controller.abort();
    }, timeout);
  });
  const answer = async () => {
    const res = await fetch(url, { ...init, signal: controller.signal });
    // an error page isn't JSON; its status says more than the parser does
    const json = await res.json().catch(e => {
      if (res.ok === false) return undefined;
      throw e;
    });
    return { ok: res.ok !== false, status: res.status, json };
  };
  return Promise.race([answer(), tooLate]).finally(() => clearTimeout(timer));
};
