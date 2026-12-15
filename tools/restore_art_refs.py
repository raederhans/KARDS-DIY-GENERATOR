"""Reconstruct the pinned offline reference snapshot from its public sources."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
from pathlib import Path
import sys
from urllib.request import urlopen
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
SOURCES = {
    'toolbox': 'Infinovast/kards-toolbox/44fc292547f99a1021019501af0b16a36c28aeef/public/data/cards.json',
    'arsenal': 'CraftSoul/kards-image-tool/c5c427f4c18bc59a0aa2be5b7dddc732512c50bd/data.json',
    'comet': 'ghhhhughg638/COMETSERVER/f040c4dab36b27395cedab9334c3303f41044798/config/card_catalog.json',
}


def restore(folder):
    report = json.loads((ROOT / 'research/gallery-audit.json').read_text())
    index = (ROOT / 'research/art-index.tsv').read_text().splitlines()[1:]
    hashes = {key: digest for key, _, digest, _ in (line.split('\t') for line in index)}
    for d in ('old', 'refs'):
        (folder / d).mkdir(parents=True, exist_ok=True)

    def fetch(path, urls, expected):
        if path.exists() and sha256(path.read_bytes()).hexdigest() == expected:
            return
        for url in urls:
            try:
                with urlopen(url, timeout=35) as resp:
                    data = resp.read()
                if sha256(data).hexdigest() == expected:
                    path.write_bytes(data)
                    return
            except OSError:
                continue
        raise ValueError(f"Missing or changed asset: {path}. Retry or review the snapshot.")

    for key, rel in SOURCES.items():
        fetch(folder / key, ['https://raw.githubusercontent.com/' + rel], report['inputs'][key])

    old = json.loads((folder / 'comet').read_text())
    missing = [item for item in old.values() if not (folder / 'old' / Path(item['image']).name).exists()]
    if missing:
        archive = folder / 'old.zip'
        commit = SOURCES['comet'].split('/')[2]
        if not archive.exists():
            with urlopen('https://codeload.github.com/ghhhhughg638/COMETSERVER/zip/' + commit, timeout=150) as r:
                archive.write_bytes(r.read())
        with ZipFile(archive) as z:
            for item in missing:
                name = Path(item['image']).name
                data = z.read(f'COMETSERVER-{commit}/admin_ui/assets/cards/{name}')
                if sha256(data).hexdigest() != item['sha256']:
                    raise ValueError(name)
                (folder / 'old' / name).write_bytes(data)

    def card(entry):
        name = entry['cardId']
        url = entry['imageUrl']
        if not url.startswith('https://www.kardsplayer.com/images/card/v55/') or Path(name).name != name:
            raise ValueError(name)
        fetch(folder / 'refs' / (name + '.avif'), [url.replace('zh-Hans', 'en-EN'), url], hashes[name])

    with ThreadPoolExecutor(4) as pool:
        list(pool.map(card, json.loads((folder / 'toolbox').read_text())['cards']))


if __name__ == '__main__':
    restore(Path(sys.argv[1]))
