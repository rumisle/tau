export type Way = "oauth" | "api_key";
export interface ProviderEntry {
  id: string;
  name: string;
  oauth?: { name: string; subscription: boolean };
  apiKey?: { name: string };
}
export interface LoginSession {
  id: string;
  provider: string;
  events: (
    | { type: "info"; message: string }
    | { type: "auth_url"; url: string }
    | { type: "device_code"; userCode: string; verificationUri: string }
    | { type: "progress"; message: string }
  )[];
  prompt?: { id: string; type: "text" | "secret" | "manual_code" | "select"; message: string; placeholder?: string; options?: { id: string; label: string; description?: string }[] };
  done?: { accountId: string } | { error: string } | { cancelled: true };
}
export interface Limit {
  id: string;
  label: string;
  title?: string;
  /** Undefined for spending without a limit. */
  usedPercent?: number;
  resetsAt?: number;
  seconds?: number;
  amount?: string;
}
export interface Account {
  id: string;
  provider: string;
  providerName: string;
  type: Way;
  label?: string;
  email?: string;
  plan?: string;
  keyHint?: string;
  /** The account of this provider that the server uses. */
  active: boolean;
  problem?: string;
  usage?: { at: number; windows: Limit[]; credits?: string; error?: string };
}
export const titleOfAccount = (a: Account) => a.label ?? a.email ?? (a.keyHint ? `Key ending ${a.keyHint}` : a.type === "api_key" ? "API Key" : "Account");

export interface AccountsState {
  accounts: Account[];
  /** Keys from the server's environment. */
  ambient: { provider: string; providerName: string; source: string }[];
  logins: LoginSession[];
  providers: ProviderEntry[];
}

export const serviceName = (p: { id: string; name: string }, way: Way) =>
  p.id === "anthropic" && way === "oauth" ? "Claude" : p.id === "openai-codex" ? "ChatGPT" : p.name;

const KNOWN = ["anthropic", "openai-codex", "github-copilot"];

export function waysIn(providers: ProviderEntry[]): { provider: ProviderEntry; way: Way; name: string; detail: string }[] {
  const rank = (p: ProviderEntry) => {
    const known = KNOWN.indexOf(p.id);
    return known >= 0 ? known : KNOWN.length + (p.oauth?.subscription ? 0 : 1);
  };
  const signIns = providers.filter((p) => p.oauth).sort((a, b) => rank(a) - rank(b));
  const keys = providers.filter((p) => p.apiKey).sort((a, b) => a.name.localeCompare(b.name));
  return [
    ...signIns.map((provider) => ({ provider, way: "oauth" as const, name: serviceName(provider, "oauth"), detail: provider.oauth!.subscription ? "Subscription" : "Account" })),
    ...keys.map((provider) => ({ provider, way: "api_key" as const, name: provider.name, detail: "API key" })),
  ];
}

type Event<T> = Extract<LoginSession["events"][number], { type: T }>;
export const lastOf = <T extends LoginSession["events"][number]["type"]>(login: LoginSession | undefined, type: T): Event<T> | undefined =>
  login?.events.filter((e): e is Event<T> => e.type === type).at(-1);
