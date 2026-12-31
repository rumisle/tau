// Reading a chat's entries, as "tau/transcript": turns and their steps, and the rows of a list.

export { asShown, streamed, wholeWords } from "../base/markdown";
export { type Row, rowOfStep, rower, type RowOf } from "../base/rows";
export { workingUnder } from "../base/server/agents";
export { isHidden, Reader, requestOf, sent } from "../base/server/entries";
export { errorText, lastLine, plainLine, readUser, reasonOf } from "../base/server/words";
export { answerOf, byView, clock, type Compaction, type Delivery, endOf, fresh, isRunning, isWork, isWorking, type Item, type Notice, type Post, type Queued, type Step, type StepOf, type Transcript, type Turn, type UserMessage, type Versions, type Work } from "../base/transcript";
