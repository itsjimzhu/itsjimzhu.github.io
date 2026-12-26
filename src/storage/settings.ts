/**
 * The user's settings. Each is saved separately, and only once the user chooses it. The
 * rest are defaults, which must not pass for choices: another device may have a real one.
 */
import { DEFAULT_SCHEME } from "../algs/lettering";
import { checkSetting, resultOf, same } from "./check";
import { done, transact } from "./database";
import { SETTING_NAMES, type Result, type SettingName, type Settings } from "./types";

/** As in docs/SPEC.md. The hold is the owner's: white on top and orange in front. */
export const DEFAULT_SETTINGS: Settings = {
  edgeBuffer: "UF",
  cornerBuffer: "UFR",
  lettering: DEFAULT_SCHEME,
  hold: { top: "U", front: "L" },
};

export interface SettingRow {
  key: string;
  value: unknown;
}

export interface SettingsRead {
  settings: Settings;
  /** The ones the user chose, which are saved and valid. The rest are defaults. */
  saved: SettingName[];
  /** Saved, but not usable, so their defaults are used instead. */
  damaged: SettingName[];
  /** What is wrong with the damaged ones, in plain English. */
  problems: string[];
}

export function settingsFrom(rows: readonly SettingRow[]): SettingsRead {
  const read: SettingsRead = { settings: structuredClone(DEFAULT_SETTINGS), saved: [], damaged: [], problems: [] };
  const use = <K extends SettingName>(name: K) => {
    const row = rows.find(({ key }) => key === name);
    if (!row) return;
    const result = resultOf(() => checkSetting[name](row.value, name));
    if (result.ok) {
      read.settings[name] = result.value;
      read.saved.push(name);
    } else {
      read.damaged.push(name);
      read.problems.push(result.message);
    }
  };
  SETTING_NAMES.forEach(use);
  return read;
}

export async function readSettings(db: IDBDatabase): Promise<SettingsRead> {
  return settingsFrom(await transact(db, "readonly", ["settings"], (tx) => done(tx.objectStore("settings").getAll())));
}

const CHANGED = {
  ok: false,
  message: "This setting has been changed since this page showed it, perhaps in another tab. Reload to see the change, then try again.",
} as const;

/**
 * Saves the ones given and leaves the others alone. If one is wrong, saves none. Give only
 * what the user changed, because each one given then counts as their choice.
 *
 * `seen` is what the page was showing. If one of the settings to change is no longer like
 * that, nothing is saved, so an old page cannot undo a newer change.
 */
export async function saveSettings(db: IDBDatabase, changes: Partial<Settings>, seen: Settings): Promise<Result<Settings>> {
  const checked = resultOf(() =>
    SETTING_NAMES.filter((name) => changes[name] !== undefined).map((key) => ({ key, value: checkSetting[key](changes[key], key) })),
  );
  if (!checked.ok) return checked;
  return transact(db, "readwrite", ["settings"], async (tx): Promise<Result<Settings>> => {
    const store = tx.objectStore("settings");
    const now = settingsFrom(await done(store.getAll())).settings;
    const isAsSeen = (key: SettingName) => {
      // Checking puts its fields in the usual order, whatever order the page has them in.
      const shown = resultOf(() => checkSetting[key](seen[key], key));
      return shown.ok && same(now[key], shown.value);
    };
    if (!checked.value.every(({ key }) => isAsSeen(key))) return CHANGED;
    for (const row of checked.value) store.put(row);
    return { ok: true, value: settingsFrom(await done(store.getAll())).settings };
  });
}
