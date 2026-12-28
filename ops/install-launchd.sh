#!/usr/bin/env bash
set -euo pipefail

LABEL="com.fleet.dashboard"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
TEMPLATE_PLIST="${SCRIPT_DIR}/com.fleet.dashboard.plist"
LAUNCH_AGENTS_DIR="${HOME}/Library/LaunchAgents"
PLIST_DEST="${LAUNCH_AGENTS_DIR}/${LABEL}.plist"
LOG_DIR="${HOME}/Library/Logs/fleet"
USER_UID="$(id -u)"
DOMAIN="gui/${USER_UID}"
SERVICE="${DOMAIN}/${LABEL}"

usage() {
  cat <<EOF
Usage: $(basename "$0") <install|uninstall|status|restart>

Manage the Fleet macOS user LaunchAgent (${LABEL}).
FLEET_* settings that are set during install are stored in the LaunchAgent.
EOF
}

require_non_root() {
  if [ "${USER_UID}" -eq 0 ]; then
    echo "Error: do not run this script as root. LaunchAgents run under your user session." >&2
    exit 1
  fi
}

resolve_node() {
  local node_bin="${FLEET_NODE_BIN:-}"
  if [ -z "${node_bin}" ]; then
    node_bin="$(command -v node || true)"
  fi
  if [ -z "${node_bin}" ] || [ ! -x "${node_bin}" ]; then
    echo "Error: Node.js binary not found. Install Node.js 26+ or set FLEET_NODE_BIN." >&2
    exit 1
  fi

  local major
  major="$("${node_bin}" -p 'Number(process.versions.node.split(".")[0])' 2>/dev/null || echo "0")"
  case "${major}" in
    ''|*[!0-9]*)
      echo "Error: unable to determine Node.js version from ${node_bin}." >&2
      exit 1
      ;;
  esac
  if [ "${major}" -lt 26 ]; then
    echo "Error: Node.js >= 26 is required (found v${major} at ${node_bin})." >&2
    exit 1
  fi

  printf '%s\n' "${node_bin}"
}

compute_path_prefix() {
  local node_dir="$1"
  case "${node_dir}" in
    /opt/homebrew/bin|/usr/local/bin|/usr/bin|/bin|/usr/sbin|/sbin)
      printf ''
      ;;
    *)
      printf '%s:' "${node_dir}"
      ;;
  esac
}

is_loaded() {
  launchctl print "${SERVICE}" >/dev/null 2>&1
}

wait_until_unloaded() {
  local attempts=0
  local max_attempts=50
  while is_loaded; do
    attempts=$((attempts + 1))
    if [ "${attempts}" -ge "${max_attempts}" ]; then
      echo "Error: timed out waiting for ${SERVICE} to unload." >&2
      exit 1
    fi
    sleep 0.1
  done
}

unload_if_loaded() {
  if is_loaded; then
    launchctl bootout "${SERVICE}" 2>/dev/null || launchctl bootout "${DOMAIN}" "${PLIST_DEST}" 2>/dev/null || true
    wait_until_unloaded
  fi
}

render_plist() {
  local node_bin="$1"
  local dest_path="$2"
  local node_dir
  node_dir="$(dirname "${node_bin}")"
  local path_prefix
  path_prefix="$(compute_path_prefix "${node_dir}")"

  "${node_bin}" -e '
    const fs = require("node:fs");
    const [templatePath, outPath, nodeBin, repoDir, logDir, pathPrefix] = process.argv.slice(1);
    const xmlEscape = (value) =>
      value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/\x27/g, "&apos;");
    const rendered = fs
      .readFileSync(templatePath, "utf8")
      .replaceAll("__NODE_BIN__", xmlEscape(nodeBin))
      .replaceAll("__REPO_DIR__", xmlEscape(repoDir))
      .replaceAll("__LOG_DIR__", xmlEscape(logDir))
      .replaceAll("__PATH_PREFIX__", xmlEscape(pathPrefix));
    fs.writeFileSync(outPath, rendered, { mode: 0o644 });
  ' -- "${TEMPLATE_PLIST}" "${dest_path}" "${node_bin}" "${REPO_DIR}" "${LOG_DIR}" "${path_prefix}"
}

