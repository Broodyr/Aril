export interface RequestOptions {
  url: string;
  post?: Record<string, any>;
  headers?: Record<string, any>;
  /** Throws when an answer isn't what was asked for. Such an answer is never
   * kept, and one that was kept earlier isn't used. */
  check?: (json: any) => void;
  /** give the last good answer, however old, when there is no new one */
  keepOld?: boolean;
  /** how long to wait for an answer, in ms */
  timeout?: number;
}
export interface StoredData {
  timestamp: number;
  data: string;
}
