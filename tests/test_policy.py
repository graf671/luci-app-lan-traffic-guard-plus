# SPDX-License-Identifier: GPL-2.0-or-later
import pathlib
import subprocess
import tempfile
import unittest

HELPER = pathlib.Path(__file__).resolve().parents[1]/'root/usr/libexec/lan-device-guard'


class Policy(unittest.TestCase):
    def apply(self, shared, deny=0, personal=False):
        with tempfile.TemporaryDirectory() as d:
            root = pathlib.Path(d)
            pool = '5000 2000' if shared else '0 0'
            (root/'plan').write_text(''.join(
                f'192.168.2.{i} 02:00:00:00:00:0{i} {1000 if personal and i==2 else 5000} {500 if personal and i==2 else 2000} {pool} {deny}\n' for i in (2,3)))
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
        self.assertEqual(tc.count('parent 1:3 classid'),2)
        self.assertIn('flowid 1:4',tc)
        self.assertIn('flowid 1:5',tc)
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

    def test_guest_under_shared_limit(self):
        tc,nft = self.apply(1,personal=True)
        self.assertIn('parent 1:3 classid 1:4 htb rate 1kbit ceil 1000kbit',tc)
        self.assertIn('parent 1:3 classid 1:5 htb rate 1kbit ceil 5000kbit',tc)
        self.assertLess(nft.index('02:00:00:00:00:02 limit rate over 62500 bytes/second'),
                        nft.index('limit rate over 250000 bytes/second'))
