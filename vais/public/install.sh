#!/usr/bin/env bash
# ApeX Desktop – Linux-Installer (ein Befehl):
#   curl -fsSL __ORIGIN__/install.sh | bash
# Entfernen:
#   curl -fsSL __ORIGIN__/install.sh | bash -s -- --uninstall
# Optionen: --appimage (statt .deb), --uninstall, --help
# Nur für apt (.deb bzw. Bibliotheken) fragt sudo nach deinem Passwort.
set -euo pipefail

main() {
  ORIGIN="${APEX_ORIGIN:-__ORIGIN__}"
  PIN_TAG="__TAG__"
  PIN_VERSION="__VERSION__"
  REPO_DL="https://github.com/vertex-vais/vais/releases/download"
  LOCAL_DIR="${APEX_LOCAL_DIR:-}"            # nur für Tests: fertige Dateien aus einem Ordner nehmen
  FORCE_APPIMAGE="${APEX_APPIMAGE:-0}"
  MODE="install"
  for arg in "$@"; do
    case "$arg" in
      --uninstall) MODE="uninstall" ;;
      --appimage) FORCE_APPIMAGE=1 ;;
      -h|--help) usage; return 0 ;;
      *) fail "Unbekannte Option: $arg (siehe --help)" ;;
    esac
  done

  BIN_DIR="$HOME/.local/bin"
  APP_DIR="$HOME/.local/share/apex"
  DESKTOP_DIR="$HOME/.local/share/applications"
  ICON_DIR="$HOME/.local/share/icons/hicolor/512x512/apps"

  SUDO=""
  if [ "$(id -u)" -ne 0 ]; then
    if command -v sudo >/dev/null 2>&1; then SUDO="sudo"; else SUDO="__none__"; fi
  fi

  if [ "$MODE" = "uninstall" ]; then uninstall; return 0; fi

  say "🦍 ApeX Desktop wird installiert …"
  detect_arch
  say "🖥️  Gerät: $ARCH_LABEL"

  TMP="$(mktemp -d)"
  chmod 755 "$TMP"
  trap 'rm -rf "$TMP"' EXIT

  if has_apt && [ "$FORCE_APPIMAGE" != "1" ]; then
    install_deb
  else
    install_appimage
  fi

  say ""
  say "🎉 Fertig! ApeX Desktop ist installiert."
  say "▶️  Starten: im Startmenü 'ApeX' suchen oder im Terminal:  apex"
  case ":$PATH:" in
    *":$BIN_DIR:"*) ;;
    *) say "ℹ️  Falls 'apex' nicht gefunden wird: einmal ab- und wieder anmelden oder  $BIN_DIR/apex  starten." ;;
  esac
  say "🔗 Danach in ApeX: ApeX Bot → PC verbinden (Code oder QR-Code)."
  say "🧹 Entfernen:  curl -fsSL $ORIGIN/install.sh | bash -s -- --uninstall"
}

usage() {
  cat <<USAGE
ApeX Desktop – Linux-Installer
  Installieren:  curl -fsSL $ORIGIN/install.sh | bash
  Als AppImage:  curl -fsSL $ORIGIN/install.sh | bash -s -- --appimage
  Entfernen:     curl -fsSL $ORIGIN/install.sh | bash -s -- --uninstall
USAGE
}

say() { printf '%s\n' "$*"; }
warn() { printf '⚠️  %s\n' "$*" >&2; }
fail() { printf '❌ %s\n' "$*" >&2; exit 1; }

