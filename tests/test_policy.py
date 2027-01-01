# SPDX-License-Identifier: GPL-2.0-or-later
import pathlib
import subprocess
import tempfile
import unittest

HELPER = pathlib.Path(__file__).resolve().parents[1]/'root/usr/libexec/lan-device-guard'


class Policy(unittest.TestCase):
    def apply(self, shared, deny=0):
        with tempfile.TemporaryDirectory() as d:
            root = pathlib.Path(d)
            (root/'plan').write_text(''.join(
                f'192.168.2.{i} 02:00:00:00:00:0{i} 5000 2000 {shared} {deny}\n' for i in (2,3)))
            src = HELPER.read_text().split('case "$1" in\n\tpolicy)')[0]
            src = src.replace('. /lib/functions.sh','').replace('/tmp/ltg-plan',str(root/'plan'))
            src += """
lan_iface() { echo br-lan; }
tc() { echo "$*" >> calls; }
nft() { cat "$2" > rules; }
policy
"""
            subprocess.run(['sh','-c',src],cwd=d,check=True)
            return (root/'calls').read_text(), (root/'rules').read_text()

    def test_shared(self):
        tc,nft = self.apply(1)
        self.assertEqual(tc.count('flowid 1:3'),2)
        self.assertEqual(tc.count('htb rate 5000kbit'),1)
        self.assertIn('ether saddr { 02:00:00:00:00:02, 02:00:00:00:00:03 }',nft)
        self.assertEqual(nft.count('limit rate over 250000 bytes/second'),1)

    def test_each(self):
        tc,nft = self.apply(0)
        self.assertIn('flowid 1:4',tc)
        self.assertEqual(tc.count('htb rate 5000kbit'),2)
        self.assertEqual(nft.count('limit rate over 250000 bytes/second'),2)

    def test_deny(self):
        tc,nft = self.apply(0,1)
        self.assertNotIn('class add',tc)
        self.assertLess(nft.index('local, broadcast'),nft.index('counter drop'))
        self.assertEqual(nft.count('iifname "br-lan"'),2)
