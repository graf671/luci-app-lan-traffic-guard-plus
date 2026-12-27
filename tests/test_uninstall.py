"""Run the actual uninstaller with isolated config, PATH and fake managers."""
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / 'uninstall.sh'
PKG = 'luci-app-lan-traffic-guard'


class UninstallTests(unittest.TestCase):
    def simulate(self, managers, query=0, remove=0, listed=PKG, backup_error=False):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            config = root / 'lan_device_guard'
            config.write_text('fixture')
            for command in ('mktemp', 'cp', 'grep'):
                (root / command).symlink_to(shutil.which(command))
            if backup_error:
                (root / 'cp').unlink()
                (root / 'cp').symlink_to(shutil.which('false'))
            for name in [*managers, 'rpcd', 'uhttpd']:
                program = root / name
                program.write_text("""#!/bin/sh
echo "${0##*/} $*" >> calls
case "$1" in
    info) exit "$QUERY" ;;
    list-installed) echo "$LISTED - 1"; exit "$QUERY" ;;
    del|remove) exit "$REMOVE" ;;
esac
""")
                program.chmod(0o755)
            script = SCRIPT.read_text()
            for prefix in ('/root/', '/etc/config/', '/etc/init.d/', '/usr/libexec/'):
                script = script.replace(prefix, td + '/')
            result = subprocess.run(['/bin/sh', '-c', script], cwd=td, text=True,
                                    capture_output=True, env=dict(PATH=td, QUERY=str(query),
                                    REMOVE=str(remove), LISTED=listed))
            calls = (root / 'calls').read_text().splitlines() if (root / 'calls').exists() else []
            backups = [p.read_text() for p in root.glob('lan-traffic-guard-backup-*/lan_device_guard')]
            return result.returncode, calls, backups

    def test_apk_preferred(self):
        self.assertEqual(self.simulate(['apk','opkg']), (0, [
            f'apk info -e {PKG}', f'apk del {PKG}', 'rpcd restart', 'uhttpd restart'], ['fixture']))

    def test_opkg(self):
        self.assertEqual(self.simulate(['opkg']), (0, [
            f'opkg list-installed {PKG}', f'opkg remove {PKG}', 'rpcd restart', 'uhttpd restart'], ['fixture']))

    def test_absent(self):
        self.assertEqual(self.simulate(['apk','opkg'], query=1), (0, [f'apk info -e {PKG}'], []))
        self.assertEqual(self.simulate(['opkg'], listed=PKG+'-extra'), (0, [f'opkg list-installed {PKG}'], []))

    def test_errors(self):
        self.assertEqual(self.simulate([]), (1, [], []))
        for manager in ('apk', 'opkg'):
            for options, count in [({'query':2},1), ({'backup_error':True},1), ({'remove':1},2)]:
                rc, calls, _ = self.simulate([manager], **options)
                self.assertEqual((rc,len(calls)), (1,count))
