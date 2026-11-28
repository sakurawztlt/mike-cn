import { withExtractionRequest } from "../../../../lib/extraction/isolated";
import type { LlmToolMedia } from "../../../../lib/llm/types";
import { reportError } from "../../../../lib/observability/sentry";
import { hasImageSignature } from "../../../../lib/profileImage";
import { openFileStream } from "../../../../lib/storage";

const MAX_ORIGINALS_PER_TURN = 4;
const MAX_ORIGINAL_BYTES = 8 * 1024 * 1024;
const MAX_TURN_BYTES = 16 * 1024 * 1024;
const MAX_PDF_PAGES_PER_TURN = 20;

export type VisualReadBudget = { count: number; bytes: number; pdfPages: number };

async function downloadWithinLimit(path: string, limit: number, signal?: AbortSignal): Promise<Buffer | null> {
  const stream = await openFileStream(path, { signal });
  try {
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of stream) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      bytes += buffer.length;
      if (bytes > limit) return null;
      chunks.push(buffer);
    }
    return Buffer.concat(chunks, bytes);
  } finally {
    stream.destroy();
  }
}

export async function readVisualEvidence(args: {
  label: string;
  mediaType: LlmToolMedia["mediaType"];
  storagePath: string;
  budget: VisualReadBudget;
  signal?: AbortSignal;
  /** Already parsed from the exact original by read_document when no text cache was available. */
  pdf?: { original: ArrayBuffer; pageCount: number };
}): Promise<{ media: LlmToolMedia } | { error: string }> {
  const { label, mediaType, storagePath, budget, signal, pdf } = args;
  if (budget.count >= MAX_ORIGINALS_PER_TURN || budget.bytes >= MAX_TURN_BYTES) {
    return { error: "The visual-reading limit for this answer was reached. Ask about fewer attachments at a time." };
  }
  const limit = Math.min(MAX_ORIGINAL_BYTES, MAX_TURN_BYTES - budget.bytes);
  try {
    const bytes = pdf
      ? pdf.original.byteLength > limit ? null : Buffer.from(pdf.original)
      : await downloadWithinLimit(storagePath, limit, signal);
    if (!bytes) {
      return { error: limit === MAX_ORIGINAL_BYTES
        ? "This attachment is larger than the 8 MB visual-reading limit. Attach a smaller copy for analysis."
        : "This attachment exceeds the remaining visual-reading limit for this answer. Ask about fewer attachments at a time." };
    }
    if (mediaType === "application/pdf") {
      if (!bytes.subarray(0, 1024).includes("%PDF-")) return { error: "The original PDF could not be read." };
      const pageCount = pdf?.pageCount ?? (await withExtractionRequest((extract) =>
        extract("pdfChatView", Uint8Array.from(bytes).buffer))).pageCount;
      if (!pageCount) return { error: "The original PDF could not be read." };
      if (pageCount + budget.pdfPages > MAX_PDF_PAGES_PER_TURN) {
        return { error: "This scan exceeds the 20-page PDF visual-reading limit per answer. Attach the relevant pages as a smaller PDF." };
      }
      budget.pdfPages += pageCount;
    } else if (!hasImageSignature(mediaType, bytes)) {
      return { error: "This photo could not be read as its declared image format." };
    }
    signal?.throwIfAborted();
    budget.bytes += bytes.length;
    budget.count += 1;
    return { media: { label, bytes, mediaType } };
  } catch (error) {
    if (signal?.aborted) throw error;
    reportError(error, { level: "warning", tags: { component: "chat-stream", operation: "chat.visual_read" } });
    return { error: "Could not prepare the original attachment for visual reading. Please try again." };
  }
}
