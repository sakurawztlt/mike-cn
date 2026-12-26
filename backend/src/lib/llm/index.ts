import { completeWithProvider, streamWithProvider } from "./providers";
import type { CompleteTextParams, StreamChatParams, StreamChatResult } from "./types";

export * from "./types";
export * from "./models";

export async function streamChatWithTools(
    params: StreamChatParams,
): Promise<StreamChatResult> {
    return streamWithProvider(params);
}

export async function completeText(params: CompleteTextParams): Promise<string> {
    return completeWithProvider(params);
}
