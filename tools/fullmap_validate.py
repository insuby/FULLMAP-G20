#!/usr/bin/env python3
"""Validate published catalog bytes and every packaged tool file, without execution."""
import argparse, hashlib, json, struct, tarfile
from pathlib import Path, PurePosixPath

if not __debug__:
    raise SystemExit('Validation requires Python assertions enabled')
parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
parser.add_argument('--usb', action='store_true', help='require local build metadata and relative paths')
parser.add_argument('directory', type=Path)
args = parser.parse_args()
root = args.directory
sha = lambda b: hashlib.sha256(b).hexdigest()
card_locales = json.loads((Path(__file__).resolve().parents[1] / 'native/fullmap-map/locale_cards.json').read_text())
catalog = json.loads((root / 'catalog.json').read_text())
assert catalog['schema'] == 2
assert {c['id'] for c in catalog['components']} == {'fullmap-map','atlanteg_fullmap'}
versions = {c['version'] for c in catalog['components']}
assert len(versions) == 1
version = versions.pop()
prefix = '' if args.usb else f'https://github.com/insuby/FULLMAP-G20/releases/download/g20-{version}-rc1/'
assert len(catalog['components']) == 2
assert {c['id']: c['requires'] for c in catalog['components']} == {
    'atlanteg_fullmap': {'fullmap-map': version},
    'fullmap-map': {'mgu-deploy': '0.7.17', 'cluster-render': '0.11.1'},
}
def elf(data):
    assert len(data) >= 64 and data[:6] == bytes.fromhex('7f454c460201')
    assert struct.unpack_from('<H', data, 18)[0] == 62

