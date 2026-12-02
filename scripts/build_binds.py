"""Write a Star Citizen keybind file that binds every deck action that has no keyboard key.

The panel sends keyboard keys, so these actions need one.
Each gets a free key from a pool that Star Citizen leaves unused by default
(right Ctrl, or right Ctrl + left Alt, with F keys, the navigation block,
the numpad, digits and letters; never Shift, see POOL), so nothing you already use is overwritten.

Usage:
    python scripts/build_binds.py path/to/defaultProfile.xml > binds/layout_edge_cockpit_exported.xml

Then copy the file to
    StarCitizen\\LIVE\\USER\\Client\\0\\Controls\\Mappings
and in game load it from Options > Keybindings > Advanced Controls Customization >
Control Profiles, with Keyboard ticked.

The game keeps keyboard keys and mouse buttons in one Keyboard/Mouse slot, so a line of ours
replaces whatever sits there. Only actions with nothing there by default get a line; where the
default is a mouse button (Operator mode is the middle button) the console presses the button.
"""
import json
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path
from xml.sax.saxutils import quoteattr

import check_binds

ROOT = Path(__file__).resolve().parent.parent
PROFILE = 'edge-cockpit'
NAV = ['insert', 'home', 'pgup', 'delete', 'end', 'pgdn']
NUMPAD = [f'np_{n}' for n in range(10)] + ['np_divide', 'np_multiply', 'np_subtract', 'np_period']
DIGITS = [str(n) for n in range(10)]
LETTERS = list('abcdefghijklmnopqrstuvwxyz')
# Right Ctrl with F1-F12 first, then more right Ctrl and right Ctrl + left Alt chords. Ctrl+Alt+Delete
# and Alt+F4 are left alone (check_binds.WINDOWS), and Ctrl+Alt is never paired with letters, which
# other apps use for global hotkeys.
# No Shift: the game reads a modifier on its own too, and right Shift alone is Lock rotation, so every
# right Shift chord also locked the ship's pitch and yaw (the mouse stopped turning the ship).
POOL = ([f'rctrl+f{n}' for n in range(1, 13)]
        + [f'rctrl+{k}' for k in NAV + NUMPAD]
        + [f'rctrl+lalt+{k}' for k in [f'f{n}' for n in range(1, 13)] + NAV + NUMPAD if k != 'delete']
        + [f'rctrl+{k}' for k in DIGITS] + [f'rctrl+lalt+{k}' for k in DIGITS]
        + [f'rctrl+{k}' for k in LETTERS]
        + [f'rctrl+{k}' for k in ['np_add', 'comma', 'period', 'slash', 'lbracket', 'rbracket']] + ['rctrl+lalt+np_add'])


def combo(s):
    """A key combination as a set of tokens, so 'f5+lalt' and 'lalt+f5' compare equal."""
    return frozenset(t.strip().lower() for t in s.split('+') if t.strip())


def used_keys(default_profile):
    used = set()
    for el in ET.parse(default_profile).getroot().iter():
        if el.tag == 'action' and el.get('keyboard', '').strip():
            used.add(combo(el.get('keyboard')))
        if el.tag == 'keyboard':
            for s in [el.get('input', '')] + [c.get('input', '') for c in el]:
                if s.strip():
                    used.add(combo(s))
    return used


def slot_defaults(default_profile):
    """Actions with anything in the Keyboard/Mouse slot by default: a key, a mouse button ('mouse3',
    'lalt+mouse1'), the wheel. The game keeps one bind there, so a line of ours would replace it."""
    return {el.get('name') for el in ET.parse(default_profile).getroot().iter('action')
            if el.get('keyboard', '').strip() or el.get('mouse', '').strip() not in ('', '0', '1')}


def sub_keys(k):
    """Every action a deck key sends: its own, its long press and double tap extras and a macro's steps."""
    out = [k] if k.get('action') else []
    out += list((k.get('more') or {}).values())
    out += [st['key'] for st in k.get('steps', []) if st.get('key')]
    return out


