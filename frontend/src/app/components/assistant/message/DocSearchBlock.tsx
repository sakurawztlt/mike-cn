import { UiText } from "@/app/i18n/uiLanguage";
import { useState } from "react";
import type { DocumentSearchEvent } from "@mike/contracts";
import { EventBlock } from "./EventBlocks";
import { EventDisclosureButton, EventLabel } from "./EventDisclosure";

/** A document search uses the timeline's disclosure and reveals only its match count. */
export function DocSearchBlock({ event, isStreaming, interrupted, showConnector }: {
    event: DocumentSearchEvent;
    isStreaming?: boolean;
    /** The turn ended before the search reported its matches. */
    interrupted?: boolean;
    showConnector?: boolean;
}) {
    const [open, setOpen] = useState(false);
    const scope = new Map([
        ["project", "project documents"], ["library", "the document library"],
        ["templates", "the template library"], ["document", "this document"],
    ]).get(event.scope) ?? "documents";
    const count = event.match_count ?? 0;

    return (
        <EventBlock showConnector={showConnector} isStreaming={isStreaming}
            dotColor={event.error ? "red" : interrupted || count === 0 ? "gray" : "green"}>
            {interrupted ? (
                // No result arrived, so there is no match count to disclose.
                <EventLabel className="[overflow-wrap:anywhere]">
                    <UiText message={"Search stopped in"} />{" "}{scope}{" "}<UiText message={"for “"} />{event.query}&rdquo;
                </EventLabel>
            ) : (
                <EventDisclosureButton
                    open={open}
                    onToggle={() => setOpen(value => !value)}
                    label={<span className="[overflow-wrap:anywhere]">
                        {isStreaming ? (<><UiText message={"Searching"} /></>) : event.error ? (<><UiText message={"Search failed in"} /></>) : (<><UiText message={"Searched"} /></>)}{" "}
                        {scope}{" "}<UiText message={"for “"} />{event.query}&rdquo;
                    </span>}
                    isStreaming={isStreaming}
                />
            )}
            {open && !isStreaming && !interrupted && (
                <div className="mt-2">
                    {event.error ?? <UiText message={count === 1 ? "1 match" : "{0} matches"} values={[count]} />}
                    {!!event.ocr_match_count && (
                        <div><UiText message={"{0} from OCR. Check the originals."} values={[event.ocr_match_count]} /></div>
                    )}
                </div>
            )}
        </EventBlock>
    );
}
