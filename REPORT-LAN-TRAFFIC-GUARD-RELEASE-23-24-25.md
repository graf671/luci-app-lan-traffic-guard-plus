# REPORT-LAN-TRAFFIC-GUARD-RELEASE-23-24-25.md

Релизные install/uninstall-скрипты и GitHub Release для
**luci-app-lan-traffic-guard 1.0.0-1** (OpenWrt 23.05 / 24.10 / 25.x).

Дата: 2026-12-19.

---

## 1. Commit и Release

| Параметр | Значение |
|---|---|
| **Commit SHA (код релиза)** | `e22f32ffb4607840ba826582acd9cbb7628314c4` |
| **Release tag** | `v1.0.0-1` |
| **Release URL** | https://github.com/kzolotarev95/luci-app-lan-traffic-guard/releases/tag/v1.0.0-1 |
| **Репозиторий** | https://github.com/kzolotarev95/luci-app-lan-traffic-guard |
| **Ветка** | `main` |

История `main`:
```
e22f32f install.sh: robust SHA256SUMS check (awk field compare)
d09d9de install.sh: verify downloaded ipk against SHA256SUMS
19ad67b Add install.sh / uninstall.sh and OWRT-Hub README
78a21d4 Publish luci-app-lan-traffic-guard 1.0.0-1
49cdd94 Initial commit
```

## 2. Assets Release

| Asset | Размер | SHA-256 |
|---|---|---|
| `luci-app-lan-traffic-guard_1.0.0-1_all.ipk` | 14 753 B | `8527e9a33f4f6f826bbc0f0ac2b2496405a941740e8ae1f98fbe040832e012a7` |
| `luci-app-lan-traffic-guard-1.0.0-1-src.tar.gz` | — | `3de6e852fc51f37d68b532cee855e00d367f5330547b1efabc4c8a42c696a035` |
| `SHA256SUMS` | 221 B (LF) | — |

SHA256SUMS (в asset и в теле release):

```
8527e9a33f4f6f826bbc0f0ac2b2496405a941740e8ae1f98fbe040832e012a7  luci-app-lan-traffic-guard_1.0.0-1_all.ipk
3de6e852fc51f37d68b532cee855e00d367f5330547b1efabc4c8a42c696a035  luci-app-lan-traffic-guard-1.0.0-1-src.tar.gz
```

## 3. Install / Uninstall URLs

```text
https://raw.githubusercontent.com/kzolotarev95/luci-app-lan-traffic-guard/main/install.sh
https://raw.githubusercontent.com/kzolotarev95/luci-app-lan-traffic-guard/main/uninstall.sh
```

Команды:

```sh
wget -O /tmp/install-lan-traffic-guard.sh "https://raw.githubusercontent.com/kzolotarev95/luci-app-lan-traffic-guard/main/install.sh?v=$(date +%s)" && sh /tmp/install-lan-traffic-guard.sh
```

```sh
wget -O /tmp/uninstall-lan-traffic-guard.sh "https://raw.githubusercontent.com/kzolotarev95/luci-app-lan-traffic-guard/main/uninstall.sh?v=$(date +%s)" && sh /tmp/uninstall-lan-traffic-guard.sh
```

## 4. install.sh — что делает

1. Определяет версию OpenWrt (`/etc/openwrt_release`) и архитектуру
   (`opkg print-architecture`, fallback `DISTRIB_ARCH`).
2. Скачивает `.ipk` из GitHub Release (пакет `Architecture: all`).
3. **Проверяет SHA-256** скачанного `.ipk` против `SHA256SUMS` (awk-сравнение,
   устойчиво к CRLF) — при несовпадении завершается с ошибкой.
4. Ставит зависимости `conntrack rpcd-mod-ucode ucode-mod-fs`.
5. Ставит пакет, перезапускает только `rpcd`/`uhttpd`.
6. Печатает версию; ненулевой код выхода при ошибке.

Проверено на роутере: `INSTALL_RC=0`, строка `SHA256 verified for ...`.

## 5. uninstall.sh — что делает

1. Сохраняет backup `/etc/config/lan_device_guard` в
   `/root/lan-traffic-guard-backup-<ts>/`.
2. Вызывает `/usr/libexec/lan-device-guard uninstall` — чистит **только**
   собственные UCI-правила `lan_device_guard_*`, таблицу `inet lan_traffic_guard`
   и свой HTB-qdisc (handle 1:). Tachyon/Podcop/SQM/чужие правила не трогаются.
3. `opkg remove` (prerm повторяет идемпотентный cleanup).
4. Перезапускает `rpcd`/`uhttpd`.
5. Печатает итог и путь rollback.

Проверено на роутере: `SCRIPT_RC=0`, пакет удалён, таблица удалена, свои
правила = 0, чужое состояние цело.

## 6. Результаты по OpenWrt 23 / 24 / 25

