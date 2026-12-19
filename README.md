# LAN Traffic Guard for LuCI

[![Release](https://img.shields.io/github/v/release/kzolotarev95/luci-app-lan-traffic-guard?display_name=tag&sort=semver&color=167c80)](https://github.com/kzolotarev95/luci-app-lan-traffic-guard/releases/latest)
[![OpenWrt](https://img.shields.io/badge/OpenWrt-23.05%20%7C%2024.10%20%7C%2025.x-00a86b)](https://openwrt.org/)
[![License](https://img.shields.io/badge/license-GPL--2.0--or--later-555)](LICENSE)

Управляйте устройствами LAN прямо из LuCI. Блокируйте клиента по MAC и IPv4,
ограничивайте download и сохраняйте контроль даже при прозрачном прокси.

**Сеть → Контроль устройств LAN**

![LAN Traffic Guard](assets/lan-device-guard.png)

LuCI-модуль для OpenWrt (23.05 / 24.10 / 25.x): блокировка и ограничение
скорости (download) устройств локальной сети по MAC-адресу и IPv4, с защитой
от обхода через прозрачный прокси (Tachyon / TProxy).

Страница находится в меню **Сеть → Контроль устройств LAN**
(`Network → LAN Device Guard`).

---

## Возможности

- Список клиентов LAN (hostname, IPv4, MAC) из DHCP-lease (`/tmp/dhcp.leases`)
  и таблицы соседей ядра (`ip neigh`); автообновление без перезагрузки страницы.
- **Блокировка / разблокировка** устройства одной кнопкой.
- **Ограничение скорости** (download) через `tc`/HTB + `u32` по dst IP; нативный
  выпадающий список `<select>` с пресетами
  `Без ограничения / 64 / 128 / 256 / 512 кбит/с / 1 / 2 / 4 / 8 / 16 Мбит/с`.
  Кнопка **Применить** отправляет ровно один `set_limit` числом.
- **Защита от обхода прокси** (см. ниже) — блокировка работает и для трафика,
  перенаправляемого Tachyon/TProxy.
- Точные ошибки в UI (нет интерфейса / нет `tc-full` / нет HTB / нет u32 /
  общая ошибка tc) вместо молчаливого отказа.
- Состояние переживает reboot (init-скрипт переприменяет `tc`), а конфиг
  лимитов объявлен conffile и не затирается при обновлении пакета.

## Интерфейс

Страница показывает клиентов, состояние блокировки, счётчик отброшенных пакетов
и лимит скорости в одной таблице.

<p>
  <img src="assets/lan-device-guard-focus.png" alt="Таблица устройств LAN" width="49%">
  <img src="assets/lan-device-guard.png" alt="Состояние LAN Traffic Guard в LuCI" width="49%">
</p>

## UI-пример

| Имя хоста | IP-адрес | MAC-адрес | Состояние | Отброшено | Ограничение скорости | |
|---|---|---|---|---|---|---|
| my-pc | 192.168.2.106 | `70:cf:49:a0:e5:97` | РАЗРЕШЁН | 0 | `Без ограничения ▾` | Применить · Заблокировать |
| phone | 192.168.2.167 | `be:94:23:58:34:9a` | ЗАБЛОКИРОВАН | 88 | `64 кбит/с ▾` | Применить · Разблокировать |

Выпадающий список — нативный `<select class="cbi-input-select">` с опциями
`Без ограничения / 64 / 128 / 256 / 512 кбит/с / 1 / 2 / 4 / 8 / 16 Мбит/с`.

## Совместимость

| OpenWrt | Статус | Примечание |
|---|---|---|
| **24.10.x** | ✅ **проверено вживую** | Полный on-device прогон на Cudy WBR3000UAX, LuCI 25.292 |
| **23.05** | ⚠️ ожидается PASS (анализ, не реальный тест) | идентичный маппинг типов аргументов rpcd/ucode |
| **25.x** | ⚠️ ожидается PASS (анализ, не реальный тест) | rpcd master == 25.x, стабильные LuCI JS API |

Пакет — `Architecture: all` (только скрипты, без бинарных файлов), поэтому один
`.ipk` покрывает все версии и архитектуры. Ячейки 23.05/25.x — честный анализ,
а не заявка о реальном тесте.

## Установка

Одна команда (на роутере):

```sh
wget -O /tmp/install-lan-traffic-guard.sh "https://raw.githubusercontent.com/kzolotarev95/luci-app-lan-traffic-guard/main/install.sh?v=$(date +%s)" && sh /tmp/install-lan-traffic-guard.sh
```

Скрипт сам определяет архитектуру (`opkg print-architecture`), скачивает
подходящий `.ipk` из GitHub Release, ставит зависимости, устанавливает пакет и
перезапускает `rpcd`/`uhttpd`.

## Удаление

Одна команда (на роутере):

```sh
wget -O /tmp/uninstall-lan-traffic-guard.sh "https://raw.githubusercontent.com/kzolotarev95/luci-app-lan-traffic-guard/main/uninstall.sh?v=$(date +%s)" && sh /tmp/uninstall-lan-traffic-guard.sh
```

Скрипт сохраняет backup конфига, удаляет пакет и чистит **только собственные**
firewall/nft/tc объекты (чужие правила, Tachyon/Podcop/SQM не трогает), затем
перезапускает `rpcd`/`uhttpd` и показывает путь rollback.

## Ручная установка `.ipk`

```sh
opkg update
opkg install conntrack rpcd-mod-ucode ucode-mod-fs
scp luci-app-lan-traffic-guard_1.0.0-1_all.ipk root@192.168.2.1:/tmp/
ssh root@192.168.2.1 'opkg install /tmp/luci-app-lan-traffic-guard_1.0.0-1_all.ipk \
  && /etc/init.d/rpcd restart && /etc/init.d/uhttpd restart'
```

Для ограничения скорости дополнительно: `opkg install tc-full kmod-sched-core`.

## Зависимости

Обязательные (в `Depends` пакета): `libc`, `rpcd-mod-ucode`, `ucode-mod-fs`,
`conntrack`.

Для ограничения скорости (опционально, graceful degradation): `tc-full`
(или `tc-tiny`) + `kmod-sched-core`. Без них блокировка работает, а выбор
скорости возвращает точную ошибку `tc_missing`.

## Proxy bypass (Tachyon / TProxy)

Обычное UCI-правило `src lan DROP` ложится в fw4 `forward_lan` (FORWARD hook,
только TCP/UDP) и не блокирует трафик, который прозрачный прокси (Tachyon,
`tproxy 127.0.0.1:1602`) перенаправляет в PREROUTING (приоритет −90) до FORWARD.

Модуль ставит отдельную таблицу `inet lan_traffic_guard` с цепочкой
`block_prerouting` на приоритете **−190** — выше Tachyon (−90) и fw4 dstnat
(−100). Правила на L2 (`ether saddr <mac>`) и L3 (`ip saddr <ip>`) отбрасывают и
прямой, и проксируемый трафик (TCP/UDP/DNS/QUIC), а `conntrack -D` рвёт
установленные и flow-offload сессии. Цепочка ограничена `iifname <lan>`, поэтому
собственный трафик прокси, loopback и другие интерфейсы не затрагиваются.

## Rollback

1. **На устройство**: `unblock` + `set_limit 0` восстанавливают клиента.
2. **Пакет**: `uninstall.sh` (см. выше) — сохраняет backup конфига и чистит только своё.
3. **Ручной**:

   ```sh
   /usr/libexec/lan-device-guard uninstall
   opkg remove luci-app-lan-traffic-guard
   ```

## SHA-256 пакета

```
8527e9a33f4f6f826bbc0f0ac2b2496405a941740e8ae1f98fbe040832e012a7  luci-app-lan-traffic-guard_1.0.0-1_all.ipk
```

## Ссылки

- **Release**: <https://github.com/kzolotarev95/luci-app-lan-traffic-guard/releases/latest>
- **Исходники**: <https://github.com/kzolotarev95/luci-app-lan-traffic-guard>
- **SHA256SUMS**: в assets каждого Release.

## Сборка из исходников

```sh
python build.py   # соберёт .ipk и русский .lmo без OpenWrt SDK
```

Либо в дереве OpenWrt (feed `luci`), `applications/luci-app-lan-traffic-guard`:

```sh
make package/luci-app-lan-traffic-guard/compile V=s
```

## Структура

```text
Makefile
build.py                                                          # сборка ipk + .lmo
install.sh                                                        # установка одной командой
uninstall.sh                                                      # удаление + безопасный cleanup
htdocs/luci-static/resources/view/lan-device-guard/devices.js     # фронтенд
root/etc/config/lan_device_guard                                  # UCI-конфиг лимитов (conffile)
root/etc/init.d/lan-device-guard                                  # переприменение tc на boot
root/usr/libexec/lan-device-guard                                 # tc/HTB + fw + conntrack + uninstall
root/usr/share/luci/menu.d/luci-app-lan-traffic-guard.json        # пункт меню Сеть
root/usr/share/rpcd/acl.d/luci-app-lan-traffic-guard.json         # ACL (только нужные ubus-методы)
root/usr/share/rpcd/ucode/lan-device-guard.uc                     # rpcd backend (ubus)
po/ru/lan-device-guard.po                                         # русский перевод
tests/                                                            # автотесты
```

## Безопасность

- IPv4 проверяется строгим форматом (4 октета 0–255), MAC — `XX:XX:XX:XX:XX:XX`.
- Значения, попадающие в shell (`ip`, `nft`, `tc`, `firewall reload`), валидируются
  до подстановки. Нет `eval`/`system()`/неэкранированных данных в позиции команды.
- Удаляются только правила с префиксом `lan_device_guard_`.

## License

GPL-2.0-or-later.