guards = []
icon_files = set()
for c in catalog['components']:
    a = c['artifact']; assert a['name'] == c['id']+'@'+version+'.tgz'
    data = (root / a['name']).read_bytes()
    assert len(data) == a['size'] and sha(data) == a['sha256']
    assert a['url'] == prefix + a['name']
    assert c['title'].startswith('FULLMAP G20 RC1') and c['texts']['ru']['title'].startswith('FULLMAP G20 RC1')
    assert ('icon' in c) == (c['id'] == 'atlanteg_fullmap')
    with tarfile.open(root / a['name']) as tar:
        members = tar.getmembers(); names = [m.name for m in members]
        assert len(names) == len(set(names))
        for m in members:
            p = PurePosixPath(m.name)
            assert not p.is_absolute() and '..' not in p.parts and m.isfile()
            assert 'node_modules/oap-sdk' not in m.name
            if p.suffix in {'.js', '.sh', '.json', '.service', '.socket', '.timer'}:
                body = tar.extractfile(m).read()
                for token in (b'fullmap-logs.fixxe.app', b'X-Fullmap-Vin', b'send-support',
                              b'getVin', b'support_endpoint.json', b'fullmap-map-logs',
                              b'fullmap-map-usb-logs', b'collect-logs.sh'):
                    assert token not in body, f'Diagnostic export reference in {m.name}: {token!r}'
        if c['kind'] == 'tool':
            manifest = json.load(tar.extractfile('component.json'))
            assert manifest['id'] == c['id'] and manifest['version'] == version
            assert 'namespace_guard.js' in manifest['activate']
            guards.append(tar.extractfile('files/namespace_guard.js').read())
            assert all(u['name'].startswith(c['id'] + '.') or u['name'].startswith(c['id'] + '-') for u in manifest['units'])
            binaries = ['fullmap-map', 'libwocpatch.so']
            for name in binaries:
                elf(tar.extractfile('files/' + name).read())
            expected = {'component.json'}
            for f in manifest['files']:
                name = 'files/'+f['path']; expected.add(name)
                assert sha(tar.extractfile(name).read()) == f['sha256']
                assert tar.getmember(name).mode == int(f['mode'],8)
            expected.update('units/'+u['name'] for u in manifest['units'])
            expected.update('dropins/'+d['unit']+'.d/'+d['name'] for d in manifest.get('dropins',[]))
            assert expected == set(names)
            if c['id'] == 'fullmap-map':
                marker = json.load(tar.extractfile('files/fullmap-build.json'))
                assert marker['product'] == 'FULLMAP' and marker['repo'] == 'insuby/FULLMAP-G20'
                assert set(marker['languages']) == {'ru', 'en'} | set(card_locales) and marker['version'] == version
                assert marker['nativeSHA256'] == sha(tar.extractfile('files/fullmap-map').read())
                config = tar.extractfile('files/fullmap-map.conf').read().decode()
                assert 'fullview_profile = /var/opt/fullmap-map/current/vehicles/ID7.conf' in config.splitlines()
                assert 'fullview_mode = stock' in config.splitlines()
                assert 'base = ID7' in tar.extractfile('files/vehicles/G20.conf').read().decode().splitlines()
                assert 'render_socket = /dev/shm/cluster-render/render.sock' in config
                assert 'render_socket = /dev/shm/fullmap-render/' not in config
                unit = tar.extractfile('units/fullmap-map.service').read().decode()
                assert 'Wants=cluster-render.socket' in unit
                assert 'fullmap-render.socket' not in unit
                for license_name in ['LICENSE', 'NotoSans-OFL.txt', 'RussoOne-OFL.txt']:
                    assert len(tar.extractfile('files/' + license_name).read()) > 500
        else:
            source = json.load(tar.extractfile('mgu-app.json'))
            assert source['id'] == c['id'] and source['version'] == version and c['build'] == 'unit'
            package = json.load(tar.extractfile('package/package.json'))
            assert not source.get('internet') and not package.get('mguInternet'), 'Internet permission in local build'
            assert package.get('mguLocalOnly') is True
            assert 'src/local_errors.js' in source['modules'] and 'src/local_errors.js' in names
            lock = json.load(tar.extractfile('package/npm-shrinkwrap.json'))
            app = json.load(tar.extractfile('package/rhmiData/application.json'))['application']
            for metadata in [package, lock]:
                assert metadata['name'] == c['id'] and metadata['version'] == version
            assert app['name'] == c['id'] and app['version'] == version
            assert package['oapAppSettings']['loggingId'] == 'FMAP'
            assert app['uuid'] == 'f1bbeab5-2879-5c18-8c23-5b3fb8cb7c83'
            assert app['stringBundleUuid'] == '1b0d7b52-3484-5f39-ad0f-7147ee27271a'
            assert app['resourceBundleUuid'] == 'a1cea25b-9f9f-5972-b11f-6af0acdb5314'
            assert app['entryPoints'][0]['uuid'] == '8497e8b7-8145-534b-a0ec-fa9c88fc01a4'
            if 'icon' in c:
                icon_name = c['id'] + '.png'
                icon_files.add(icon_name)
                assert c['icon'] == prefix + icon_name
                icon = (root / icon_name).read_bytes()
                assert len(icon) <= 128 * 1024
                assert icon[:8] == b'\x89PNG\r\n\x1a\n' and struct.unpack_from('>II', icon, 16) == (140, 140)
                assert sha(icon) == c['iconSha256']
                icon_path = 'package/rhmiData/variantGroups/Common/images/' + app['entryPoints'][0]['icon']
                assert icon == tar.extractfile(icon_path).read()
            assert len(tar.extractfile('package/LICENSE').read()) > 500
    for dependency, minimum in c['requires'].items():
        if dependency not in {'mgu-deploy', 'cluster-render'}:
            assert minimum == version and any(r['id'] == dependency for r in catalog['components'])
assert len(guards) == 1
checksums = {}
for line in (root / 'SHA256SUMS.txt').read_text().splitlines():
    digest, name = line.split('  ', 1)
    assert name not in checksums, f'Duplicate checksum for {name}'
    checksums[name] = digest
packages = {c['artifact']['name'] for c in catalog['components']}
expected_files = packages | {'catalog.json'} | icon_files
source_name = f'FULLMAP-{version}-source.tar.gz'
if (root / source_name).is_file():
    expected_files.add(source_name)
assert set(checksums) == expected_files, f'Unexpected or missing checksums: {set(checksums) ^ expected_files}'
assert {p.name for p in root.glob('*.tgz')} == packages
for name, digest in checksums.items():
    assert sha((root / name).read_bytes()) == digest, f'Checksum mismatch for {name}'
print(json.dumps({'ok':True,'version':version,'components':len(catalog['components']),'verified':'archive bytes, SHA256SUMS, tool payload SHA-256/modes, x86-64 ELF, private app IDs/UUIDs, guards, font licenses, build marker, dependencies'},indent=2))
