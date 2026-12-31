import { computed, effect, signal, Storage, Text, untracked, View } from "nsh";
import { failed, isObject, open, read, reading, say, server, stored, tell } from "tau";
import { RequestError } from "tau/client";
import { ICON, INK, SPACE, TYPE } from "tau/look";
import * as M from "tau/models";
import { Actions, Choose, Empty, go, Group, leave, Press, Row, Rule, step, sure, titled, Toggle, Value, Words } from "tau/settings";
import { clock, errorText } from "tau/transcript";
import { Icon, Input } from "tau/ui";
import { chatInfo, chatPage } from "extensions/chat";
import { ModelList } from "extensions/models";

interface File {
  path: string;
  description?: string;
  bytes: number;
  seq: number;
  time: number;
}
interface Change {
  seq: number;
  path: string;
  deleted?: boolean;
  redacted?: boolean;
  time: number;
  conversationId?: number;
  dream?: boolean;
}
interface Detail {
  path: string;
  content: string;
  seq: number;
  versions: Change[];
}
interface Files {
  files: File[];
  dream?: { conversationId: number; started: number; ended?: number; ok?: boolean };
}

const NEW = "+";
interface Draft {
  text: string;
  /** The version it is based on. */
  seq: number;
  /** Of a new file. */
  name?: string;
}
/** Unsaved edits, also over a restart. */
const drafts = signal<Record<string, Draft>>({});
const KEY = "memory.drafts";
export async function keepDrafts() {
  const isDraft = (d: unknown) => isObject(d) && typeof d.text === "string" && typeof d.seq === "number";
  drafts.set({ ...(await stored<Record<string, Draft>>(KEY, (x) => isObject(x) && Object.values(x).every(isDraft))), ...untracked(drafts) });
  let first = true;
  effect(() => {
    const now = JSON.stringify(drafts());
    if (first) return void (first = false);
    const timer = setTimeout(() => void Storage.setItem(KEY, now), 300);
    return () => clearTimeout(timer);
  });
}
const draftOf = (path: string) => `${server()?.key()} ${path}`;
const idOf = (chat: number) => `${server()?.key()}/${chat}`;
const SCOPES = [
  { value: "memory" as const, label: "Chats with memory" },
  { value: "all" as const, label: "All chats" },
];

/** The page to pick the model of dreams, among the files. */
const DREAM = "dream";
export function Memory(props: { file?: string }) {
  const { file } = untracked(() => props);
  return file === undefined ? <All /> : file === DREAM ? <DreamModel /> : <One path={file} />;
}

const dreamer = () => {
  const ref = M.settings()?.memory?.dreamModel;
  return ref ? (M.real().find((m) => m.provider === ref.provider && m.id === ref.modelId)?.name ?? ref.modelId) : "Default";
};

function DreamModel() {
  titled(DREAM, "Dreaming Model");
  const now = () => M.settings()?.memory?.dreamModel;
  const pick = (dreamModel: { provider: string; modelId: string } | null) => void M.configure({ memory: { dreamModel } }).then(() => step(-1), failed("Couldn't change the setting"));
  return (
    <>
      <Group>
        <Row label="Default" detail="The model of new chats" onPress={() => pick(null)}>
          {now() ? null : <Icon name="check" size={ICON.check} color={INK.accent} />}
        </Row>
      </Group>
      <ModelList value={now()} onPick={(m) => pick(M.keyOf(m))} />
    </>
  );
}

