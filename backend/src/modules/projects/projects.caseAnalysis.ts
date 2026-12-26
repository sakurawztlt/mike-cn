import type { CaseAnalysisReport, CaseAnalysisRequest, CaseReview } from "@mike/contracts";
import { completeText } from "../../lib/llm";
import { logError } from "../../lib/log";
import { failure, ok, type ServiceResult } from "../../lib/serviceResult";
import { resolveUserChatSelection } from "../user/user.service";
import { loadEvidenceEntries, type EvidenceActor } from "./projects.evidence";
import { caseAuthorityLookup, checkDraftReferences } from "./projects.caseReferences";
import { casePrompt, parseCaseReview } from "./projects.caseReview";
import { exportCaseReport } from "./projects.caseWord";
import {
  loadCaseDraft,
  readCaseEvidence,
  readCaseMaterial,
  selectCaseEvidence,
  type CaseFile,
  type Material,
  type ReadEvidence,
} from "./projects.caseSources";
import type { Db } from "./projects.shared";

const denied = () => failure("not_found", "The project or evidence is unavailable.");
const readOnly = () => failure("forbidden", "Edit access is required to analyze this case.");

export async function analyzeProjectCase(
  db: Db,
  actor: EvidenceActor,
  request: CaseAnalysisRequest,
  signal: AbortSignal,
): Promise<ServiceResult<CaseAnalysisReport>> {
  const directory = await loadEvidenceEntries(db, actor);
  if (!directory.ok) return denied();
  if (!directory.canAnalyze) return readOnly();
  const selected = selectCaseEvidence(directory.entries, request.items);
  if (!selected.ok) return selected;

  let file: CaseFile | undefined;
  let draft: Material | undefined;
  if (request.draft?.kind === "file") {
    const loaded = await loadCaseDraft(db, actor.projectId, request.draft);
    if (!loaded.ok) return loaded;
    file = loaded.data;
  } else if (request.draft) {
    draft = { text: request.draft.text };
  }

  const selection =
    request.mode === "analysis"
      ? await resolveUserChatSelection(db, {
          userId: actor.userId,
          orgId: directory.orgId,
          requestedModel: request.model,
        })
      : null;
  if (selection && !selection.ok)
    return failure("validation", "Choose an available chat model before analyzing the case.");

  const budget = { count: 0, bytes: 0, pdfPages: 0 };
  let evidence: ReadEvidence[] = [];
  try {
    if (file) {
      const result = await readCaseMaterial(
        file,
        "DRAFT",
        selection?.selectedModel,
        budget,
        signal,
      );
      if (!result.ok) return result;
      draft = result.data;
      if (draft.text.length > 40000)
        return failure("validation", "The draft exceeds 40,000 characters. Use a shorter passage.");
    }
    if (selection) {
      const result = await readCaseEvidence(selected.data, selection.selectedModel, budget, signal);
      if (!result.ok) return result;
      evidence = result.data;
    }
  } catch (cause) {
    signal.throwIfAborted();
    logError("projects/case-material", cause);
    return failure(
      "unavailable",
      "A selected file could not be read. Check the original or select a different file.",
    );
  }

  const lookup = caseAuthorityLookup(request.as_of);
  const references = draft
    ? checkDraftReferences(
        draft.text,
        directory.entries.map(({ item }) => item),
        lookup,
      )
    : [];
  if (!references)
    return failure("validation", "The draft has more than 80 checks. Use a shorter passage.");

  let review: CaseReview = { timeline: [], issues: [], findings: [], checked: [] };
  if (selection) {
    signal.throwIfAborted();
    const { selectedModel, modelSettings } = selection;
    const prompt = casePrompt(
      evidence,
      draft,
      references,
      request.focus,
      request.as_of,
      modelSettings.personalisation?.responseStyle?.language,
    );
    let raw: string;
    try {
      raw = await completeText({
        ...prompt,
        model: selectedModel,
        apiKeys: modelSettings.api_keys,
        maxTokens: 8000,
        abortSignal: AbortSignal.any([signal, AbortSignal.timeout(110_000)]),
      });
    } catch (cause) {
      signal.throwIfAborted();
      logError("projects/case-analysis", cause);
      return failure("unavailable", "The case analysis could not be completed. Try again.");
    }
    const verified = parseCaseReview(raw, evidence, draft, lookup);
    if (!verified) return failure("unavailable", "The model did not return a usable case report.");
    review = verified;
  }

  // Access and source state can change while the parser or the model is running.
  signal.throwIfAborted();
  const latest = await loadEvidenceEntries(db, actor);
  if (!latest.ok || latest.orgId !== directory.orgId) return denied();
  if (!latest.canAnalyze) return readOnly();
  const current = selectCaseEvidence(latest.entries, request.items);
  if (!current.ok) return current;
  const latestByNumber = new Map(latest.entries.map((row) => [row.item.number, row]));
  const pinChanged = selected.data.some(({ item, hash, storagePath }) => {
    const now = latestByNumber.get(item.number);
    return (
      now?.item.version_id !== item.version_id ||
      now.hash !== hash ||
      now.storagePath !== storagePath
    );
  });
  const referenceChanged = references.some((ref) => {
    if (ref.kind !== "evidence") return false;
    const now = latestByNumber.get(ref.number)?.item;
    return (
      now?.id !== ref.item_id || (now?.availability === "available") !== (ref.status === "filed")
    );
  });
  if (pinChanged || referenceChanged)
    return failure(
      "conflict",
      "A source changed. Refresh the project and review the selection again.",
    );
  if (file && request.draft?.kind === "file") {
    const now = await loadCaseDraft(db, actor.projectId, request.draft);
    if (!now.ok) return now;
    if (file.hash !== now.data.hash || file.path !== now.data.path)
      return failure(
        "conflict",
        "The draft changed. Refresh the project and review the draft again.",
      );
  }
  const report = {
    ...review,
    mode: request.mode,
    as_of: request.as_of,
    created_at: new Date().toISOString(),
    draft: draft
      ? { filename: file?.filename, version_number: file?.version, visual: !!draft.media }
      : undefined,
    sources: evidence.map(({ source }) => source),
    references,
  };
  const word = await exportCaseReport(actor.projectId, report);
  return ok({ ...report, word_base64: word.toString("base64") });
}
