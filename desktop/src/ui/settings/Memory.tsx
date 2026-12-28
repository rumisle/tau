import { computed, signal, Text, untracked, View } from "nsh";
import { ICON, INK, SPACE, TYPE } from "../../look";
import * as M from "../../models";
import { failed, say } from "../../notice";
import type { Link } from "../../server/link";
import { errorText } from "../../server/words";
import { go, leave, step, titled } from "../../settings";
import { clock } from "../../transcript";
import { Icon } from "../Icon";
import { Models } from "./Models";
import { Actions, Choose, Empty, Group, Press, Row, Rule, sure, Toggle, Value, Words } from "./parts";
import { openChat } from "./Timers";
import { Input } from "../Input";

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
/** Unsaved edits, and the version each is based on. */
const drafts = signal<Record<string, { text: string; seq: number }>>({});
const draftOf = (link: Link, path: string) => `${link.name} ${path}`;
const SCOPES = [
  { value: "memory" as const, label: "Chats with memory" },
  { value: "all" as const, label: "All chats" },
];

export function Memory(props: { link: Link; file?: string }) {
  const { link, file } = untracked(() => ({ link: props.link, file: props.file }));
  return file === undefined ? <All link={link} /> : <One link={link} path={file} />;
}

const dreamer = (link: Link) => {
  const ref = link.runs.settings()?.memory?.dreamModel;
  return ref ? (link.runs.real().find((m) => m.provider === ref.provider && m.id === ref.modelId)?.name ?? ref.modelId) : "Default";
};

export function DreamModel(props: { link: Link }) {
  const link = untracked(() => props.link);
  const now = () => link.runs.settings()?.memory?.dreamModel;
  const pick = (dreamModel: { provider: string; modelId: string } | null) => void link.runs.set({ memory: { dreamModel } }).then(() => step(-1), failed("Couldn't change the setting"));
  return (
    <>
      <Group>
        <Row label="Default" detail="The model of new chats" onPress={() => pick(null)}>
          {now() ? null : <Icon name="check" size={ICON.check} color={INK.accent} />}
        </Row>
      </Group>
      <Models link={link} value={now()} onPick={(m) => pick(M.keyOf(m))} />
    </>
  );
}

function All(props: { link: Link }) {
  const link = untracked(() => props.link);
  const kept = signal<Files | null>(null);
  const wrong = signal("");
  const load = () =>
    void link
      .tell<Files>("memory.files")
      .then((r) => kept.set(r))
      .catch((e: Error) => wrong.set(errorText(e.message)));
  load();
  const now = () => link.runs.settings()?.memory;
  const set = (memory: NonNullable<Parameters<Link["runs"]["set"]>[0]["memory"]>) => void link.runs.set({ memory }).catch(failed("Couldn't change the setting"));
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
          <Row label="Model" more onPress={() => go("dream")}>
            <Value>{dreamer(link)}</Value>
          </Row>
          <Row label="Reads">
            <Choose label="Reads" of={SCOPES} value={now()?.dreamScope} onPick={(dreamScope) => set({ dreamScope })} />
          </Row>
          <Row label="Last dream" detail={dream() ? `${clock(dream()!.started)}${dream()!.ended === undefined ? ", dreaming now" : dream()!.ok === false ? ", failed" : ""}` : "None yet"}>
            <If when={dream() && link.dialog(dream()!.conversationId)}>
              <Press label="Open" onPress={() => openChat(link, dream()!.conversationId)} />
            </If>
            <Press
              label="Dream Now"
              disabled={!!dream() && dream()!.ended === undefined}
              onPress={() => void link.tell("memory.dream").then(() => (say("Dreaming started"), load()), failed("Couldn't start dreaming"))}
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
                    <Value>{drafts()[draftOf(link, f().path)] === undefined ? clock(f().time) : "Not saved"}</Value>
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

function One(props: { link: Link; path: string }) {
  const { link, path } = untracked(() => ({ link: props.link, path: props.path }));
  const isNew = path === NEW;
  const file = signal<Detail | null>(isNew ? { path: "", content: "", seq: 0, versions: [] } : null);
  const name = signal("");
  const key = draftOf(link, path);
  const typed = Object.assign(() => drafts()[key]?.text ?? null, {
    set: (text: string | null, seq = untracked(drafts)[key]?.seq ?? file()?.seq ?? 0) => {
      const { [key]: _, ...rest } = untracked(drafts);
      drafts.set(text === null || text === file()?.content ? rest : { ...rest, [key]: { text, seq } });
    },
  });
  /** The file was changed elsewhere since this edit began. */
  const behind = () => !!file() && !!drafts()[key] && drafts()[key].seq !== file()!.seq;
  const wrong = signal("");
  titled(path, isNew ? "New File" : path.replace(/^\//, ""));
  const load = () => link.tell<Detail>("memory.file", { path }).then((d) => file.set(d), (e: Error) => wrong.set(errorText(e.message)));
  if (!isNew) void load();
  const write = (content: string) => {
    if (isNew && !name()) return;
    const at = isNew ? `/${name().replace(/^\//, "")}` : path;
    const seq = file()?.seq;
    void link.tell("memory.write", { path: at, content, ...(isNew ? {} : { seq }) }).then(() => (typed.set(null), isNew ? leave("memory", at) : load()), async (e) => {
      // Saved elsewhere first: reload, and say so.
      if (!isNew) await load();
      if (!behind()) failed("Couldn't save the file")(e);
    });
  };
  const save = () => (behind() ? sure("Replace the newer version?", "It stays in the versions.", "Replace", () => write(text())) : write(text()));
  const text = () => typed() ?? file()?.content ?? "";
  const restore = (v: Change) =>
    void link
      .tell<{ content?: string }>("memory.version", { seq: v.seq })
      .then((r) => typed.set(r.content ?? "", file()?.seq))
      .catch(failed("Couldn't load the version"));
  return (
    <If when={file()} else={<Empty>{wrong() || "Loading…"}</Empty>}>
      {(f) => (
        <>
          <Group>
            <If when={isNew}>
              <Row label="Name">
                <Words label="Name" value={name()} placeholder="notes.md" onSet={(v) => name.set(v)} />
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
          <If when={behind()}>
            <Text style={{ paddingHorizontal: SPACE.row, marginTop: SPACE.part - SPACE.section, fontSize: 11, lineHeight: 14, color: INK.bad }}>This file was saved elsewhere since you began. Revert shows what it says now.</Text>
          </If>
          <Actions>
            <If when={!isNew}>
              <Press
                label="Delete…"
                bad
                onPress={() =>
                  sure("Delete this file?", "Its versions stay in the history.", "Delete", () => void link.tell("memory.delete", { path, seq: f().seq }).then(() => (typed.set(null), leave("memory")), failed("Couldn't delete the file")))
                }
              />
            </If>
            <View class="flex-1" />
            <If when={!isNew && typed() !== null && typed() !== f().content}>
              <Press label="Revert" onPress={() => typed.set(null)} />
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
