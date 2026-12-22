#
# Copyright (C) 2024 lan-traffic-guard authors
#
# This is free software, licensed under the GNU General Public License v2.
# See /LICENSE for more information.
#

include $(TOPDIR)/rules.mk

LUCI_TITLE:=LAN Traffic Guard Plus (limits and RX/TX counters)
LUCI_PKGARCH:=all
LUCI_DEPENDS:=+rpcd-mod-ucode +ucode-mod-fs +conntrack +nftables-json +tc-full +kmod-sched-core

include ../../luci.mk

# call BuildPackage - OpenWrt buildroot signature
