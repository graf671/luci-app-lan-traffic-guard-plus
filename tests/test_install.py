# SPDX-License-Identifier: GPL-2.0-or-later
"""Run the installer with fake OpenWrt commands and isolated paths."""
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / 'install.sh'


class InstallTests(unittest.TestCase):
    def simulate(self, pm, *args, **options):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            (root / 'openwrt_release').touch()
            (root / 'firewall').write_text('fixture')
            for cmd in ('awk', 'grep', 'mktemp', 'sha256sum', 'cp', 'rm'):
                (root / cmd).symlink_to(shutil.which(cmd))
            for cmd in (pm, 'curl', 'tc', 'nft', 'rpcd', 'df'):
                program = root / cmd
                program.write_text(r"""#!/bin/sh
name=${0##*/}
echo "$name $*" >> calls
case "$name" in
    df) echo "fs 1000 100 ${FREE:-900} 10% $2" ;;
    curl)
        [ "$FAIL" != curl ] || exit 1
        case "$4" in
            */SHA256SUMS*)
                (cd "${4%/*}" && sha256sum luci-*) > "$4"
                if [ "$FAIL" = hash ]; then for f in "${4%/*}"/luci-*; do echo bad >> "$f"; done; fi ;;
            *) echo package > "$4" ;;
        esac ;;
    apk|opkg)
        [ "$FAIL" != "$1" ] || exit 2
        for pkg in libc rpcd-mod-ucode ucode-mod-fs conntrack nftables-json tc-full kmod-sched-core; do
            case " $MISSING " in *" $pkg "*) continue ;; esac
            if [ "$1" = list-installed ]; then echo "$pkg - 1"; fi
            if [ "$1" = info ] && [ "$3" = "$pkg" ]; then exit 0; fi
        done
        if [ "$1" = info ]; then exit 1; fi ;;
esac
""")
                program.chmod(0o755)
            script = SCRIPT.read_text()
            for prefix in ('/etc/config/', '/etc/init.d/', '/etc/', '/root/', '/tmp/ltg.'):
                script = script.replace(prefix, td + ('/ltg.' if prefix == '/tmp/ltg.' else '/'))
            result = subprocess.run(['/bin/sh', '-c', script, 'install.sh', *args],
                                    cwd=td, text=True, capture_output=True,
                                    env=dict(PATH=td, **options))
            calls = (root / 'calls').read_text().splitlines()
            backups = [p.read_text() for p in root.glob('lan-traffic-guard-backup-*/firewall')]
            return result, calls, backups

    def test_check_only(self):
        for pm in ('apk', 'opkg'):
            result, calls, backups = self.simulate(pm, '--check', MISSING='tc-full')
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn('Отсутствует: tc-full', result.stdout)
            self.assertIn('Нет iw', result.stdout)
            self.assertFalse(backups)
            self.assertTrue(all(c.startswith(('apk info ', 'opkg list-installed', 'df ')) for c in calls))

    def test_install(self):
        for pm, action, ext in [('apk', 'add', '.apk'), ('opkg', 'install', '.ipk')]:
            for missing in ('', 'tc-full kmod-sched-core'):
                result, calls, backups = self.simulate(pm, MISSING=missing)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(backups, ['fixture'])
                self.assertEqual(calls[-1], 'rpcd restart')
                self.assertTrue(calls[-2].endswith(ext))
                changes = [c for c in calls[:-2] if c.startswith((pm+' update', pm+' '+action))]
                self.assertEqual(changes, [pm+' update', f'{pm} {action} {missing}'] if missing else [])

    def test_stop_before_install(self):
        for pm in ('apk', 'opkg'):
            for options in [dict(FREE='20'), dict(FAIL='hash'), dict(FAIL='curl'),
                            dict(FAIL='update'), dict(FAIL='info' if pm == 'apk' else 'list-installed')]:
                result, calls, _ = self.simulate(pm, MISSING='tc-full', **options)
                self.assertNotEqual(result.returncode, 0, options)
                self.assertFalse(any(c.startswith(('apk add', 'opkg install', 'rpcd')) for c in calls))