function All() {
  const kept = signal<Files | null>(null);
  const wrong = signal("");
  const load = () =>
    void tell<Files>("memory.files")
      .then((r) => kept.set(r))
      .catch((e: Error) => wrong.set(errorText(e.message)));
  reading(load);
  const now = () => M.settings()?.memory;
  const set = (memory: NonNullable<M.Patch["memory"]>) => void M.configure({ memory }).catch(failed("Couldn't change the setting"));
  const groups = computed(() => {
    const files = [...(kept()?.files ?? [])].sort((a, b) => a.path.localeCompare(b.path));
    const folder = (f: File) => (f.path.includes("/") ? f.path.slice(0, f.path.lastIndexOf("/")) : "");
    return [...new Set(files.map(folder))].sort().map((name) => ({ name, files: files.filter((f) => folder(f) === name) }));
  });
  const dream = () => kept()?.dream;
  return (
    <>
      <Group>
        <Row label="Use memory" detail="New chats read and write it">
          <Toggle label="Memory" on={!!now()?.enabled} onChange={(enabled) => set({ enabled })} />
        </Row>
      </Group>
      <If when={now()?.enabled}>
        <Group title="Dreaming" words="Tidies memory from recent chats every night at 5:12">
          <Row label="Model" more onPress={() => go("memory", DREAM)}>
            <Value>{dreamer()}</Value>
          </Row>
          <Row label="Reads">
            <Choose label="Reads" of={SCOPES} value={now()?.dreamScope} onPick={(dreamScope) => set({ dreamScope })} />
          </Row>
          <Row label="Last dream" detail={dream() ? `${clock(dream()!.started)}${dream()!.ended === undefined ? ", dreaming now" : dream()!.ok === false ? ", failed" : ""}` : "None yet"}>
            <If when={dream() && read(chatInfo)?.(idOf(dream()!.conversationId))}>
              <Press label="Open" onPress={() => open(chatPage(idOf(dream()!.conversationId)))} />
            </If>
            <Press
              label="Dream Now"
              disabled={!!dream() && dream()!.ended === undefined}
              onPress={() => void tell("memory.dream").then(() => (say("Dreaming started"), load()), failed("Couldn't start dreaming"))}
            />
          </Row>
        </Group>
      </If>
      <If when={kept()} else={<Empty>{wrong() || "Loading…"}</Empty>}>
        <Each of={groups()} key={(g) => g.name}>
          {(g) => (
            <Group title={g().name.replace(/^\//, "") || (now()?.enabled ? "Read by Every Chat" : "Files")}>
              <Each of={g().files} key={(f) => f.path}>
                {(f) => (
                  <Row label={f().path.slice(f().path.lastIndexOf("/") + 1)} detail={f().description} more onPress={() => go("memory", f().path)}>
                    <Value>{drafts()[draftOf(f().path)] === undefined ? clock(f().time) : "Not saved"}</Value>
                  </Row>
                )}
              </Each>
            </Group>
          )}
        </Each>
        <Actions>
          <Press label="New File…" onPress={() => go("memory", NEW)} />
        </Actions>
      </If>
    </>
  );
}

function One(props: { path: string }) {
  const { path } = untracked(() => props);
  const isNew = path === NEW;
  const file = signal<Detail | null>(isNew ? { path: "", content: "", seq: 0, versions: [] } : null);
  const key = draftOf(path);
  const name = signal(untracked(drafts)[key]?.name ?? "");
  /** It was deleted elsewhere, while there is an edit of it here. */
  const gone = signal(false);
  const typed = Object.assign(() => drafts()[key]?.text ?? null, {
    set: (text: string | null, seq = untracked(drafts)[key]?.seq ?? file()?.seq ?? 0) => {
      const { [key]: _, ...rest } = untracked(drafts);
      drafts.set(text === null || (text === file()?.content && !name()) ? rest : { ...rest, [key]: { text, seq, ...(isNew ? { name: name() } : {}) } });
    },
  });
  /** The file was changed elsewhere since this edit began. */
  const behind = () => !!file() && !gone() && !!drafts()[key] && drafts()[key].seq !== file()!.seq;
  const wrong = signal("");
  titled(path, isNew ? "New File" : path.replace(/^\//, ""));
  const load = () =>
    tell<Detail>("memory.file", { path }).then(
      (d) => (gone.set(false), file.set(d)),
      (e: Error) => {
        if (!(e instanceof RequestError && e.code === "not_found") || !untracked(drafts)[key]) return wrong.set(errorText(e.message));
        gone.set(true);
        file.set({ path, content: "", seq: 0, versions: untracked(file)?.versions ?? [] });
      },
    );
  if (!isNew) reading(() => void load());
  const write = (content: string) => {
    if (isNew && !name()) return;
    const at = isNew ? `/${name().replace(/^\//, "")}` : path;
    const seq = file()?.seq;
    const wasGone = gone();
    void tell("memory.write", { path: at, content, ...(isNew || wasGone ? {} : { seq }) }).then(() => (typed.set(null), isNew ? leave("memory", at) : load()), async (e) => {
      // Saved or deleted elsewhere first: reload, and say so.
      if (!isNew) await load();
      if (!behind() && gone() === wasGone) failed("Couldn't save the file")(e);
    });
  };
  const save = () => (behind() ? sure("Replace the newer version?", "It stays in the versions.", "Replace", () => write(text())) : write(text()));
  const text = () => typed() ?? file()?.content ?? "";
  const restore = (v: Change) =>
    void tell<{ content?: string }>("memory.version", { seq: v.seq })
      .then((r) => typed.set(r.content ?? "", file()?.seq))
      .catch(failed("Couldn't load the version"));
  return (
    <If when={file()} else={<Empty>{wrong() || "Loading…"}</Empty>}>
      {(f) => (
        <>
          <Group>
            <If when={isNew}>
              <Row label="Name">
                <Words autoFocus label="Name" value={name()} placeholder="notes.md" onSet={(v) => (name.set(v), typed.set(text()))} />
              </Row>
            </If>
            <Rule />
            <View style={{ padding: SPACE.row }}>
              <Input
                multiline
                accessibilityLabel="Text"
                placeholder="Markdown"
                value={text()}
                onChange={(e) => typed.set(e.value)}
                autoCorrect={false}
                style={{ height: 300, fontFamily: TYPE.mono, fontSize: 12, lineHeight: 18 }}
              />
            </View>
          </Group>
          <If when={behind() || gone()}>
            <Text style={{ paddingHorizontal: SPACE.row, marginTop: SPACE.part - SPACE.section, fontSize: 11, lineHeight: 14, color: INK.bad }}>{gone() ? "This file was deleted elsewhere since you began. Saving makes it again." : "This file was saved elsewhere since you began. Revert shows what it says now."}</Text>
          </If>
          <Actions>
            <If when={!isNew && !gone()}>
              <Press
                label="Delete…"
                bad
                onPress={() =>
                  sure("Delete this file?", "Its versions stay in the history.", "Delete", () => void tell("memory.delete", { path, seq: f().seq }).then(() => (typed.set(null), leave("memory")), failed("Couldn't delete the file")))
                }
              />
            </If>
            <View class="flex-1" />
            <If when={!isNew && typed() !== null && typed() !== f().content}>
              <Press label="Revert" onPress={() => (typed.set(null), gone() && leave("memory"))} />
            </If>
            <Press label={behind() ? "Replace…" : "Save"} strong disabled={isNew ? !name() || !text() : typed() === null || typed() === f().content} onPress={save} />
          </Actions>
          <If when={f().versions.length > 1}>
            <Group title="Versions" note="Restoring one puts it in the text above, to be saved.">
              <Each of={f().versions} key={(v) => v.seq}>
                {(v, i) => (
                  <Row label={clock(v().time)} detail={v().redacted ? "Redacted" : v().deleted ? "Deleted" : v().dream ? "By a dream" : v().conversationId !== undefined ? "By a chat" : "By you"}>
                    <If when={i() > 0 && !v().redacted && !v().deleted}>
                      <Press label="Restore" onPress={() => restore(v())} />
                    </If>
                  </Row>
                )}
              </Each>
            </Group>
          </If>
        </>
      )}
    </If>
  );
}
