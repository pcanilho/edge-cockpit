// Keys renamed in the layout (words in full, the game's own names). Pages, slots and key swaps
// you saved before still name them the old way, so a lookup by an old name finds the new key.
export const RENAMED = {
  "Cruise throttle": "Cruise control",
  "Gravity comp on": "Gravity compensation on",
  "Gravity comp off": "Gravity compensation off",
  "Wind comp on": "Wind compensation on",
  "Wind comp off": "Wind compensation off",
  "Light amp on": "Light amplification on",
  "Light amp off": "Light amplification off",
  "Throttle +": "Power throttle +",
  "Throttle −": "Power throttle −",
  "Throttle max": "Power throttle maximum",
  "Throttle min": "Power throttle minimum",
  "Lock 1": "Lock pin 1",
  "Lock 2": "Lock pin 2",
  "Lock 3": "Lock pin 3",
  "Missiles +": "Arm more missiles",
  "Missiles reset": "Reset armed missiles",
  "QT actions": "Quantum actions",
  "Weapons max": "Weapons to maximum",
  "Shields max": "Shields to maximum",
  "Engines max": "Engines to maximum",
};

/** A label map that also answers to the old names. Listing it gives each key once. */
export class Keys extends Map {
  get(label) { return super.get(label) ?? (label in RENAMED ? super.get(RENAMED[label]) : undefined); }
  has(label) { return super.has(label) || (label in RENAMED && super.has(RENAMED[label])); }
}
