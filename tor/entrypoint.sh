#!/bin/sh
set -e

# 設定は tor/torrc（イメージのビルド時に /etc/tor/torrc へコピー）で管理する
exec tor -f /etc/tor/torrc
