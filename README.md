# luci-app-lan-traffic-guard

LuCI-модуль для OpenWrt: блокировка и ограничение скорости (download) устройств
локальной сети по MAC-адресу и IPv4, с честной защитой от обхода через
прозрачный прокси (Tachyon / TProxy).

Страница находится в меню **Сеть → Контроль устройств LAN**
(`Network → LAN Device Guard`).

---

## Возможности

- Список клиентов LAN (hostname, IPv4, MAC) из DHCP-lease (`/tmp/dhcp.leases`)
  и таблицы соседей ядра (`ip neigh`); автообновление без перезагрузки страницы.
- **Блокировка / разблокировка** устройства одной кнопкой.
- **Защита от обхода прокси**: блокировка ставится в отдельную nftables-цепочку
  `inet lan_traffic_guard block_prerouting` (priority −190) — выше перенаправления
  Tachyon/TProxy (−90) и `fw4` dstnat (−100). Правило на L2 (`ether saddr <mac>`)
  и L3 (`ip saddr <ip>`) отбрасывает и прямой, и проксируемый трафик
  (TCP/UDP/DNS/QUIC), а `conntrack -D` рвёт установленные и flow-offload сессии.
- **Ограничение скорости** (download) через `tc`/HTB + `u32` по dst IP; нативный
  выпадающий список `<select>` с пресетами
  `Без ограничения / 64 / 128 / 256 / 512 кбит/с / 1 / 2 / 4 / 8 / 16 Мбит/с`.
  Кнопка **Применить** отправляет ровно один `set_limit` числом.
- Точные ошибки в UI (нет интерфейса / нет `tc-full` / нет HTB / нет u32 /
  общая ошибка tc), а не молчаливый отказ.
- Состояние переживает reboot (init-скрипт переприменяет `tc`), а конфиг
  лимитов объявлен conffile и не затирается при обновлении пакета.

## Совместимость

| OpenWrt | Статус | Примечание |
|---|---|---|
| **24.10.x** | ✅ **проверено вживую** | Полный on-device прогон на Cudy WBR3000UAX, LuCI 25.292 |
| **23.05** | ⚠️ ожидается PASS (анализ, не реальный тест) | идентичный маппинг типов аргументов rpcd/ucode |
| **25.x** | ⚠️ ожидается PASS (анализ, не реальный тест) | rpcd master == 25.x, стабильные LuCI JS API |

Модуль использует только стабильные API (`uci`, `fs`, `ubus`, `nft`, `tc`); ни
одного версие-специфичного вызова. Ячейки 23.05/25.x — честный анализ, а не
заявка о реальном тесте.

## Зависимости

Обязательные (в `Depends` пакета):

- `libc`, `rpcd-mod-ucode`, `ucode-mod-fs`, `conntrack`

Для ограничения скорости дополнительно (опционально, graceful degradation):

- `tc-full` (или `tc-tiny`) + `kmod-sched-core` (~270 КБ). Без них блокировка
  работает, а выбор скорости возвращает точную ошибку `tc_missing`.

## Установка

Одна команда (загружает пакет на роутер, ставит и перезапускает сервисы):

```sh
scp luci-app-lan-traffic-guard_1.0.0-1_all.ipk root@192.168.2.1:/tmp/ \
  && ssh root@192.168.2.1 'opkg install /tmp/luci-app-lan-traffic-guard_1.0.0-1_all.ipk \
  && /etc/init.d/rpcd restart && /etc/init.d/uhttpd restart'
```

Для ограничения скорости дополнительно:

```sh
ssh root@192.168.2.1 'opkg update && opkg install tc-full kmod-sched-core'
```

## Удаление

Одна команда — `prerm` вызовет `lan-device-guard uninstall` и удалит **только
собственные** правила firewall (`lan_device_guard_*`), таблицу
`inet lan_traffic_guard` и свой HTB-qdisc, не трогая чужие правила, Tachyon и
SQM:

```sh
ssh root@192.168.2.1 'opkg remove luci-app-lan-traffic-guard'
```

## Rollback

1. **На устройство**: `unblock` + `set_limit 0` восстанавливают клиента.
2. **Пакет**: `opkg remove luci-app-lan-traffic-guard` (см. выше) — чистит только своё.
3. **Ручной (belt-and-suspenders)**:

   ```sh
   /usr/libexec/lan-device-guard uninstall
   opkg remove luci-app-lan-traffic-guard
   ```

## Сборка

Скрипт `build.py` собирает ipk и русский перевод `.lmo` без OpenWrt SDK:

```sh
python build.py
```

Либо в дереве OpenWrt (feed `luci`), `applications/luci-app-lan-traffic-guard`:

```sh
make package/luci-app-lan-traffic-guard/compile V=s
```

Пакет — `Architecture: all` (только скрипты, без бинарных файлов).

## SHA-256 пакета

```
8527e9a33f4f6f826bbc0f0ac2b2496405a941740e8ae1f98fbe040832e012a7  luci-app-lan-traffic-guard_1.0.0-1_all.ipk
```

## Структура

```text
Makefile
build.py                                                          # сборка ipk + .lmo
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
  до подстановки; пользовательские строки либо отклоняются, либо приводятся к
  безопасному виду (MAC/IP/число).
- Backend не выполняет произвольные команды из браузера — только жёстко заданные
  команды с валидированными аргументами. Нет `eval`/`system()`/неэкранированных
  данных в позиции команды.
- Удаляются только правила с префиксом `lan_device_guard_`.

## License

GPL-2.0-or-later.
