/** Bounds active upstream reads and spaces their start times. */
import { setTimeout as delay } from 'node:timers/promises';

type Waiter = () => void;

export class RequestQueue {
  private readonly waiting = new Set<Waiter>();
  private active = 0;
  private nextStart = 0;
  private readonly spacingMs: number;

  constructor(spacingMs: number) {
    this.spacingMs = spacingMs;
  }

  async run<T>(signal: AbortSignal, read: () => Promise<T>): Promise<T> {
    signal.throwIfAborted();
    await new Promise<void>((resolve, reject) => {
      const start = () => {
        signal.removeEventListener('abort', cancel);
        this.waiting.delete(start);
        this.active++;
        resolve();
      };
      const cancel = () => {
        this.waiting.delete(start);
        reject(signal.reason);
      };
      this.waiting.add(start);
      signal.addEventListener('abort', cancel, { once: true });
      this.dispatch();
    });

    try {
      while (this.nextStart > performance.now()) {
        await delay(Math.ceil(this.nextStart - performance.now()), undefined, { signal });
      }
      signal.throwIfAborted();
      this.nextStart = performance.now() + this.spacingMs;
      return await read();
    } finally {
      this.active--;
      this.dispatch();
    }
  }

  private dispatch() {
    for (const start of this.waiting) {
      if (this.active >= 4) break;
      start();
    }
  }
}