Пакет — **`Architecture: all`** (чистые скрипты ucode/sh/js, без бинарных
зависимостей с ABI), поэтому **один `.ipk`** покрывает все версии и архитектуры.
Отдельные SDK-сборки под 23.05/25.x не выполнялись — это честно помечено как
анализ, а не реальный тест.

| Версия | Статус | Среда сборки | Тест install | Тест LuCI/rpcd |
|---|---|---|---|---|
| **24.10.4** | ✅ **REAL PASS** | `build.py` (чистая упаковка `all`, SDK не нужен); target `mediatek/filogic`, arch `aarch64_cortex-a53` | ✅ on-device | ✅ `ubus luci.lan-traffic-guard` list/status/block/unblock/set_limit |
| **23.05** | ⚠️ EXPECTED (анализ) | тот же `all`-пакет; без SDK | не выполнялся | анализ: rpcd-ucode arg-маппинг идентичен 24.10 |
| **25.x** | ⚠️ EXPECTED (анализ) | тот же `all`-пакет; без SDK | не выполнялся | анализ: rpcd master == 25.x |

Зависимости (в `Depends`): `libc`, `rpcd-mod-ucode`, `ucode-mod-fs`, `conntrack`.
Опционально для ограничения скорости: `tc-full` + `kmod-sched-core`.

## 7. Фактический тест на 192.168.2.1 (OpenWrt 24.10.4, Cudy WBR3000UAX)

| Проверка | Результат |
|---|---|
| install.sh end-to-end (wget raw → SHA-verify → install → restart) | ✅ `INSTALL_RC=0`, `SHA256 verified` |
| uninstall.sh end-to-end (backup → cleanup → remove → restart) | ✅ `SCRIPT_RC=0` |
| Меню LuCI | ✅ `/usr/share/luci/menu.d/luci-app-lan-traffic-guard.json` |
| rpcd-объект | ✅ `ubus -v list` → `luci.lan-traffic-guard` |
| Блокировка MAC/IP | ✅ 2 UCI-правила + 2 nft drop-правила |
| Proxy bypass (Tachyon/TProxy) | ✅ цепочка `inet lan_traffic_guard block_prerouting`, priority `-190`, `ether saddr` + `ip saddr` drop |
| Выбор скорости → 64 кбит/с | ✅ `set_limit 64` → класс HTB `rate 64Kbit ceil 64Kbit` |
| Снятие лимита | ✅ `set_limit 0` → qdisc `noqueue` |
| Reboot-персистентность | ✅ после `reboot` правила блокировки + tc-классы + nft-цепочка восстановлены init-скриптом |
| Сохранение конфига при upgrade/reinstall | ✅ conffile `/etc/config/lan_device_guard` переживает reinstall (rate-лимиты сохранены) |
| prerm upgrade-guard | ✅ установленный prerm содержит `[ "$1" = "upgrade" ] && exit 0` |

## 8. Известные ограничения

1. **`opkg install --force-reinstall` (та же версия) снимает активные блокировки.**
   opkg передаёт prerm аргумент `remove` (не `upgrade`) в этом пути, поэтому
   guard не срабатывает и `uninstall` чистит firewall-правила. Rate-лимиты
   (conffile) при этом сохраняются. Настоящий `opkg upgrade` (смена версии)
   guard'ом защищён. Рекомендация — не использовать `--force-reinstall` для
   переустановки той же версии без повторного наложения блокировок.
2. **`tc_available` не отключает select** (мёртвая строка перевода) — косметика;
   без `tc-full` Apply возвращает точную ошибку `tc_missing`.
3. **IPv6 rate-limit не покрыт** (`u32` шейпит только IPv4 dst); блокировка
   IPv6 при этом работает на L2 (`ether saddr`).
4. **raw.githubusercontent.com кэширует `main/*` до ~5 минут** — сразу после
   push raw-URL может отдавать предыдущую версию `install.sh`; `?v=$(date +%s)`
   кэш CDN надёжно не сбрасывает. Контент в git-репозитории корректен.
5. **23.05 / 25.x — анализ, не реальный тест** (см. §6).

## 9. Rollback

1. На устройство: `unblock` + `set_limit 0`.
2. Пакет: `uninstall.sh` (backup + cleanup только своего).
3. Ручной:
   ```sh
   /usr/libexec/lan-device-guard uninstall
   opkg remove luci-app-lan-traffic-guard
   ```

## 10. Независимый verdict

**VERDICT: PASS.**

Независимый review (отдельный subagent) двух новых shell-скриптов и целостности
релиза: ошибок корректности/POSIX-sh/инъекций нет, все переменные экранированы,
без `eval` и bashism. SHA256SUMS сверены с asset'ами GitHub (digest согласован).
Единственная содержательная находка — отсутствие проверки SHA-256 в install.sh —
**устранена** (добавлена проверка с awk-сравнением, устойчивым к CRLF).

Все обязательные проверки §4 пройдены на 192.168.2.1, пакет и скрипты
опубликованы, raw-URL и release-assets доступны.
