"""Offline audit. Never publish downloaded cards or the feature cache."""
import hashlib
import json
import sys
from pathlib import Path

import cv2 as cv
import numpy as np

cv.setNumThreads(1)
ROOT = Path(__file__).resolve().parents[1]
sift = cv.SIFT_create(nfeatures=500)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def features(im):
    gray = cv.resize(im, (32, 32), interpolation=cv.INTER_AREA)
    low = cv.dct(gray.astype(np.float32))[:8, :8]
    ph = np.packbits(low > np.median(low)).tobytes().hex()
    points, desc = sift.detectAndCompute(im, None)
    if desc is None:
        raise ValueError("Blank reference or artwork")
    return ph, np.float32([p.pt for p in points]), desc.astype(np.uint8)


def index(folder, partial):
    catalog = json.loads((folder / 'toolbox').read_text())['cards']
    other = json.loads((folder / 'arsenal').read_text())['cards']
    ids = {x['cardId']: x['reserved'] for x in catalog}
    if len(ids) != 1745 or ids != {x['cardId']: x['reserved'] for x in other}:
        raise ValueError("Catalog drift: review pool before release")
    types = {x['json']['real_name']: x['json']['type'] for x in catalog}
    cache = folder / 'sift-v1'
    cache.mkdir(exist_ok=True)
    records = []

    def add(name, path, kind, pool):
        if partial and not path.exists():
            return
        sha = digest(path)
        mode = 'order' if kind in ('order', 'countermeasure') else 'unit'
        npz = cache / (sha + mode + '.npz')
        if not npz.exists():
            im = cv.imread(str(path), 0)
            if im is None or im.shape not in ((702, 500), (701, 500)) or im.std() < 12:
                raise ValueError(path)
            art = im[13:445, 100:406] if mode == 'order' else im[99:463, 12:488]
            ph, xy, d = features(art)
            np.savez(npz, ph=ph, xy=xy, d=d)
        with np.load(npz) as data:
            records.append((name, pool, sha, str(data['ph']), npz))

    for x in catalog:
        name = x['cardId']
        pool = ('spawn' if x['json']['set'] == 'OnlySpawnable' else
                'reserve' if x['reserved'] else
                'vet' if name.endswith('_vet') else 'active')
        add(name, folder / 'refs' / (name + '.avif'), x['json']['type'], pool)
    old = json.loads((folder / 'comet').read_text())
    for key, item in old.items():
        path = folder / 'old' / Path(item['image']).name
        if digest(path) != item['sha256']:
            raise ValueError(path)
        add('comet/' + key, path, types.get(key), 'supplement')
    base = ROOT / 'public/reference-pack/v1'
    for path in sorted((base / 'references/cards').glob('*.png')):
        kind = json.loads((base / 'samples' / (path.stem + '.card.json')).read_text())['kind']
        add('pack/' + path.stem, path, kind, 'legacy')
    for path in sorted((base / 'references/hq').glob('*.png')):
        add('hq/' + path.stem, path, 'hq', 'legacy-hq')
    return records


if __name__ == '__main__' and '--cache' in sys.argv:
    print(len(index(Path(sys.argv[1]), True)))
    sys.exit()


def compare(queries, refs, results):
    # Small partitions reduce interference from reprints of the same card.
    matcher = cv.FlannBasedMatcher(dict(algorithm=1, trees=3), dict(checks=64))
    matcher.add([np.float32(d) for _, _, _, d in refs])
    matcher.train()
    for name, ph, xy, d in queries:
        row = results[name]
        for target, rh, _, _ in refs:
            distance = (int(ph, 16) ^ int(rh, 16)).bit_count()
            if distance < row['distance']:
                row.update(distance=distance, nearest=target)
        pairs = {}
        for m, n in matcher.knnMatch(np.float32(d), k=2):
            if m.distance < .74 * n.distance:
                pairs.setdefault(m.imgIdx, []).append((m.queryIdx, m.trainIdx))
        for i, matches in pairs.items():
            # Multiple orientations and repeated textures can vote many times
            # for one location. A zero-scale affine fit then looks convincing.
            unique = {}
            used = set()
            for src, dst in matches:
                point = tuple(refs[i][2][dst])
                if point not in unique and tuple(xy[src]) not in used:
                    unique[point] = (src, dst)
                    used.add(tuple(xy[src]))
            matches = list(unique.values())
            if len(matches) < 5:
                continue
            x, y = np.array(matches).T
            _, mask = cv.estimateAffinePartial2D(
                xy[x], refs[i][2][y], method=cv.RANSAC, ransacReprojThreshold=3)
            if mask is not None and int(mask.sum()) > row['inliers']:
                row.update(inliers=int(mask.sum()), local=refs[i][0])


def run(folder):
    cv.setRNGSeed(19)
    gallery = ROOT / 'public/gallery'
    files = json.loads((gallery / 'index.json').read_text())
    refs = index(folder, False)
    queries, results = [], {}
    for item in files:
        name = item['id']
        path = gallery / (name + '.webp')
        im = cv.imread(str(path), 0)
        ratio = min(1, 720 / max(im.shape))
        im = cv.resize(im, None, fx=ratio, fy=ratio, interpolation=cv.INTER_AREA)
        for view in [im, cv.flip(im, 1)]:
            queries.append((name, *features(view)))
        results[name] = dict(sha256=digest(path), thumb=digest(gallery / (name + '-sm.webp')),
                             distance=65, inliers=0)
    for q in queries:
        others = [v for v in queries[::2] if v[0] != q[0]]
        if others:
            compare([q], others, results)
    # Positive control: compressed, cropped and flipped card already in the pack.
    control = next(r[0] for r in refs if r[1] == 'legacy')
    sample = ROOT / 'public/reference-pack/v1/references/cards' / (control[5:] + '.png')
    im = cv.imread(str(sample), 0)[140:400, 104:390]
    im = cv.imdecode(cv.imencode('.jpg', cv.flip(im, 1), [1, 70])[1], 0)
    queries.extend([('control', *features(view)) for view in (im, cv.flip(im, 1))])
    results['control'] = dict(distance=65, inliers=0)
    for start in range(0, len(refs), 128):
        batch = []
        for name, _, _, ph, path in refs[start:start + 128]:
            with np.load(path) as data:
                batch.append((name, ph, data['xy'], data['d']))
        compare(queries, batch, results)
        print(start, flush=True)
    control_result = results.pop('control')
    if control_result['inliers'] < 8:
        raise ValueError("Positive control failed")
    for row in results.values():
        row['status'] = 'hold' if row['distance'] <= 10 or row['inliers'] >= 6 else 'clear'
    target = ROOT / 'research'
    manifest = target / 'art-index.tsv'
    manifest.write_text('id\tpool\tsha256\tphash\n' + ''.join(
        '\t'.join(row[:4]) + '\n' for row in refs))
    inputs = {k: digest(folder / k) for k in ('toolbox', 'arsenal', 'comet')}
    report = dict(inputs=inputs, catalog=digest(gallery / 'index.json'), index=digest(manifest),
                  opencv=cv.__version__, control=control_result, images=results)
    (target / 'gallery-audit.json').write_text(json.dumps(report, indent=2) + '\n')
    print([k for k, v in results.items() if v['status'] == 'hold'])


if __name__ == '__main__':
    run(Path(sys.argv[1]))
