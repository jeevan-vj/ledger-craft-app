/** Turns a self-contained HTML document into PDF bytes. Rejects when no valid PDF was made. */
export type PdfRenderer = (html: string) => Promise<Uint8Array>;

export type PdfBrowserBinding = {
  quickAction(action: 'pdf', options: BrowserRunPDFOptions): Promise<Response>;
};

const RENDER_TIMEOUT_MS = 15_000;

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const expiry = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('PDF rendering timed out')), ms);
  });
  return Promise.race([work, expiry]).finally(() => clearTimeout(timer));
}

/** Cloudflare Browser Run. The document sets its own page size and margins with `@page`. */
export function createBrowserRunPdfRenderer(browser: PdfBrowserBinding, timeoutMs = RENDER_TIMEOUT_MS): PdfRenderer {
  return (html) => withTimeout((async () => {
    const response = await browser.quickAction('pdf', {
      html,
      setJavaScriptEnabled: false,
      gotoOptions: { waitUntil: 'load', timeout: 10_000 },
      pdfOptions: { format: 'a4', preferCSSPageSize: true, printBackground: true, timeout: 10_000 },
    });
    if (!response.ok) throw new Error(`PDF rendering failed with status ${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (new TextDecoder().decode(bytes.subarray(0, 5)) !== '%PDF-') throw new Error('PDF rendering returned something else');
    return bytes;
  })(), timeoutMs);
}
