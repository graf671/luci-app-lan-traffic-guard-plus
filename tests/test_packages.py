"""Router-free tests of the IPK payload shared by both builders."""
import io
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]


class PackageTests(unittest.TestCase):
    def test_build_and_contents(self):
        with tempfile.TemporaryDirectory() as temp:
            work = Path(temp)
            for name in ('root', 'htdocs', 'po'):
                shutil.copytree(ROOT / name, work / name)
            for name in ('build.py', 'LICENSE'):
                shutil.copyfile(ROOT / name, work / name)

            def build():
                subprocess.run([sys.executable, 'build.py'], cwd=work, check=True)
                package, = work.glob('*.ipk')
                return package.read_bytes()

            data = build()
            self.assertEqual(data, build(), 'IPK differs between consecutive builds')
            with tarfile.open(fileobj=io.BytesIO(data)) as package:
                with tarfile.open(fileobj=package.extractfile('./control.tar.gz')) as control:
                    self.assertIn(b'/etc/config/lan_device_guard', control.extractfile('./conffiles').read())
                    for script in ('./postinst', './prerm'):
                        subprocess.run(['sh', '-n'], input=control.extractfile(script).read(), check=True)
                with tarfile.open(fileobj=package.extractfile('./data.tar.gz')) as payload:
                    for member in payload:
                        if member.isdir():
                            continue
                        content = payload.extractfile(member).read()
                        if member.name.endswith('.json'):
                            json.loads(content)
                        if member.name.startswith(('./etc/init.d/', './usr/libexec/')):
                            self.assertEqual(member.mode & 0o777, 0o755)
                            subprocess.run(['sh', '-n'], input=content, check=True)
                    view = 'luci-static/resources/view/lan-device-guard/devices.js'
                    self.assertEqual(payload.extractfile('./www/' + view).read(),
                                     (ROOT / 'htdocs' / view).read_bytes())
                    self.assertIn('В сети'.encode(), payload.extractfile(
                        './usr/lib/lua/luci/i18n/lan-device-guard.ru.lmo').read())
