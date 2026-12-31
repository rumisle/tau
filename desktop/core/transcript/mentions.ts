// Mentions in channels: `@812` is chat 812 on the channel's server.

export interface Named {
  conversationId: number;
  title?: string;
}

/** The same rule as the server's channels.ts. */
const PARTS = /(```[\s\S]*?(?:```|$)|`[^`\n]*`)|(?<![A-Za-z0-9_.-])@(\d+)(?![A-Za-z0-9_])/g;

export function withMentions(text: string, server: string, titleOf: (id: number) => string | undefined, named: Named[] = []) {
  return text.replace(PARTS, (all, code: string | undefined, id: string) => {
    if (code !== undefined) return all;
    const title = titleOf(Number(id)) ?? named.find((n) => n.conversationId === Number(id))?.title;
    return title === undefined ? all : `[@${title.replace(/([\\[\]*_`~])/g, "\\$1")}](tau://${server}/${id}?mention=1)`;
  });
}

export const mentioned = (text: string) => [...text.matchAll(PARTS)].flatMap((m) => (m[2] ? [Number(m[2])] : []));
