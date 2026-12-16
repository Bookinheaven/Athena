/**
 * PersistenceQueue
 * 
 * Serialises write requests so only one PATCH is in-flight at a time.
 * This eliminates the "last-write-wins" race where two concurrent PATCHes
 * could corrupt segment state.
 */

export class PersistenceQueue {
  /**
   * @param {(type: string, payload: object) => Promise<any>} saveFn
   *   Called for each queued item. Must return a Promise.
   * @param {(status: 'saving'|'saved'|'error') => void} [onStatus]
   *   Optional callback for UI status indicator.
   */
  constructor(saveFn, onStatus) {
    this._saveFn = saveFn;
    this._onStatus = onStatus || (() => { });
    this._queue = [];        // Array<{ type, payload }>
    this._running = false;
    this._drainPromise = null;
    this._retries = 0;
    this._MAX_RETRY = 3;
    this._hadError = false;
    this._lastError = null;
    this._cancelBackoff = null;
  }

  /**
   * Enqueue a write operation.
   *
   * If the type is 'complete' or 'abandon', it supersedes any waiting 'progress'
   * entries (while preserving an in-flight item at index 0) to avoid a stale
   * progress write racing with the terminal write.
   *
   * @param {string} type ['progress', 'pause', 'complete', ...]
   * @param {object} payload
   */
  enqueue(type, payload) {
    if (type === 'complete' || type === 'abandon') {
      this._queue = this._queue.filter(
        (item, idx) => (this._running && idx === 0) || item.type !== 'progress'
      );
    } else if (type === 'progress') {
      // Coalesce waiting progress checkpoints so only the latest is sent
      const pendingIdx = this._queue.findIndex((item, idx) => idx > 0 && item.type === 'progress');
      if (pendingIdx !== -1) {
        this._queue[pendingIdx] = { type, payload };
        return;
      }
    }

    this._queue.push({ type, payload });
    this._drain();
  }

  /**
   * Wait for any active drain and drain all remaining queued items serially.
   * Rejects only when { throwOnError: true } is passed and a write fails permanently.
   *
   * @param {{ throwOnError?: boolean }} [options]
   */
  async flush({ throwOnError = false } = {}) {
    // Wake up any pending retry backoff so urgent flushes proceed promptly
    if (this._cancelBackoff) {
      this._cancelBackoff();
    }

    while (this._drainPromise || this._queue.length > 0) {
      if (!this._drainPromise && this._queue.length > 0) {
        this._drain();
      }
      if (this._drainPromise) {
        await this._drainPromise;
      }
    }

    if (this._hadError && throwOnError) {
      throw this._lastError || new Error('Persistence failed');
    }
  }

  // Private Methods

  _drain() {
    if (this._drainPromise) return this._drainPromise;
    if (this._queue.length === 0) return Promise.resolve();

    this._running = true;
    this._hadError = false;
    this._lastError = null;
    this._onStatus('saving');

    this._drainPromise = (async () => {
      try {
        while (this._queue.length > 0) {
          const { type, payload } = this._queue[0];

          try {
            await this._saveFn(type, payload);
            this._queue.shift(); // remove after success
            this._retries = 0;
          } catch (err) {
            this._retries++;
            console.error(`[PersistenceQueue] write failed (attempt ${this._retries}):`, err);

            if (this._retries >= this._MAX_RETRY) {
              // Give up on this item to avoid blocking the queue indefinitely
              this._queue.shift();
              this._retries = 0;
              this._hadError = true;
              this._lastError = err;
              this._onStatus('error');
            } else {
              // Back-off before retry (interruptible by flush)
              await this._waitBackoff(this._retries * 2000);
            }
          }
        }
      } finally {
        this._running = false;
        this._drainPromise = null;
        if (!this._hadError) {
          this._onStatus('saved');
        }
      }
    })();

    return this._drainPromise;
  }

  _waitBackoff(ms) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this._cancelBackoff = null;
        resolve();
      }, ms);
      this._cancelBackoff = () => {
        clearTimeout(timer);
        this._cancelBackoff = null;
        resolve();
      };
    });
  }
}