detect_arch() {
  local m dpkg_arch="" bits
  m="$(uname -m)"
  if command -v dpkg >/dev/null 2>&1; then dpkg_arch="$(dpkg --print-architecture 2>/dev/null || true)"; fi
  bits="$(getconf LONG_BIT 2>/dev/null || echo 64)"
  case "$m" in
    x86_64|amd64) ARCH="x64"; ARCH_LABEL="64-Bit PC (x86_64)" ;;
    aarch64|arm64) ARCH="arm64"; ARCH_LABEL="64-Bit ARM (arm64, z. B. Raspberry Pi)" ;;
    armv7l|armv6l|armhf|arm*) need_64bit ;;
    *) fail "Dieser Computertyp ($m) wird nicht unterstützt. ApeX gibt es für x86_64 und 64-Bit-ARM (aarch64)." ;;
  esac
  if [ "$ARCH" = "arm64" ] && { [ "$bits" = "32" ] || [ "$dpkg_arch" = "armhf" ]; }; then need_64bit; fi
  if [ "$ARCH" = "x64" ] && [ "$dpkg_arch" != "" ] && [ "$dpkg_arch" != "amd64" ]; then
    fail "Dein System ist als '$dpkg_arch' eingerichtet, ApeX braucht ein 64-Bit-System (amd64 oder arm64)."
  fi
}

need_64bit() {
  fail "ApeX braucht ein 64-Bit-System. Du hast ein 32-Bit-System (armv7l/armhf). Auf dem Raspberry Pi: 'Raspberry Pi OS (64-bit)' mit dem Raspberry Pi Imager installieren (Pi 3, 4, 5 und Zero 2 W gehen)."
}

# true, wenn das Paket wirklich installiert ist (nicht nur Konfig-Reste)
dpkg_installed() { [ "$(dpkg-query -W -f='${db:Status-Status}' "$1" 2>/dev/null)" = installed ]; }
has_apt() { command -v apt-get >/dev/null 2>&1 && command -v dpkg >/dev/null 2>&1; }

run_root() {
  if [ "$SUDO" = "__none__" ]; then
    fail "Dafür braucht der Installer Administrator-Rechte, aber 'sudo' fehlt. Starte ihn als root (z. B. mit  su -  ) oder installiere sudo."
  fi
  if [ -n "$SUDO" ]; then
    say "🔐 Administrator-Rechte nötig – gib bei Nachfrage dein Passwort ein."
    $SUDO "$@" </dev/null
  else
    "$@" </dev/null
  fi
}

download() { # $1 = URL, $2 = Zieldatei
  if command -v curl >/dev/null 2>&1; then
    curl -fL --retry 3 --retry-delay 2 --connect-timeout 20 --progress-bar -o "$2" "$1"
  elif command -v wget >/dev/null 2>&1; then
    wget -q --show-progress -O "$2" "$1"
  else
    fail "Weder 'curl' noch 'wget' gefunden. Bitte curl installieren (sudo apt install curl)."
  fi
}

http_get() {
  if command -v curl >/dev/null 2>&1; then curl -fsSL --max-time 15 "$1"
  elif command -v wget >/dev/null 2>&1; then wget -qO- --timeout=15 "$1"
  else return 1; fi
}

