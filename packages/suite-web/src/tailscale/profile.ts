// SPDX-License-Identifier: MPL-2.0

import { type DBSchema, type IDBPDatabase, openDB } from "idb";

type State = Record<string, string>;

interface ProfileDatabase extends DBSchema {
  keys: { key: string; value: CryptoKey };
  profiles: { key: string; value: { iv: Uint8Array<ArrayBuffer>; ciphertext: ArrayBuffer } };
}

async function openDatabase() {
  return await openDB<ProfileDatabase>("lichtblick-tailscale", 1, {
    upgrade(database) {
      database.createObjectStore("keys");
      database.createObjectStore("profiles");
    },
  });
}

/** Each control server has its own identity; "device" is the one for Tailscale's own server. */
const profileKey = (server: string | undefined) => server ?? "device";
/** The key that pages keep for a worker that can't store its own */
const pageKey = (server: string | undefined) => `page ${profileKey(server)}`;

export async function forgetProfile(server?: string): Promise<void> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(["keys", "profiles"], "readwrite");
    await Promise.all([
      tx.objectStore("keys").delete(profileKey(server)),
      tx.objectStore("keys").delete(pageKey(server)),
      tx.objectStore("profiles").delete(profileKey(server)),
      tx.done,
    ]);
  } finally {
    db.close();
  }
}

/** Whether a node identity is saved, i.e. starting the node signs in without asking */
export async function hasProfile(server?: string): Promise<boolean> {
  const db = await openDatabase();
  try {
    return (await db.count("profiles", profileKey(server))) > 0;
  } finally {
    db.close();
  }
}

/**
 * For a page: the secret that encrypts the identity where the worker can't store a key. It is always
 * the same, but only the key it is made from is stored, which can't be read out.
 */
export async function getPageSecret(server?: string): Promise<ArrayBuffer> {
  // Made up front: a transaction ends while it waits for anything but the database
  const created = await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const db = await openDatabase();
  try {
    const tx = db.transaction("keys", "readwrite");
    let key = await tx.store.get(pageKey(server));
    if (!key) {
      key = created;
      await tx.store.put(key, pageKey(server));
    }
    await tx.done;
    return await crypto.subtle.sign("HMAC", key, new TextEncoder().encode("lichtblick-tailscale"));
  } finally {
    db.close();
  }
}

async function openKey(
  db: IDBPDatabase<ProfileDatabase>,
  server: string | undefined,
  requestPageSecret: () => Promise<ArrayBuffer>,
): Promise<CryptoKey> {
  const id = profileKey(server);
  const usages: KeyUsage[] = ["encrypt", "decrypt"];
  if ((await db.count("keys", pageKey(server))) === 0) {
    const saved = await db.get("keys", id);
    if (saved) {
      return saved;
    }
    const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, usages);
    try {
      await db.put("keys", key, id);
      return key;
    } catch (error) {
      // Safari can't store a key from a shared worker, only from a page
      if (!(error instanceof DOMException && error.name === "DataCloneError")) {
        throw error;
      }
    }
  }
  return await crypto.subtle.importKey("raw", await requestPageSecret(), "AES-GCM", false, usages);
}

// The node API doesn't report its user, but Tailscale saves it with its login profiles, hex-encoded.
function readUserName(state: ReadonlyMap<string, string>): string | undefined {
  const read = (id: string) =>
    new TextDecoder().decode(
      Uint8Array.from(state.get(id)?.match(/../g) ?? [], (byte) => parseInt(byte, 16)),
    );
  try {
    const profiles = JSON.parse(read("_profiles")) as Record<
      string,
      { Key?: string; UserProfile?: { LoginName?: string } }
    >;
    const current = read("_current-profile");
    const profile = Object.values(profiles).find(({ Key }) => Key === current);
    return profile?.UserProfile?.LoginName;
  } catch {
    return undefined; // nothing saved yet, or a format this version doesn't know
  }
}

/** Go's reads are synchronous. Hydrate before starting the node and serialize its writes. */
export async function openProfile(
  server: string | undefined,
  requestPageSecret: () => Promise<ArrayBuffer>,
): Promise<{
  storage: { getState(id: string): string; setState(id: string, value: string): void };
  /** Login name of the signed-in user; undefined before the first sign-in */
  userName(): string | undefined;
  flush(): Promise<void>;
  clear(): Promise<void>;
  close(): void;
}> {
  const id = profileKey(server);
  const db = await openDatabase();
  try {
    const deviceKey = await openKey(db, server, requestPageSecret);
    const saved = await db.get("profiles", id);
    const state = new Map<string, string>(
      saved
        ? Object.entries(
            JSON.parse(
              new TextDecoder().decode(
                await crypto.subtle.decrypt(
                  { name: "AES-GCM", iv: saved.iv },
                  deviceKey,
                  saved.ciphertext,
                ),
              ),
            ) as State,
          )
        : [],
    );
    let pending = Promise.resolve();
    let failed = false;
    let cleared = false;
    // Persist the latest state. A failed write must not block later ones; flush sees the result.
    const write = () => {
      pending = pending
        .catch(() => {})
        .then(async () => {
          const bytes = new TextEncoder().encode(JSON.stringify(Object.fromEntries(state)));
          const iv = crypto.getRandomValues(new Uint8Array(12));
          const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, deviceKey, bytes);
          await db.put("profiles", { iv, ciphertext }, id);
          failed = false;
        });
      // flush reports persistence failures to the session.
      void pending.catch(() => {
        failed = true;
      });
    };
    return {
      storage: {
        getState: (name: string) => state.get(name) ?? "",
        setState(name: string, value: string) {
          if (cleared) {
            return;
          }
          state.set(name, value);
          write();
        },
      },
      userName: () => readUserName(state),
      flush: async () => {
        // Retry the latest state after a failed write, so a recovered store catches up.
        if (failed && !cleared) {
          write();
        }
        // Writes queued while waiting replace `pending`; drain until it settles.
        let current: Promise<void>;
        do {
          current = pending;
          await current;
        } while (current !== pending);
      },
      async clear() {
        cleared = true;
        state.clear();
        await pending.catch(() => {});
        await forgetProfile(server);
      },
      close: () => {
        db.close();
      },
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
