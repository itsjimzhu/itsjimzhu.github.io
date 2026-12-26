/**
 * The cube's Bluetooth address, kept only in this browser. It is private: this file and
 * the address prompt are the only places that may hold it. See SPEC.md, Data.
 */
export const MAC_KEY = "smart-cube-trainer:cube-address";

export interface MacStore {
  get(): string | null;
  /** False if the browser refused, so it is kept only until the page closes. */
  set(mac: string): boolean;
  /** If `get` still gives one afterwards, the browser refused. */
  forget(): void;
}

/** "aa-bb-cc-dd-ee-ff" becomes "AA:BB:CC:DD:EE:FF". Null if it is not an address. */
export function normaliseMac(text: string): string | null {
  const digits = text.replace(/[\s:.-]/g, "").toUpperCase();
  return /^[0-9A-F]{12}$/.test(digits) ? digits.match(/../g)!.join(":") : null;
}

/** `storage` is a function because a browser can throw as soon as `localStorage` is read. */
export function createMacStore(storage: () => Pick<Storage, "getItem" | "setItem" | "removeItem">): MacStore {
  let unsaved: string | null = null;
  return {
    get() {
      try {
        return unsaved ?? normaliseMac(storage().getItem(MAC_KEY) ?? "");
      } catch {
        return unsaved;
      }
    },
    set(mac) {
      try {
        storage().setItem(MAC_KEY, mac);
        unsaved = null;
        return true;
      } catch {
        unsaved = mac;
        return false;
      }
    },
    forget() {
      unsaved = null;
      try {
        storage().removeItem(MAC_KEY);
      } catch {
        // `get` tells whether it is still there.
      }
    },
  };
}
