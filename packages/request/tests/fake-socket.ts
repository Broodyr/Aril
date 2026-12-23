/* eslint-disable class-methods-use-this */
/** Stands in for the browser's WebSocket: a test opens it and answers. */
export const sockets: FakeSocket[] = [];

export default class FakeSocket {
  static CLOSING = 2;

  readyState = 0;

  sent: { id: number; method: string }[] = [];

  listeners: Record<string, ((event: any) => void)[]> = {};

  constructor(public url: string) {
    sockets.push(this);
  }

  addEventListener(type: string, listener: (event: any) => void) {
    (this.listeners[type] ??= []).push(listener);
  }

  removeEventListener(type: string, listener: (event: any) => void) {
    this.listeners[type] = (this.listeners[type] ?? []).filter(
      (l) => l !== listener,
    );
  }

  emit(type: string, event: any = {}) {
    [...(this.listeners[type] ?? [])].forEach((listener) => listener(event));
  }

  open() {
    this.readyState = 1;
    this.emit("open");
  }

  say(message: unknown) {
    this.emit("message", { data: JSON.stringify(message) });
  }

  answer(index: number, result: unknown) {
    this.say({ jsonrpc: "2.0", id: this.sent[index].id, result });
  }

  send(data: string) {
    this.sent.push(JSON.parse(data));
  }

  /** as a real one: the end is only known later */
  close() {
    if (this.readyState >= 2) return;
    this.readyState = 2;
    setTimeout(() => this.lose("closed by us"), 50);
  }

  lose(reason: string) {
    this.readyState = 3;
    this.emit("close", { reason });
  }
}
