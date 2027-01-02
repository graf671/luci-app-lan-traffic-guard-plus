// SPDX-License-Identifier: GPL-2.0-or-later
// Appended to the backend in a temporary OpenWrt rootfs.
let cfg = settings();
assert(valid_settings(cfg));
let h = '020000000001';
cfg.policy = { auto: false, mode: 'shared', up: 2000, down: 5000 };
cfg.profiles[h] = { registered: false, up: 1000, name: 'Guest', icon: 'pc' };
assert(valid_settings(cfg));
assert(effective(cfg,h).shared && effective(cfg,h).up == 1000);
assert(effective(cfg,h).group_up == 2000);
cfg.profiles[h].up = 3000;
assert(effective(cfg,h).up == 2000);
cfg.policy.mode = 'each';
assert(effective(cfg,h).up == 3000);
cfg.policy.mode = 'shared';
cfg.profiles[h].up = 1000;
cfg.profiles[h].registered = true;
assert(!effective(cfg,h).shared && effective(cfg,h).up == 1000);
let db = cursor();
db.load(CONFIG);
put_profile(db,h,cfg.profiles[h]);
assert(db.commit(CONFIG));
assert(settings().profiles[h].registered);
cfg.profiles[h].name = '<script>';
assert(!valid_settings(cfg));
print('UCI profile round trip OK\n');

// DHCP-only LAN client, mock the side effects but use real UCI and plan files.
writefile('/tmp/dhcp.leases','0 02:00:00:00:00:01 192.168.2.9 Test *\n0 02:00:00:00:00:02 192.168.2.10 Guest *\n');
let snapshot = settings();
assert(configure({action:'policy',data:'{"auto":false,"down":5000,"up":2000,"mode":"shared"}'}).ok);
assert(index(readfile(PLAN),'192.168.2.10 02:00:00:00:00:02 5000 2000 5000 2000 0') >= 0);
let guest = {mac:'02:00:00:00:00:02',ip:'192.168.2.10',rate:1000};
assert(set_limit(guest).ok);
assert(index(readfile(PLAN),'192.168.2.10 02:00:00:00:00:02 1000 2000 5000 2000 0') >= 0);
assert(!settings().profiles['020000000002']);
guest.rate = 0;
assert(set_limit(guest).ok);
assert(index(readfile(PLAN),'192.168.2.10 02:00:00:00:00:02 5000 2000 5000 2000 0') >= 0);
assert(configure({action:'policy',data:'{"auto":true,"down":5000,"up":2000,"mode":"shared"}'}).ok);
assert(settings().profiles['020000000002'].registered);
assert(configure({action:'import',data:sprintf('%J',snapshot)}).ok);
assert(!settings().profiles['020000000002']);
assert(!configure({action:'import',data:'{"schema":99}'}).ok);
assert(settings().profiles[h].registered);
print('Policy reconciliation, automatic registration and settings import OK\n');
