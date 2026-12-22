"""Host tests for the shell accounting rule generator using mocked nft and ip."""
import os, pathlib, subprocess, tempfile, unittest
ROOT=pathlib.Path(__file__).resolve().parents[1]
SCRIPT=ROOT/'root/usr/libexec/lan-traffic-accounting'
class TestAccounting(unittest.TestCase):
    def test_batch_and_reset_validation(self):
        with tempfile.TemporaryDirectory() as td:
            p=pathlib.Path(td)
            # Exercise the real sync function, with temporary state and deterministic fixtures.
            source=SCRIPT.read_text().split('case "$1" in\n    monitor)')[0]
            source=source.replace('STATE=/tmp/lan-guard-accounting','STATE="$TEST_DIR/state"')
            source+='\niface() { echo br-lan; }\nclients() { printf "%s\\n" "192.168.2.10 aa:bb:cc:dd:ee:01" "192.168.2.11 aa:bb:cc:dd:ee:02"; }\nsync\n'
            (p/'nft').write_text('#!/bin/sh\nif [ "$1" = "-f" ]; then cat "$2" > "$TEST_DIR/batch"; exit 0; fi\nexit 1\n')
            (p/'nft').chmod(0o755)
            env=dict(os.environ,TEST_DIR=td,PATH=td+':'+os.environ['PATH'])
            subprocess.run(['sh','-c',source],env=env,check=True)
            batch=(p/'batch').read_text()
            self.assertIn('hook prerouting priority -185',batch)
            self.assertIn('hook postrouting priority 110',batch)
            self.assertIn('ether saddr aa:bb:cc:dd:ee:01 counter name tx_aabbccddee01',batch)
            self.assertIn('ip daddr 192.168.2.11 counter name rx_aabbccddee02',batch)
            self.assertNotIn(' drop',batch)
            self.assertNotIn(' mark ',batch)
            for mac in ['invalid','aabbccddee0;','aabbccddee0A']:
                self.assertEqual(subprocess.run(['sh',str(SCRIPT),'reset',mac],env=env).returncode,2)
if __name__=='__main__': unittest.main()
