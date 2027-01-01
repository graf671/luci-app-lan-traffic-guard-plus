// SPDX-License-Identifier: GPL-2.0-or-later
// Appended to the backend in a temporary OpenWrt rootfs.
let cfg = settings();
assert(valid_settings(cfg));
let h = '020000000001';
cfg.policy = { auto: false, mode: 'shared', up: 2000, down: 5000 };
cfg.profiles[h] = { registered: false, up: 1000, name: 'Guest', icon: 'pc' };
assert(valid_settings(cfg));
assert(effective(cfg,h).shared && effective(cfg,h).up == 2000);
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
