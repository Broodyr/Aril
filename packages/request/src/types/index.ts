import EventEmitter from "eventemitter3";
import { RPCRequestType, MiddlewareFunction } from "@enkryptcom/types";

export interface WSQueueType {
  [key: string]: {
    resolve: (a: any) => void;
    reject: (a: any) => void;
    request: RPCRequestType;
    timer: ReturnType<typeof setTimeout>;
  };
}

export interface WSOptions {
  headers?: Record<string, string>;
}

export abstract class RequestClass extends EventEmitter {
  url: string;

  middlewares: MiddlewareFunction[];

  on: any;

  off: any;

  constructor(url: string, middlewares: MiddlewareFunction[]) {
    super();
    this.url = url;
    this.middlewares = middlewares;
  }

  abstract changeNetwork(url: string): void;

  abstract request(req: RPCRequestType): Promise<any>;

  /** For good: its calls end, and it opens no other connection. */
  abstract disconnect(): void;

  abstract isDisconnected: boolean;

  abstract isOpen(): boolean;
}
