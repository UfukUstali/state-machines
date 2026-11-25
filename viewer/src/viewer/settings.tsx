// The viewer's settings: how much the drawing says, which way it runs, its theme, and how wide the side
// panel is (dragged on its divider, not in the menu). Kept in
// localStorage under one versioned key, so they last between loads, and read while the first render
// happens, so the page never paints the default first. Only what the person picked is saved: the app's
// `config.settings` fills in the rest, and their own choice wins over it.
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { useDismiss } from "./bits";
import { Icon } from "./icons";

export const CHOICES = {
  detail: ["quiet", "detailed"],
  direction: ["horizontal", "vertical"],
  theme: ["system", "dark", "light"],
  // Which of a hovered or pinned state's arrows light up: its ways in (blue), its ways out (green), each on its own.
  arrowsIn: ["on", "off"],
  arrowsOut: ["on", "off"],
} as const;
type Choices = { [K in keyof typeof CHOICES]: (typeof CHOICES)[K][number] };
export type Settings = Choices & { side: number };
/** The side panel's width, in px: one for the type and row pages. */
export const SIDE = { min: 220, max: 640, step: 16 };
export const DEFAULTS: Settings = { detail: "quiet", direction: "vertical", theme: "system", arrowsIn: "on", arrowsOut: "on", side: 288 };
export const KEY = "machines-viewer:settings:v1";

/** Only the fields that hold one of their choices: anything missing, garbled or from another version is left out. */
function valid(value: unknown): Partial<Settings> {
  if (!value || typeof value !== "object") return {};
  const out: Record<string, string> = {};
  for (const [name, options] of Object.entries(CHOICES)) {
    const picked = (value as Record<string, unknown>)[name];
    if (typeof picked === "string" && (options as readonly string[]).includes(picked)) out[name] = picked;
  }
  const side = (value as Record<string, unknown>).side;
  const sized = typeof side === "number" && Number.isFinite(side) ? { side: Math.round(Math.max(SIDE.min, Math.min(SIDE.max, side))) } : {};
  return { ...(out as Partial<Choices>), ...sized };
}
function saved(): Partial<Settings> {
  try {
    return valid(JSON.parse(localStorage.getItem(KEY) ?? "null"));
  } catch {
    return {};
  }
}

/** `set` saves one setting; with `undefined` it forgets the person's choice, back to the default. */
type Ctx = { settings: Settings; set: <K extends keyof Settings>(name: K, value: Settings[K] | undefined) => void };
const SettingsContext = createContext<Ctx>({ settings: DEFAULTS, set: () => {} });
export const useSettings = () => useContext(SettingsContext);

/** The viewer's root: holds the settings, and sets the theme on the `.mv` box. */
export function WithSettings({ defaults, children, persist = true }: { defaults?: Partial<Settings>; children: ReactNode; persist?: boolean }) {
  // Embedded lessons use their own layout without changing saved preferences.
  const [own, setOwn] = useState(() => persist ? saved() : {});
  // Another tab changed them: follow it.
  useEffect(() => {
    if (!persist) return;
    const changed = (event: StorageEvent) => event.key === KEY && setOwn(saved());
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, [persist]);
  const set = useCallback<Ctx["set"]>((name, value) => {
    setOwn((now) => {
      const next: Partial<Settings> = { ...now, [name]: value };
      if (value === undefined) delete next[name];
      try {
        if (!persist) return next;
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        // Storage full or off: the choice still holds for this visit.
      }
      return next;
    });
  }, [persist]);
  const settings: Settings = { ...DEFAULTS, ...valid(defaults), ...own };
  return (
    <SettingsContext.Provider value={{ settings, set }}>
      <div className="mv" data-theme={settings.theme === "system" ? undefined : settings.theme}>
        {children}
      </div>
    </SettingsContext.Provider>
  );
}

const LABELS: Record<keyof Choices, string> = { detail: "Detail", direction: "Direction", theme: "Theme", arrowsIn: "In", arrowsOut: "Out" };
const WORDS: { [K in keyof Choices]: Record<Settings[K], string> } = {
  detail: { quiet: "Quiet", detailed: "Detailed" },
  direction: { horizontal: "Horizontal", vertical: "Vertical" },
  theme: { system: "System", dark: "Dark", light: "Light" },
  arrowsIn: { on: "On", off: "Off" },
  arrowsOut: { on: "On", off: "Off" },
};
const HINTS: { [K in keyof Choices]: Record<Settings[K], string> } = {
  detail: { quiet: "Only what's needed: the rest shows on hover", detailed: "Every arrow and its event, guards, timers and each state's data" },
  direction: { horizontal: "The happy path runs left to right", vertical: "The happy path runs top to bottom" },
  theme: { system: "Follow the system", dark: "Always dark", light: "Always light" },
  arrowsIn: { on: "Light up the arrows into a hovered or pinned state, in blue", off: "Leave the arrows into it faint" },
  arrowsOut: { on: "Light up the arrows out of a hovered or pinned state, in green", off: "Leave the arrows out of it faint" },
};
/** Set as one row of switches, not a row each. */
const ARROWS = ["arrowsIn", "arrowsOut"] as const;

/** The settings button, beside the ⓘ: a small popover of segmented controls. A pick applies at once. */
export function SettingsMenu() {
  const { settings, set } = useSettings();
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));
  return (
    <span className="mv-info" ref={ref}>
      <button className={`mv-iconbtn ${open ? "on" : ""}`} aria-label="Settings" title="Settings" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="settings" size={15} />
      </button>
      {open && (
        <div className="mv-pop mv-info-pop mv-settings" role="dialog" aria-label="Settings">
          {/* Each control under a small label, as a card's sections are: three bare rows of words didn't say what they set. */}
          {(Object.keys(CHOICES) as (keyof Choices)[]).filter((name) => !(ARROWS as readonly string[]).includes(name)).map((name) => (
            <div className="mv-setting" key={name}>
              <h4 className="mv-card-label">{LABELS[name]}</h4>
              <div className="mv-segments" role="radiogroup" aria-label={LABELS[name]}>
                {CHOICES[name].map((value) => (
                  <button key={value} role="radio" aria-checked={settings[name] === value} className={settings[name] === value ? "on" : ""} title={(HINTS[name] as Record<string, string>)[value]} onClick={() => set(name, value as never)}>
                    {(WORDS[name] as Record<string, string>)[value]}
                  </button>
                ))}
              </div>
            </div>
          ))}
          {/* Which arrows light up on a hovered or pinned state: two switches, each on or off by itself. */}
          <div className="mv-setting">
            <h4 className="mv-card-label">Arrows</h4>
            <div className="mv-segments" role="group" aria-label="Arrows">
              {ARROWS.map((name) => (
                <button key={name} aria-pressed={settings[name] === "on"} className={settings[name] === "on" ? `on ${name === "arrowsIn" ? "in" : "out"}` : ""} title={HINTS[name][settings[name] === "on" ? "off" : "on"]} onClick={() => set(name, settings[name] === "on" ? "off" : "on")}>
                  <span className={`mv-arrow-dot ${name === "arrowsIn" ? "in" : "out"}`} />
                  {LABELS[name]}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </span>
  );
}
