/** The user's settings. Each is saved separately, and only once the user changes it. */
import { DEFAULT_SCHEME } from "../algs/lettering";
import { checkSetting, resultOf } from "./check";
import { done, transact } from "./database";
import type { Result, Settings } from "./types";

/** As in docs/SPEC.md. The hold is white on top and green in front. */
export const DEFAULT_SETTINGS: Settings = {
  buffers: { edge: "UF", corner: "UFR" },
  lettering: DEFAULT_SCHEME,
  hold: { top: "U", front: "F" },
};

type SettingName = keyof Settings;
export const SETTING_NAMES: readonly SettingName[] = ["buffers", "lettering", "hold"];

export interface SettingRow {
  key: string;
  value: unknown;
}

export interface SettingsRead {
  settings: Settings;
  /** The ones that were saved and are valid. The rest are defaults. */
  saved: SettingName[];
  /** Saved values that could not be used, in plain English. Their defaults are used instead. */
  problems: string[];
}

export function settingsFrom(rows: readonly SettingRow[]): SettingsRead {
  const read: SettingsRead = { settings: structuredClone(DEFAULT_SETTINGS), saved: [], problems: [] };
  const use = <K extends SettingName>(name: K) => {
    const row = rows.find(({ key }) => key === name);
    if (!row) return;
    const result = resultOf(() => checkSetting[name](row.value, name));
    if (result.ok) {
      read.settings[name] = result.value;
      read.saved.push(name);
    } else {
      read.problems.push(result.message);
    }
  };
  SETTING_NAMES.forEach(use);
  return read;
}

export async function readSettings(db: IDBDatabase): Promise<SettingsRead> {
  return settingsFrom(await transact(db, "readonly", ["settings"], (tx) => done(tx.objectStore("settings").getAll())));
}

/** Saves the ones given and leaves the others alone. If one is wrong, saves none. */
export async function saveSettings(db: IDBDatabase, changes: Partial<Settings>): Promise<Result<Settings>> {
  const checked = resultOf(() =>
    SETTING_NAMES.filter((name) => changes[name] !== undefined).map(
      (key): SettingRow => ({ key, value: checkSetting[key](changes[key], key) }),
    ),
  );
  if (!checked.ok) return checked;
  const value = await transact(db, "readwrite", ["settings"], async (tx) => {
    const store = tx.objectStore("settings");
    for (const row of checked.value) store.put(row);
    return settingsFrom(await done(store.getAll())).settings;
  });
  return { ok: true, value };
}
