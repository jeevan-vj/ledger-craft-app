export const GST_FILED = 'gst_return_filed';
export const GST_REOPENED = 'gst_return_reopened';

/** Clears already-reported GST into the IRD account. It is not a sale or a
 * purchase, so every GST calculation and period lock must ignore it. */
export const isGstClearing = (referenceType: string | null | undefined) => referenceType === GST_FILED || referenceType === GST_REOPENED;
