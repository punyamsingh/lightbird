#!/bin/bash
# Installs FFmpeg with the packages in ~/ffmpeg-packages, and downloads those that are missing there.
set -e
packages="$HOME/ffmpeg-packages"
mkdir -p "$packages/partial"
install() {
  sudo apt-get install -y --no-install-recommends -o Dir::Cache::archives="$packages" -o APT::Keep-Downloaded-Packages=true ffmpeg
}
install || { sudo apt-get update && install; }
# The cache action runs without root, and needs the packages only.
sudo rm -rf "$packages/partial" "$packages/lock"
sudo chown -R "$USER" "$packages"
