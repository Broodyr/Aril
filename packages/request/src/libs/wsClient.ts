import { JSONRPCClient } from "json-rpc-2.0";
import EventEmitter from "eventemitter3";
import { v4 as uuidv4 } from "uuid";
import IsomorphicWS from "isomorphic-ws";
import { MiddlewareFunction, RPCRequestType } from "@enkryptcom/types";
import WebSocket from "./reconnectingWS";
import MiddleWare from "./middleware";
import { connectionEnded, networkChanged } from "./ended";
import { RequestClass, WSQueueType, WSOptions } from "../types";

/** How long a node call waits for the connection. */
const CONNECTION_TIMEOUT = 30_000;

class WSClient extends EventEmitter implements RequestClass {
  url: string;

  ws: WebSocket;

  client: JSONRPCClient;

  queue: WSQueueType;

  middleware: MiddleWare;

  middlewares: MiddlewareFunction[];

  wsOptions: WSOptions;

  isDisconnected = false;

  /** ends each call that has no answer yet, waiting or sent */
  private calls = new Set<(error: unknown) => void>();

  constructor(
    url: string,
    middlewares: MiddlewareFunction[],
    wsOptions: WSOptions = {},
  ) {
    super();
    this.queue = {};
    this.wsOptions = wsOptions;
    this.url = url;
    this.connect();
    this.middlewares = middlewares;
    this.middleware = new MiddleWare();
    middlewares.forEach((mw) => this.middleware.use(mw));
    this.client = new JSONRPCClient((request) => {
      try {
        this.ws.send(JSON.stringify(request));
        return Promise.resolve();
      } catch (error) {
        return Promise.reject(error);
      }
    });
  }

  /** What was asked of the old node ends with an error: the new one's answer
   * would be about another chain. With the same node everything goes on, the
   * subscriptions too. */
  changeNetwork(url: string): void {
    if (url === this.url) return;
    this.url = url;
    if (this.isDisconnected) return;
    this.dropConnection(networkChanged());
    this.connect();
  }

  /** The old connection must have no say any more when the new one is there:
   * its end would reject the new one's calls. */
  private dropConnection(reason: unknown): void {
    this.ws.onopen = null;
    this.ws.onmessage = null;
    this.ws.onclose = null;
    this.ws.close();
    const calls = [...this.calls];
    this.calls.clear();
    calls.forEach((end) => end(reason));
    Object.keys(this.queue).forEach((id) => {
      clearTimeout(this.queue[id].timer);
      delete this.queue[id];
    });
    this.client.rejectAllPendingRequests("Connection is closed.");
  }

  private connect(): void {
    this.ws = new WebSocket(this.url, [], {
      WebSocket: IsomorphicWS,
      wsOptions: this.wsOptions,
    });
    this.setListeners();
  }

  setListeners(): void {
    this.ws.onmessage = (event) => {
      const json = JSON.parse(event.data.toString());
      if (json.method && !json.id) {
        this.emit("notification", json);
      } else {
        this.client.receive(json);
      }
    };
    this.ws.onclose = (event) => {
      this.client.rejectAllPendingRequests(
        `Connection is closed (${event.reason}).`,
      );
    };
    this.ws.onopen = () => {
      const curQueue = Object.keys(this.queue);
      if (curQueue.length) {
        curQueue.forEach((id) => {
          const item = this.queue[id];
          delete this.queue[id];
          clearTimeout(item.timer);
          this.sendToNode(item.request).then(item.resolve, item.reject);
        });
      }
    };
  }

  request(req: RPCRequestType): Promise<any> {
    if (!req.method)
      return Promise.reject(new Error("RPC call must provide a method"));

    // The wallet's own methods run whether or not the node can be reached.
    return new Promise((resolve, reject) => {
      const callback = (error, result) => {
        if (error) return reject(error);
        return resolve(result);
      };
      this.middleware
        .run(req, callback)
        .then(() => this.callNode(req).then(resolve, reject));
    });
  }

  private callNode(request: RPCRequestType): Promise<any> {
    if (this.isDisconnected) return Promise.reject(connectionEnded());
    return new Promise((resolve, reject) => {
      this.calls.add(reject);
      this.sendToNode(request)
        .then(resolve, reject)
        .finally(() => this.calls.delete(reject));
    });
  }

  private sendToNode(request: RPCRequestType): Promise<any> {
    if (this.isOpen())
      return Promise.resolve(
        this.client.request(request.method, request.params),
      );
    return new Promise((resolve, reject) => {
      const id = uuidv4();
      const timer = setTimeout(() => {
        delete this.queue[id];
        reject(new Error("No connection to the network's node"));
      }, CONNECTION_TIMEOUT);
      this.queue[id] = { resolve, reject, request, timer };
    });
  }

  isOpen(): boolean {
    return this.ws.readyState === 1;
  }

  /** For good: a later change of the network opens no connection. */
  disconnect(): void {
    if (this.isDisconnected) return;
    this.isDisconnected = true;
    this.dropConnection(connectionEnded());
  }
}
export default WSClient;
