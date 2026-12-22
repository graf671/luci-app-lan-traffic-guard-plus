# LAN Traffic Guard Plus for OpenWrt

Форк [LAN Traffic Guard](https://github.com/kzolotarev95/luci-app-lan-traffic-guard) автора kzolotarev95. Лицензия GPL-2.0-or-later; исходный механизм блокировки и tc/HTB сохранён.

## Скачать 1.1.0-r2

- [APK — OpenWrt 25.12 и новее (apk)](https://github.com/graf671/luci-app-lan-traffic-guard-plus/raw/e9bf9972bcc8c26f2032cf53ac65b5085449ea74/luci-app-lan-traffic-guard-1.1.0-r2.apk) · [SHA256](https://github.com/graf671/luci-app-lan-traffic-guard-plus/blob/e9bf9972bcc8c26f2032cf53ac65b5085449ea74/SHA256SUMS.apk)
- [IPK — OpenWrt с opkg](https://github.com/graf671/luci-app-lan-traffic-guard-plus/raw/e9bf9972bcc8c26f2032cf53ac65b5085449ea74/luci-app-lan-traffic-guard_1.1.0-2_all.ipk) · [SHA256](https://github.com/graf671/luci-app-lan-traffic-guard-plus/blob/e9bf9972bcc8c26f2032cf53ac65b5085449ea74/SHA256SUMS)
- [GitHub Releases](https://github.com/graf671/luci-app-lan-traffic-guard-plus/releases)

## Версия 1.1.0-r2 (тестовая)

Добавлены обязательные зависимости tc-full и kmod-sched-core: исправлена неполная установка, обнаруженная на OpenWrt 25.12.6.

- Исправлена установка значения native select: заданный лимит устанавливается через DOM value, а не boolean-атрибуты. Нестандартные значения не округляются до пресета.
- Под полем выбора всегда виден **заданный** лимит, отдельно от ещё не применённого выбора.
- В строке каждого клиента: получено (RX), отправлено (TX), сброс обоих счётчиков. Обновление каждые 5 секунд. Нет графиков, общей суммы или текущей скорости.
- Учёт IPv4 в отдельной таблице nftables `inet lan_guard_accounting`: LAN-вход до TPROXY, но после существующей блокировки; LAN-выход в postrouting, включая локально сгенерированные ответы прокси. TX по MAC, RX по IPv4, сопоставленному с MAC по DHCP/ARP. Поддержка новых клиентов каждые 10 секунд через procd; счётчики именованные, переживают смену правил, но не перезагрузку или удаление таблицы.
- Статистика не записывается во flash. Настройки UCI, существующие блокировки и download-лимиты сохраняются как раньше.
- Учёт включает IP-заголовки и локальный обмен с роутером, не является точным измерением интернет-тарификации. RX считается до финального tc, поэтому может включать пакеты, отброшенные позднее. Мостовой LAN-LAN трафик, IPv6 и потоки, обходящие hooks через flow/hardware offload, не учитываются полностью. Новые устройства могут иметь задержку появления; при недоступности счётчиков показывается «—», а не ноль.
- Архитектурно совместимо с TPROXY (Mihomo/SingBoxPlus): не меняет чужие nft-таблицы, марки, маршруты, DNS, qdisc. Реальный прогон с этими прокси и nft/ucode на OpenWrt ещё требуется.

## Сборка и установка

```sh
python3 build.py
sha256sum luci-app-lan-traffic-guard_1.1.0-2_all.ipk > SHA256SUMS
node --test tests/test_slider.js
python3 tests/test_accounting.py
```

Имя пакета оставлено `luci-app-lan-traffic-guard`, чтобы обновлять установленную версию без конфликтов файлов и без удаления конфигурации. IPK для OpenWrt с opkg; нативный APK v3 для OpenWrt 25.12 с apk. Оба пакета архитектурно независимы. APK собран GitHub Actions с apk-tools 3; он не подписан официальным ключом OpenWrt. Перед обновлением сохраните `/etc/config/lan_device_guard` и `/etc/config/firewall`. Установка только после проверки и согласия администратора.

Скачайте соответствующий пакет из репозитория и проверьте SHA256SUMS (IPK) или SHA256SUMS.apk (APK). Для APK: `apk add --allow-untrusted ./luci-app-lan-traffic-guard-1.1.0-r2.apk` после проверки контрольной суммы. Для IPK: opkg install. Скрипт install.sh автоматически выбирает apk/opkg, проверяет SHA256 и делает резервную копию UCI и firewall. Не удаляйте старый пакет перед обновлением. После обновления обновите LuCI с Ctrl+F5.

## Проверка на тестовом роутере

См. [tests/ACCOUNTING.md](tests/ACCOUNTING.md). Тесты на хосте не заменяют реальный тест nftables и TPROXY.


## Источник

Исходная документация и история проекта: https://github.com/kzolotarev95/luci-app-lan-traffic-guard.
