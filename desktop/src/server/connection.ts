import { signal } from "nsh";
import { TauClient } from "../../../client/src/connection.ts";
import { ask, type Config } from "./address";

/** `refused`: the token is wrong. */
export type Status = "connecting" | "online" | "offline" | "refused";

/** Seconds between attempts to connect; the last one repeats. */
const WAITS = [0.5, 1, 1, 2, 3, 5];
/** A regular ping, so that a dead connection is noticed, also after the Mac has slept. */
const BEAT = { every: 20_000, answer: 8000, slept: 45_000 };
const OPENS = 10_000;

const within = <T>(ms: number, p: Promise<T>) =>
  Promise.race([p, new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timed out")), ms))]);

const base64url = (s: string) => btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export class Connection {
  readonly status = signal<Status>("connecting");
  client: TauClient | undefined;
  private ended = false;
  private arrive: () => void = () => {};
  readonly arrived = new Promise<void>((r) => (this.arrive = r));

  /** `greet` runs on each new connection, and sets the status to online itself. */
  async keep(config: () => Config, greet: (client: TauClient) => Promise<void>, lost: () => void) {
    for (let tries = 0; !this.ended; tries++) {
      try {
        const client = await this.open(config(), greet);
        tries = 0;
        this.beat(client);
        this.arrive();
        await client.closed;
        this.client = undefined;
        lost();
        if (!this.ended) this.status.set("connecting");
      } catch {
        this.client = undefined;
        this.status.set((await ask(config(), 5000)) === "token" ? "refused" : "offline");
        await new Promise((r) => setTimeout(r, WAITS[Math.min(tries, WAITS.length - 1)] * 1000));
      }
    }
  }

  private async open({ origin, token }: Config, greet: (client: TauClient) => Promise<void>) {
    const socket = new WebSocket(`${origin.replace(/^http/, "ws")}/socket`, token ? ["tau.v1", `tau.token.${base64url(token)}`] : ["tau.v1"]);
    try {
      const client = await within(OPENS, TauClient.open(socket));
      this.client = client;
      await greet(client);
      return client;
    } catch (e) {
      socket.close();
      throw e;
    }
  }

  private beat(client: TauClient) {
    let last = Date.now();
    const timer = setInterval(() => {
      const slept = Date.now() - last > BEAT.slept;
      last = Date.now();
      if (this.client !== client) clearInterval(timer);
      else if (slept) void client.close();
      else within(BEAT.answer, client.request("hello", { protocol: 1 })).catch(() => client.close());
    }, BEAT.every);
  }

  async request<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    if (!this.client) throw new Error("not connected");
    return this.client.request<T>(method, params);
  }

  close() {
    this.ended = true;
    void this.client?.close();
  }
}
