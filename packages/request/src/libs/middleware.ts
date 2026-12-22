import {
  MiddlewareFunction,
  RPCRequestType,
  CallbackFunction,
} from "@enkryptcom/types";

class Middleware {
  middlewares: MiddlewareFunction[];

  constructor(middlewares: MiddlewareFunction[] = []) {
    this.middlewares = middlewares;
  }

  use(fn: MiddlewareFunction): void {
    this.middlewares.push(fn);
  }

  // A middleware that throws, or whose promise fails, answers with that error:
  // without this the request would never be answered.
  executeMiddleware(req: RPCRequestType, res: CallbackFunction, done): void {
    this.middlewares.reduceRight(
      (_done, next) => async () => {
        try {
          await next(req, res, _done);
        } catch (error) {
          res((error as any) || { code: -32603, message: "Internal error" });
        }
      },
      done,
    )(req, res);
  }

  run(req: RPCRequestType, res: CallbackFunction): Promise<any> {
    return new Promise((resolve) => {
      this.executeMiddleware(req, res, resolve);
    });
  }
}

export default Middleware;
