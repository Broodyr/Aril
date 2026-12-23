import { errorText } from '@/libs/signing/use-description';

/**
 * Fork: one question at a time. Its answer is only there while the question
 * stands: a new one makes it unknown at once, and an answer to an older one is
 * dropped, whenever it comes. Free of Vue, so that it can be tested on its own.
 */
export class Lookup<Answer> {
  value: Answer | undefined;
  /** why there is no answer */
  error = '';
  #key: string | undefined;
  #find: (() => Promise<Answer>) | undefined;
  #latest = 0;
  #waiting: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private options: {
      onChange: () => void;
      /** asks only once the question has stood for so long */
      wait?: number;
      /** gives up after so long, for a server that never answers */
      patience?: number;
    },
  ) {}

  /** a question stands, and its answer isn't in yet */
  get isWaiting(): boolean {
    return (
      this.#key !== undefined && this.value === undefined && this.error === ''
    );
  }

  /** `key` says which question it is: the same one isn't asked again. */
  ask(key: string | undefined, find?: () => Promise<Answer>): void {
    if (key === this.#key) return;
    this.#key = key;
    this.#find = find;
    this.#start(this.options.wait);
  }

  /** Asks the same question anew. */
  again(): void {
    if (this.#key !== undefined) this.#start();
  }

  /** A change of the answer that needs no new question. */
  change(edit: (value: Answer) => Answer): void {
    if (this.value === undefined) return;
    this.value = edit(this.value);
    this.options.onChange();
  }

  #start(wait?: number): void {
    const run = ++this.#latest;
    clearTimeout(this.#waiting);
    this.value = undefined;
    this.error = '';
    const find = this.#find;
    if (find) {
      if (wait) this.#waiting = setTimeout(() => this.#run(run, find), wait);
      else this.#run(run, find);
    }
    this.options.onChange();
  }

  async #run(run: number, find: () => Promise<Answer>): Promise<void> {
    const { patience } = this.options;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const value = await Promise.race([
        find(),
        new Promise<never>((_, reject) => {
          if (patience)
            timer = setTimeout(
              () => reject(new Error('The network took too long to answer')),
              patience,
            );
        }),
      ]);
      if (run !== this.#latest) return;
      this.value = value;
    } catch (e) {
      if (run !== this.#latest) return;
      console.error(e);
      this.error = errorText(e);
    } finally {
      clearTimeout(timer);
    }
    this.options.onChange();
  }

  /** Nothing is asked or answered after this. */
  stop(): void {
    this.#latest++;
    clearTimeout(this.#waiting);
  }
}
