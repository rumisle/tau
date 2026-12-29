import { expect, test } from "nsh/test";
import { fetchNewer, ready } from "./updates";

function source(version: string | null, canInstall = true) {
  const did: string[] = [];
  return {
    did,
    checkForUpdate: async () => (did.push("check"), version ? { version, canInstall, url: "", shell: false } : null),
    downloadUpdate: async () => void did.push("download"),
    installOnQuit: async () => void did.push("install"),
  };
}

test("a newer version is downloaded once, and waits for the app to quit", async () => {
  ready.set(null);
  expect(await fetchNewer(source(null))).toBe(null);
  expect(ready()).toBe(null);
  const newer = source("0.2.0");
  expect(await fetchNewer(newer)).toEqual({ version: "0.2.0", installs: true });
  await fetchNewer(newer);
  expect(newer.did).toEqual(["check", "download", "install", "check"]);
  const newest = source("0.3.0");
  await fetchNewer(newest);
  expect(newest.did).toEqual(["check", "download", "install"]);
  expect(ready()).toBe("0.3.0");
});

test("where the app cannot replace itself, nothing is downloaded", async () => {
  ready.set(null);
  const newer = source("0.2.0", false);
  expect(await fetchNewer(newer)).toEqual({ version: "0.2.0", installs: false });
  expect(newer.did).toEqual(["check"]);
  expect(ready()).toBe(null);
});

test("a failed download is tried again", async () => {
  ready.set(null);
  const broken = { ...source("0.2.0"), downloadUpdate: () => Promise.reject(new Error("offline")) };
  await expect(fetchNewer(broken)).rejects.toThrow("offline");
  expect(ready()).toBe(null);
  await fetchNewer(source("0.2.0"));
  expect(ready()).toBe("0.2.0");
});
