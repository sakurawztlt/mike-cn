/** Describes measured scan coverage without predicting what the selected model or OCR read. */
export function textLayerWarning(
    pageCount: number | null | undefined,
    textlessPageCount: number | null | undefined,
    t: (message: string, ...values: unknown[]) => string,
): string | null {
    if (!textlessPageCount || textlessPageCount < 1) return null;
    const coverage = pageCount == null
        ? t("This PDF includes scanned pages ({0}).", textlessPageCount)
        : textlessPageCount >= pageCount
            ? t("This is a scanned PDF.")
            : t("This PDF includes scanned pages ({0}/{1}).", textlessPageCount, pageCount);
    return t("{0} Models that support PDF input can read the original. Text search may miss words.", coverage);
}