# Neueste Datei vom ApeX-Server holen; ohne Antwort die fest eingebaute Version nehmen.
resolve_url() { # $1 = deb | AppImage
  local key url=""
  case "$ARCH/$1" in
    x64/deb) key="linuxDeb" ;;
    x64/AppImage) key="linux" ;;
    arm64/deb) key="linuxDebArm64" ;;
    arm64/AppImage) key="linuxArm64" ;;
    *) fail "Interner Fehler: $ARCH/$1" ;;
  esac
  url="$(http_get "$ORIGIN/api/desktop/downloads" 2>/dev/null | tr -d '\n' | grep -o "\"$key\":{[^}]*}" | grep -o '"url":"[^"]*"' | head -n1 | cut -d'"' -f4 || true)"
  case "$url" in
    "$REPO_DL"/*) ;;
    *) url="$REPO_DL/$PIN_TAG/ApeX-$PIN_VERSION-linux-$ARCH.$1" ;;
  esac
  printf '%s' "$url"
}

fetch_package() { # $1 = deb | AppImage → setzt PKG_FILE
  local ext="$1" url name found=""
  if [ -n "$LOCAL_DIR" ]; then
    found="$(find "$LOCAL_DIR" -maxdepth 1 -name "ApeX-*-linux-$ARCH.$ext" | sort | tail -n1)"
    [ -n "$found" ] || fail "Testordner $LOCAL_DIR enthält keine ApeX-*-linux-$ARCH.$ext"
    cp "$found" "$TMP/"
    PKG_FILE="$TMP/$(basename "$found")"
    say "📦 Lokale Datei: $(basename "$found")"
    return 0
  fi
  url="$(resolve_url "$ext")"
  name="$(basename "$url")"
  say "⬇️  Lade $name …"
  download "$url" "$TMP/$name" || fail "Download fehlgeschlagen: $url (Internet prüfen und später nochmal versuchen)."
  [ -s "$TMP/$name" ] || fail "Die heruntergeladene Datei ist leer."
  PKG_FILE="$TMP/$name"
}

install_deb() {
  say "📦 Debian/Ubuntu/Raspberry Pi OS erkannt – installiere das .deb-Paket."
  fetch_package deb
  run_root env DEBIAN_FRONTEND=noninteractive apt-get update -qq || warn "apt-get update hat Fehler gemeldet – ich versuche es trotzdem."
  say "⚙️  Installiere ApeX (inkl. benötigter Bibliotheken) …"
  apt_runtime_libs
  run_root env DEBIAN_FRONTEND=noninteractive apt-get install -y "$PKG_FILE"
  write_launcher "/usr/bin/apex" "deb"
  write_desktop_entry "apex"
}

# Bibliotheken, die Electron braucht und die auf schlanken Systemen oft fehlen.
# Es werden nur Pakete genommen, die es auf diesem System gibt (Namen unterscheiden sich je nach Version).
apt_runtime_libs() {
  local want="$*" list=() pkg
  for pkg in libgbm1 libdrm2 libxkbcommon0 libxcomposite1 libxdamage1 libxrandr2 libx11-xcb1 libgtk-3-0 libnss3 libxss1 libxtst6 libatspi2.0-0 libsecret-1-0 libnotify4 xdg-utils $want; do
    if apt-cache show "$pkg" >/dev/null 2>&1; then list+=("$pkg"); fi
  done
  if apt-cache show libasound2t64 >/dev/null 2>&1; then list+=(libasound2t64); elif apt-cache show libasound2 >/dev/null 2>&1; then list+=(libasound2); fi
  if [ "${#list[@]}" -gt 0 ]; then
    run_root env DEBIAN_FRONTEND=noninteractive apt-get install -y "${list[@]}" || warn "Einige Bibliotheken konnten nicht installiert werden – ich versuche es trotzdem."
  fi
}

install_appimage_deps() {
  has_apt || return 0
  say "⚙️  Installiere Bibliotheken für das AppImage (libfuse2 u. a.) …"
  run_root env DEBIAN_FRONTEND=noninteractive apt-get update -qq || true
  if apt-cache show libfuse2t64 >/dev/null 2>&1; then apt_runtime_libs libfuse2t64 zlib1g-dev; else apt_runtime_libs libfuse2 zlib1g-dev; fi
}

install_appimage() {
  say "📦 Installiere das AppImage nach $APP_DIR (ohne Root)."
  install_appimage_deps
  if ! has_apt && ! { command -v ldconfig >/dev/null 2>&1 && ldconfig -p 2>/dev/null | grep -q 'libfuse.so.2'; }; then
    say "ℹ️  libfuse2 fehlt – kein Problem, ApeX startet dann ohne FUSE (etwas langsamer). Optional: dnf install fuse-libs  /  pacman -S fuse2"
  fi
  fetch_package AppImage
  mkdir -p "$APP_DIR" "$BIN_DIR" "$DESKTOP_DIR" "$ICON_DIR"
  chmod +x "$PKG_FILE"
  mv -f "$PKG_FILE" "$APP_DIR/ApeX.AppImage"
  if [ -z "$LOCAL_DIR" ] && http_get "$ORIGIN/icons/apex-512-v3.png" >"$TMP/icon.png" 2>/dev/null && [ -s "$TMP/icon.png" ]; then
    mv -f "$TMP/icon.png" "$ICON_DIR/apex.png"
  fi
  write_launcher "$BIN_DIR/apex" "appimage" "$APP_DIR/ApeX.AppImage"
  write_desktop_entry "$ICON_DIR/apex.png"
}

# Kleines Startskript: schaltet --no-sandbox nur an, wenn das System keine Sandbox erlaubt
# (z. B. Raspberry Pi OS ohne Benutzer-Namensräume), und startet das AppImage notfalls ohne FUSE.
write_launcher() { # $1 = Zieldatei, $2 = deb | appimage, $3 = Programm (AppImage)
  local target="$1" kind="$2" app="${3:-/opt/ApeX/apex}" out="$TMP/apex-launcher"
  {
    printf '#!/bin/sh\n# ApeX-Starter – von install.sh angelegt\nKIND=%s\nAPP=%s\n' "'$kind'" "'$app'"
    cat <<'LAUNCHER'
# .deb liegt je nach Version unter /opt/ApeX oder /opt/ApeX Bot
if [ "$KIND" = deb ]; then
  for d in "/opt/ApeX Bot" /opt/ApeX; do
    if [ -x "$d/apex" ]; then APP="$d/apex"; break; fi
  done
fi
sandbox_ok() {
  if [ "$KIND" = deb ] && [ -u "$(dirname "$APP")/chrome-sandbox" ]; then return 0; fi
  if [ -r /proc/sys/kernel/apparmor_restrict_unprivileged_userns ] && [ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null)" = 1 ]; then
    [ "$KIND" = deb ] && [ -e /etc/apparmor.d/apex ] && return 0
    return 1
  fi
  if [ -r /proc/sys/kernel/unprivileged_userns_clone ] && [ "$(cat /proc/sys/kernel/unprivileged_userns_clone 2>/dev/null)" = 0 ]; then return 1; fi
  if command -v unshare >/dev/null 2>&1; then unshare --user true >/dev/null 2>&1 || return 1; fi
  return 0
}
have_fuse() {
  [ -c /dev/fuse ] && command -v fusermount >/dev/null 2>&1 && command -v ldconfig >/dev/null 2>&1 && ldconfig -p 2>/dev/null | grep -q 'libfuse.so.2'
}
if [ "${APEX_NO_SANDBOX:-0}" = 1 ] || ! sandbox_ok; then set -- --no-sandbox "$@"; fi
if [ "$KIND" = appimage ] && ! have_fuse; then export APPIMAGE_EXTRACT_AND_RUN=1; fi
exec "$APP" "$@"
LAUNCHER
  } >"$out"
  chmod 755 "$out"
  if [ "$kind" = "deb" ]; then
    # Nutzer-Starter (überschreibt nichts im System): ~/.local/bin/apex
    mkdir -p "$BIN_DIR"
    mv -f "$out" "$BIN_DIR/apex"
  else
    mv -f "$out" "$target"
  fi
}

write_desktop_entry() { # $1 = Icon (Name oder Pfad)
  mkdir -p "$DESKTOP_DIR"
  cat >"$DESKTOP_DIR/ApeX.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=ApeX
Comment=Du schreibst vom Handy, ApeX arbeitet auf dem PC
Exec="$BIN_DIR/apex" %U
Icon=$1
Terminal=false
Categories=Utility;
StartupWMClass=ApeX
DESKTOP
  chmod 644 "$DESKTOP_DIR/ApeX.desktop"
  if command -v update-desktop-database >/dev/null 2>&1; then update-desktop-database "$DESKTOP_DIR" >/dev/null 2>&1 || true; fi
}

uninstall() {
  say "🧹 ApeX Desktop wird entfernt …"
  if has_apt && dpkg_installed apex; then
    run_root env DEBIAN_FRONTEND=noninteractive apt-get remove -y apex
  fi
  rm -rf "$APP_DIR"
  rm -f "$BIN_DIR/apex" "$DESKTOP_DIR/ApeX.desktop" "$ICON_DIR/apex.png"
  if command -v update-desktop-database >/dev/null 2>&1; then update-desktop-database "$DESKTOP_DIR" >/dev/null 2>&1 || true; fi
  say "✅ Entfernt. Deine Einstellungen liegen noch in ~/.config/ApeX – bei Bedarf löschen:  rm -rf ~/.config/ApeX"
  say "   Den PC in ApeX unter ApeX Bot → PC trennen."
}

main "$@"
