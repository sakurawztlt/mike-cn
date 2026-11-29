import { describe, expect, it } from "vitest";
import { translateUi } from "@/app/i18n/messages";
import { textLayerWarning } from "./textLayerWarning";

const en = translateUi.bind(null, "en");
const zh = translateUi.bind(null, "zh-CN");

describe("textLayerWarning", () => {
    it("stays silent for native text and unmeasured documents", () => {
        expect(textLayerWarning(12, 0, en)).toBeNull();
        expect(textLayerWarning(null, null, zh)).toBeNull();
        expect(textLayerWarning(12, undefined, en)).toBeNull();
    });

    it("distinguishes original reading from text search in both interface languages", () => {
        expect(textLayerWarning(3, 3, en)).toBe("This is a scanned PDF. Models that support PDF input can read the original. Text search may miss words.");
        expect(textLayerWarning(3, 3, zh)).toBe("这是一份扫描 PDF。支持 PDF 输入的模型可以读取原件，文字检索可能有遗漏。");
    });

    it("shows the measured scan count even when the total is unknown", () => {
        expect(textLayerWarning(12, 1, zh)).toContain("12 页中有 1 页为扫描页");
        expect(textLayerWarning(null, 5, en)).toContain("scanned pages (5)");
    });
});
