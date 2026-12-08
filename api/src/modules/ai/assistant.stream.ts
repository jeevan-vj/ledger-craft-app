export const ASSISTANT_TEXT_COALESCE_MS = 50;

export function createTextCoalescer(
  emit: (text: string) => void | Promise<void>,
  windowMs = ASSISTANT_TEXT_COALESCE_MS,
) {
  let pending = '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  let chain: Promise<void> = Promise.resolve();

  const flushNow = () => {
    if (timer) clearTimeout(timer);
    timer = undefined;
    if (!pending) return;
    const text = pending;
    pending = '';
    chain = chain.then(() => emit(text)).then(() => undefined, () => undefined);
  };

  return {
    push(text: string) {
      if (!text) return;
      pending += text;
      if (timer) return;
      timer = setTimeout(flushNow, windowMs);
    },
    async flush() {
      flushNow();
      await chain;
    },
  };
}
