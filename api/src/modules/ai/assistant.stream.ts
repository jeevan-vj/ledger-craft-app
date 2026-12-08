export const ASSISTANT_TEXT_COALESCE_MS = 50;

export function createTextCoalescer(
  emit: (text: string) => void | Promise<void>,
  windowMs = ASSISTANT_TEXT_COALESCE_MS,
) {
  let pending = '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  let chain: Promise<void> = Promise.resolve();
  let stopped = false;
  let failure: unknown;

  const stop = (error: unknown) => {
    stopped = true;
    failure = error;
    pending = '';
    if (timer) clearTimeout(timer);
    timer = undefined;
  };

  const flushNow = () => {
    if (stopped) return;
    if (timer) clearTimeout(timer);
    timer = undefined;
    if (!pending) return;
    const text = pending;
    pending = '';
    chain = chain.then(() => emit(text)).catch((error: unknown) => {
      stop(error);
      throw error;
    });
  };

  return {
    push(text: string) {
      if (stopped || !text) return;
      pending += text;
      if (timer) return;
      timer = setTimeout(flushNow, windowMs);
    },
    async flush() {
      if (failure) throw failure;
      if (stopped) return;
      flushNow();
      await chain;
    },
  };
}
