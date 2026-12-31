// tau's protocol client, as "tau/client": the chat list and a chat's entries, kept current over a server's connection,
// and what was sent from here, until the server has it.

export { RequestError, type TauClient } from "../../../client/src/connection.ts";
export { DialogList } from "../../../client/src/dialogs.ts";
export { Outbox, type OutboxState, type OutgoingMessage, type Upload, UploadError } from "../../../client/src/outbox.ts";
export type { Dialog, Entry, JsonObject } from "../../../client/src/protocol.ts";
export { ConversationReplica } from "../../../client/src/replica.ts";
