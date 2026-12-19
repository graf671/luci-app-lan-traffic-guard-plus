local i18n = require "luci.i18n"
print("lang=" .. tostring(i18n.setlanguage("ru")))
print("LAN Device Guard -> " .. i18n.translate("LAN Device Guard"))
print("Block -> " .. i18n.translate("Block"))
print("Unblock -> " .. i18n.translate("Unblock"))
print("Rate limit -> " .. i18n.translate("Rate limit"))
print("Allowed -> " .. i18n.translate("Allowed"))
print("Dropped packets -> " .. i18n.translate("Dropped packets"))
