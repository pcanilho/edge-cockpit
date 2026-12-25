#!/bin/sh
# After the .deb or .rpm is in place: the rule for the virtual keyboard counts without a restart.
if command -v udevadm > /dev/null; then
  modprobe uinput 2> /dev/null || true
  udevadm control --reload 2> /dev/null || true
  udevadm trigger --sysname-match=uinput 2> /dev/null || true
fi
exit 0
