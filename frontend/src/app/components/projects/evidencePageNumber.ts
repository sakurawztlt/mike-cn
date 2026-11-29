/** Only an explicit leading page label is a PDF destination. Other locators remain descriptive text. */
export function evidencePageNumber(locator: string): number | undefined {
  const label = locator.normalize("NFKC").trim();
  const match =
    /^(?:第\s*(\d+)\s*页|(?:p\.|page\s)\s*(\d+))(?=$|[\s,;:、。–—-])/iu.exec(
      label,
    );
  if (!match) return undefined;
  const page = Number(match[1] ?? match[2]);
  return Number.isSafeInteger(page) && page >= 1 ? page : undefined;
}