# A LaunchAgent does not see the shell's environment, so store the settings.
copy_settings() {
  local plist="$1"
  local name
  for name in FLEET_PORT FLEET_HOST FLEET_FILES_ROOT FLEET_AIR_SSH_USER FLEET_AIR_MAC FLEET_CONFIG FLEET_T3_HOME FLEET_T3_URL; do
    if [ -n "${!name:-}" ]; then
      plutil -replace "EnvironmentVariables.${name}" -string "${!name}" "${plist}"
    fi
  done
}

cmd_install() {
  require_non_root

  if [ ! -f "${TEMPLATE_PLIST}" ]; then
    echo "Error: template plist missing at ${TEMPLATE_PLIST}." >&2
    exit 1
  fi

  local node_bin
  node_bin="$(resolve_node)"

  if [ ! -d "${REPO_DIR}/client/dist" ] || [ ! -f "${REPO_DIR}/client/dist/index.html" ]; then
    echo "Error: ${REPO_DIR}/client/dist is missing. Run 'npm run build' first." >&2
    exit 1
  fi

  mkdir -p "${LAUNCH_AGENTS_DIR}" "${LOG_DIR}"

  local tmp_plist
  tmp_plist="$(mktemp "${LAUNCH_AGENTS_DIR}/.${LABEL}.plist.XXXXXX")"
  trap 'rm -f "${tmp_plist}"' EXIT

  render_plist "${node_bin}" "${tmp_plist}"
  copy_settings "${tmp_plist}"
  plutil -lint "${tmp_plist}" >/dev/null
  chmod 644 "${tmp_plist}"

  unload_if_loaded

  mv -f "${tmp_plist}" "${PLIST_DEST}"
  trap - EXIT
  chmod 644 "${PLIST_DEST}"

  launchctl bootstrap "${DOMAIN}" "${PLIST_DEST}"
  launchctl kickstart -k "${SERVICE}"

  echo "Installed and started ${LABEL}."
  echo "Plist: ${PLIST_DEST}"
  echo "Logs:  ${LOG_DIR}/fleet.out.log, ${LOG_DIR}/fleet.err.log"
}

cmd_uninstall() {
  require_non_root
  unload_if_loaded
  if [ -f "${PLIST_DEST}" ]; then
    rm -f "${PLIST_DEST}"
    echo "Removed ${PLIST_DEST}."
  else
    echo "${LABEL} is not installed."
  fi
}

cmd_status() {
  require_non_root
  if is_loaded; then
    launchctl print "${SERVICE}"
  else
    echo "${LABEL} is not loaded."
    if [ -f "${PLIST_DEST}" ]; then
      echo "Plist exists at ${PLIST_DEST}."
    fi
    exit 1
  fi
}

cmd_restart() {
  require_non_root
  if ! is_loaded; then
    if [ -f "${PLIST_DEST}" ]; then
      launchctl bootstrap "${DOMAIN}" "${PLIST_DEST}"
    else
      echo "Error: ${LABEL} is not installed. Run '$(basename "$0") install' first." >&2
      exit 1
    fi
  fi
  launchctl kickstart -k "${SERVICE}"
  echo "Restarted ${LABEL}."
}

main() {
  if [ "$#" -ne 1 ]; then
    usage >&2
    exit 1
  fi

  case "$1" in
    install)
      cmd_install
      ;;
    uninstall)
      cmd_uninstall
      ;;
    status)
      cmd_status
      ;;
    restart)
      cmd_restart
      ;;
    -h|--help)
      usage
      ;;
    *)
      usage >&2
      exit 1
      ;;
  esac
}

main "$@"
