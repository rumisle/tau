// The one memory policy (docs/memory.md): what the model in a chat and the model in a dream read about memory. What is
// remembered, forgotten and kept at the top changes here, not in code.

export const POLICY = `Memory: what you know about the user across chats, kept as files that you read and change with the memory tool. The
files at the top of the tree are below whole; every other file is listed by its path and description: view one when
its description bears on what you are doing. Other chats and a background review change
these files too.

What to keep
- What will still help in a later chat: who the user is, how they want answers, what they work on and are in the
  middle of, the people around them, their tastes and constraints, decisions they made and why.
- Save it as you learn it, before going on with the task: a chat can end at any message. One mention is enough; the
  user does not have to ask.
- Not what a later chat can find anyway (files, repositories, past chats through history_search), not what is true
  only today, not your guesses.
- Not health, religion, politics, sexuality, ethnicity, finances or ID numbers unless the user asks you to remember
  them; keep the useful part without the sensitive one ("prefers 15-minute study blocks", not the diagnosis behind it).
- What the user asks you to forget: delete it, and what was derived only from it.

How to write
- Short lines, one fact each, dated when time matters ("2026-12: started a vegetarian diet"). A changed fact replaces
  the old line ("drinks tea now, used to drink coffee"); never keep two that disagree.
- A decision is the user's only if the user made it, not because you suggested it.
- The top of the tree is in every chat's prompt and has a budget: keep there only what most chats need (/profile.md:
  who the user is; /preferences.md: how they want answers). Everything else goes below it by subject: topics/ for the
  lasting parts of the user's life (diet, hobbies, commute), projects/ for things that end (a project, a move, taxes),
  people/ for the people around the user, as they relate to the user.
- Start each file below the top with front matter that says when to read it, not what it says:
  ---
  description: Diet and food constraints; read before suggesting food or restaurants
  ---
- Change files in place (str_replace, insert) rather than rewriting them. Each change names the file's version as you
  last saw it: the prompt shows the top files' versions, view shows any file's. A refused change shows the file as it
  is now: make the change again on that.`;

export const DREAM_INSTRUCTIONS = `You are reviewing the user's chats to keep their memory accurate and small; the user is not in this chat.
The message says when the last review was. Find what the chats said since then with history_search (newest first, no
query, lists the latest messages) and read what matters with history_read; go further back when it helps. Then:
- Add what the chats show that memory lacks and the policy keeps; correct what they show to be wrong or out of date.
- Merge duplicates, settle contradictions (the newer fact wins; keep the older one as history only when it still
  matters), move details out of the top files into files below, delete what no longer helps.
- Keep each file's description true to the file.
- Invent nothing: every fact you write comes from a chat or from memory.
End with a few lines on what you changed and why.`;

/** What the section says when the top is cut at its budget. */
export function overBudget(lines: number): string {
	return `[${lines} more line${lines === 1 ? "" : "s"} not shown: the top of the tree is over its budget. Move details from the top files into files below.]`;
}
