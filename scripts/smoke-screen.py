"""Reads a screen of the Android app, as "uiautomator dump" writes it, for smoke-android.sh.

smoke-screen.py talk schedule.json   Finds the first talk in "Pick talks" that is in the schedule. Prints its title and
                                     where to tap on "I'll go", or "scroll" if the button is not in sight.
smoke-screen.py has text             Succeeds if the text is on the screen.
smoke-screen.py texts                Prints all texts.
"""
import json
import re
import sys
import xml.etree.ElementTree as ET


def tidy(text):
    return ' '.join(text.split())


def box(node):
    return [int(n) for n in re.findall(r'-?\d+', node.get('bounds'))]


def by_id(root, name):
    # Some versions of the WebView put the package in front of the id.
    return next((n for n in root.iter('node') if n.get('resource-id', '').split('/')[-1] == name), None)


def talk(root, schedule):
    with open(schedule, encoding='utf-8') as file:
        days = json.load(file)['schedule']['conference']['days']
    titles = {tidy(t['title']) for day in days for room in day['rooms'].values() for t in room}
    deck, tabs = by_id(root, 'deck'), by_id(root, 'tabs')
    if deck is None or tabs is None:
        return None
    title = None
    for node in deck.iter('node'):
        text = tidy(node.get('text', ''))
        if title is None and text in titles:
            title = text
        elif title and text == "I'll go":
            left, top, right, bottom = box(node)
            screen = max(box(n)[3] for n in root.iter('node'))
            # On a phone the tabs lie over the lower end of the page.
            end = box(tabs)[1] if box(tabs)[1] > screen / 2 else screen
            seen = bottom - top > 20 and top > 0 and bottom <= end
            return title, f'{(left + right) // 2} {(top + bottom) // 2}' if seen else 'scroll'
    return None


def main():
    text = sys.stdin.read()
    end = text.rfind('</hierarchy>')
    if end < 0:
        sys.exit('There is no screen to read.')
    root = ET.fromstring(text[text.index('<hierarchy'):end] + '</hierarchy>')
    words = [tidy(n.get(k)) for n in root.iter('node') for k in ('text', 'content-desc') if n.get(k)]
    command = sys.argv[1]
    if command == 'talk':
        found = talk(root, sys.argv[2])
        if not found:
            sys.exit(1)
        print('\n'.join(found))
    elif command == 'has':
        sys.exit(not any(tidy(sys.argv[2]) in w for w in words))
    elif command == 'texts':
        print('\n'.join(words))
    else:
        sys.exit(__doc__)


main()
