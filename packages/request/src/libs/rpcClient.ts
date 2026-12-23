import EventEmitter from "eventemitter3";
import { JSONRPCClient } from "json-rpc-2.0";
import { MiddlewareFunction, RPCRequestType } from "@enkryptcom/types";
import { RequestClass } from "../types";
import MiddleWare from "./middleware";
import { connectionEnded } from "./ended";

class RPCClient extends EventEmitter implements RequestClass {
  url: string;

  middlewares: MiddlewareFunction[];

  middleware: MiddleWare;

  client: JSONRPCClient;

  isDisconnected = false;

  constructor(url: string, middlewares: MiddlewareFunction[] = []) {
    super();
    this.middlewares = middlewares;
    this.middleware = new MiddleWare();
    middlewares.forEach((mw) => this.middleware.use(mw));
    this.url = url;
    this.client = new JSONRPCClient((jsonRPCRequest) =>
      fetch(this.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify(jsonRPCRequest),
      }).then(async (response) => {
        const { id } = jsonRPCRequest;
        const answer = await response.json().catch(() => null);
        // Whatever comes back answers this request, so our id is put on it:
        // some nodes leave it out of an error, and send it with an HTTP error.
        if (answer?.result !== undefined || answer?.error?.message)
          return this.client.receive({ ...answer, id });
        throw new Error(
          response.statusText || `unknown error: ${response.status}`,
        );
      }),
    );
  }

  changeNetwork(url: string): void {
    this.url = url;
  }

  request(req: RPCRequestType): Promise<any> {
    if (!req.method)
      return Promise.reject(new Error("RPC call must provide a method"));

    return new Promise((resolve, reject) => {
      const callback = (error, result) => {
        if (error) return reject(error);
        return resolve(result);
      };
      this.middleware.run(req, callback).then(() => {
        if (this.isDisconnected) return reject(connectionEnded());
        return this.client
          .request(req.method, req.params)
          .then(resolve, reject);
      });
    });
  }

  /** Calls under way still get their answers. */
  disconnect(): void {
    this.isDisconnected = true;
  }

  isOpen(): boolean {
    return true;
  }
}
export default RPCClient;
