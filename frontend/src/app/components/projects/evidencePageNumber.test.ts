import { expect, it } from "vitest";
import { evidencePageNumber } from "./evidencePageNumber";
it.each([
  ["第３页，签收确认", 3],
  ["第 12 页", 12],
  ["p. 4, invoice", 4],
  ["Page 5: signature", 5],
  ["附件3，工单2026-01", undefined],
  ["签收单正面", undefined],
  ["12号合同", undefined],
  ["p. 9a", undefined],
  ["第3页码有误", undefined],
  ["第0页", undefined],
  ["第99999999999999999页", undefined],
] as const)(
  "reads only an explicit numbered page at the start of %s",
  (locator, page) => expect(evidencePageNumber(locator)).toBe(page),
);