def deck_actions():
    data = json.loads((ROOT / 'layouts/star-citizen.json').read_text(encoding='utf-8'))
    keys = [k for k in next(d for d in data['decks'] if d['id'] == 'rail')['keys'] if k.get('action')]
    for page in next(d for d in data['decks'] if d['id'] == 'main')['pages']:
        keys += [s for row in page['rows'] for k in row if k for s in sub_keys(k)]
    keys += next((d['keys'] for d in data['decks'] if d['id'] == 'extras'), [])
    seen, out = set(), []
    for k in keys:
        if k['needsKeyboardBind'] and k['action'] not in seen:
            seen.add(k['action'])
            out.append(k)
    return out


def current_binds():
    """The keys the committed keybind file already gives, so a rebuild doesn't move them."""
    path = ROOT / 'binds/layout_edge_cockpit_exported.xml'
    if not path.exists():
        return {}
    out = {}
    for a in ET.parse(path).getroot().iter('action'):
        for rb in a.iter('rebind'):
            m = re.fullmatch(r'kb\d*_(.+)', rb.get('input', '').strip())
            if m:
                out[a.get('name')] = m.group(1)
    return out


def earlier_binds():
    """Keys earlier versions of the file gave, from its '<!-- was: action key -->' lines. The app
    uses them to tell our old keys in a player's binds from keys the player chose."""
    path = ROOT / 'binds/layout_edge_cockpit_exported.xml'
    if not path.exists():
        return []
    return re.findall(r'<!-- was: (\S+) (\S+) -->', path.read_text(encoding='utf-8'))


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    used = used_keys(sys.argv[1])
    taken = slot_defaults(sys.argv[1])
    # Every step the game sees while the keys go down (RCtrl, RCtrl+LAlt, RCtrl+LAlt+F5) must be
    # free too: the game fires a held key's own action (right Shift alone is Lock rotation).
    steps = lambda p: [frozenset(p.split('+')[:i]) for i in range(1, p.count('+') + 2)]
    free = [p for p in POOL if not any(st in used for st in steps(p)) and not any(w <= combo(p) for w in check_binds.WINDOWS)]
    actions = deck_actions()
    # A key an earlier file gave an action it no longer binds may still sit on that action in a
    # player's binds (they loaded the old profile), so it never goes to another action.
    names = {x['action'] for x in actions}
    retired = {combo(k) for a, k in earlier_binds() if a not in names}
    free = [p for p in free if combo(p) not in retired]
    # Keep each action's key from the current file when it's still free.
    keep = {a: k for a, k in current_binds().items() if k in free and a in {x['action'] for x in actions}}
    free = [p for p in free if p not in keep.values()]
    todo = [k for k in actions if k['action'] not in keep]
    clash = sorted(k['action'] for k in actions if k['action'] in taken)
    if clash:
        sys.exit(f'These have a default in the Keyboard/Mouse slot, so the profile must leave them alone: {", ".join(clash)}')
    if len(todo) > len(free):
        sys.exit(f'Need {len(todo)} more free keys but the pool has {len(free)}')
    assigned = dict(keep, **{k['action']: key for k, key in zip(todo, free)})
    was = earlier_binds()
    was += [(a, k) for a, k in current_binds().items() if assigned.get(a, k) != k and (a, k) not in was]

    maps = {}
    for k in actions:
        maps.setdefault(k['actionmap'], []).append((k, assigned[k['action']]))

    out = [
        f'<ActionMaps version="1" optionsVersion="2" rebindVersion="2" profileName="{PROFILE}">',
        f' <CustomisationUIHeader label="{PROFILE}" description="Edge Cockpit: keys for console actions with no default keyboard bind" image="">',
        '  <devices>',
        '   <keyboard instance="1"/>',
        '  </devices>',
        ' </CustomisationUIHeader>',
        ' <modifiers/>',
        # Free keys the app swaps in when the player already uses one of ours elsewhere.
        f' <!-- spare: {" ".join(free[len(todo):])} -->',
        *[f' <!-- was: {a} {k} -->' for a, k in was],
    ]
    for amap, items in maps.items():
        out.append(f' <actionmap name={quoteattr(amap)}>')
        for k, key in items:
            out.append(f'  <!-- {k["label"]} -->')
            out.append(f'  <action name={quoteattr(k["action"])}>')
            out.append(f'   <rebind input="kb1_{key}"/>')
            out.append('  </action>')
        out.append(' </actionmap>')
    out.append('</ActionMaps>')
    print('\n'.join(out))


if __name__ == '__main__':
    main()
