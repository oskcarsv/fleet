#!/usr/bin/env bash
set -euo pipefail

HTTPS_PORT="${FLEET_HTTPS_PORT:-8443}"
FLEET_PORT="${FLEET_PORT:-4848}"
TARGET_URL="http://127.0.0.1:${FLEET_PORT}"
APP_TAILSCALE="/Applications/Tailscale.app/Contents/MacOS/Tailscale"

usage() {
  cat <<EOF
Usage: $(basename "$0") <enable|disable|status>

Configure tailnet-only HTTPS access to Fleet via Tailscale Serve.
Defaults: FLEET_HTTPS_PORT=${HTTPS_PORT} -> ${TARGET_URL}
EOF
}

validate_port() {
  local label="$1"
  local value="$2"
  case "${value}" in
    ''|*[!0-9]*)
      echo "Error: ${label} must be a numeric port between 1 and 65535 (got '${value}')." >&2
      exit 1
      ;;
  esac
  if [ "${value}" -lt 1 ] || [ "${value}" -gt 65535 ]; then
    echo "Error: ${label} must be between 1 and 65535 (got '${value}')." >&2
    exit 1
  fi
}

resolve_tailscale() {
  local ts_bin="${FLEET_TAILSCALE_BIN:-}"
  if [ -n "${ts_bin}" ] && [ -x "${ts_bin}" ]; then
    printf '%s\n' "${ts_bin}"
    return 0
  fi
  ts_bin="$(command -v tailscale || true)"
  if [ -n "${ts_bin}" ] && [ -x "${ts_bin}" ]; then
    printf '%s\n' "${ts_bin}"
    return 0
  fi
  if [ -x "${APP_TAILSCALE}" ]; then
    printf '%s\n' "${APP_TAILSCALE}"
    return 0
  fi
  echo "Error: tailscale CLI not found in PATH or ${APP_TAILSCALE}." >&2
  exit 1
}

resolve_node() {
  local node_bin="${FLEET_NODE_BIN:-}"
  if [ -z "${node_bin}" ]; then
    node_bin="$(command -v node || true)"
  fi
  if [ -z "${node_bin}" ] || [ ! -x "${node_bin}" ]; then
    echo "Error: Node.js binary not found (needed to parse tailscale JSON safely)." >&2
    exit 1
  fi
  printf '%s\n' "${node_bin}"
}

inspect_serve_port() {
  local node_bin="$1"
  local serve_json="$2"
  local https_port="$3"
  local expected_port="$4"

  printf '%s' "${serve_json}" | "${node_bin}" -e '
    const fs = require("node:fs");
    const [httpsPort, fleetPort] = process.argv.slice(1);
    const raw = fs.readFileSync(0, "utf8").trim();
    const cfg = raw ? JSON.parse(raw) : {};
    const expectedTargets = new Set([
      `http://127.0.0.1:${fleetPort}`,
      `http://localhost:${fleetPort}`,
    ]);

    const normalizeProxy = (p) => (typeof p === "string" ? p.replace(/\/+$/, "") : "");

    const conflicts = [];
    let matchedFleet = false;

    const inspectConfig = (section, prefix) => {
      if (!section || typeof section !== "object") return;
      let sawMatchingWeb = false;
      const tcpEntry = section.TCP && section.TCP[httpsPort];
      if (tcpEntry && typeof tcpEntry === "object") {
        if (tcpEntry.TCPForward) {
          conflicts.push(`${prefix}TCP:${httpsPort} -> ${tcpEntry.TCPForward}`);
        } else if (tcpEntry.HTTP) {
          conflicts.push(`${prefix}HTTP:${httpsPort}`);
        } else if (!tcpEntry.HTTPS) {
          conflicts.push(`${prefix}TCP:${httpsPort} (non-HTTPS handler)`);
        }
      }

      if (section.Web && typeof section.Web === "object") {
        for (const [hostPort, webCfg] of Object.entries(section.Web)) {
          if (!hostPort.endsWith(`:${httpsPort}`)) continue;
          sawMatchingWeb = true;
          const handlers = webCfg && typeof webCfg === "object" ? webCfg.Handlers : null;
          if (!handlers || typeof handlers !== "object") {
            conflicts.push(`${prefix}${hostPort} (unknown web config)`);
            continue;
          }
          const entries = Object.entries(handlers);
          if (entries.length === 0) {
            conflicts.push(`${prefix}${hostPort} (empty handlers)`);
            continue;
          }
          for (const [mountPath, handler] of entries) {
            const proxy = handler && typeof handler === "object" ? normalizeProxy(handler.Proxy) : "";
            if (mountPath === "/" && expectedTargets.has(proxy)) {
              matchedFleet = true;
            } else {
              const desc = proxy || JSON.stringify(handler);
              conflicts.push(`${prefix}${hostPort}${mountPath} -> ${desc}`);
            }
          }
        }
      }

      if (tcpEntry && tcpEntry.HTTPS && !sawMatchingWeb) {
        conflicts.push(`${prefix}HTTPS:${httpsPort} (active listener without matching Fleet handler)`);
      }

      if (section.AllowFunnel && typeof section.AllowFunnel === "object") {
        for (const [hostPort, allowed] of Object.entries(section.AllowFunnel)) {
          if (allowed === true && hostPort.endsWith(`:${httpsPort}`)) {
            conflicts.push(`${prefix}${hostPort} (public internet access enabled)`);
          }
        }
      }
    };

    inspectConfig(cfg, "");
    if (cfg.Foreground && typeof cfg.Foreground === "object") {
      for (const [sessionId, fgCfg] of Object.entries(cfg.Foreground)) {
        inspectConfig(fgCfg, `foreground(${sessionId}):`);
      }
    }
    if (cfg.Services && typeof cfg.Services === "object") {
      for (const [svcName, svcCfg] of Object.entries(cfg.Services)) {
        inspectConfig(svcCfg, `service(${svcName}):`);
      }
    }

    if (conflicts.length > 0) {
      console.log(`conflict\t${conflicts.join("; ")}`);
    } else if (matchedFleet) {
      console.log("fleet\t");
    } else {
      console.log("free\t");
    }
  ' -- "${https_port}" "${expected_port}"
}

get_self_dns_name() {
  local ts_bin="$1"
  local node_bin="$2"
  "${ts_bin}" status --json | "${node_bin}" -e '
    const fs = require("node:fs");
    const data = JSON.parse(fs.readFileSync(0, "utf8"));
    const dns = typeof data?.Self?.DNSName === "string"
      ? data.Self.DNSName.trim().replace(/\.+$/, "")
      : "";
    process.stdout.write(dns);
  '
}

format_https_url() {
  local dns_name="$1"
  local port="$2"
  if [ -z "${dns_name}" ]; then
    printf ''
  elif [ "${port}" = "443" ]; then
    printf 'https://%s' "${dns_name}"
  else
    printf 'https://%s:%s' "${dns_name}" "${port}"
  fi
}

cmd_enable() {
  local ts_bin node_bin serve_json inspection state detail dns_name url
  ts_bin="$(resolve_tailscale)"
  node_bin="$(resolve_node)"
  serve_json="$("${ts_bin}" serve status --json)"
  inspection="$(inspect_serve_port "${node_bin}" "${serve_json}" "${HTTPS_PORT}" "${FLEET_PORT}")"
  state="${inspection%%	*}"
  detail="${inspection#*	}"

  case "${state}" in
    conflict)
      echo "Error: Tailscale Serve port ${HTTPS_PORT} is already serving another target: ${detail}" >&2
      echo "Refusing to overwrite. Choose another port via FLEET_HTTPS_PORT." >&2
      exit 1
      ;;
    fleet)
      echo "Tailscale Serve is already enabled for Fleet on HTTPS port ${HTTPS_PORT} -> ${TARGET_URL}."
      ;;
    free)
      "${ts_bin}" serve --bg --https="${HTTPS_PORT}" "${TARGET_URL}"
      echo "Enabled Tailscale Serve on HTTPS port ${HTTPS_PORT} -> ${TARGET_URL}."
      ;;
    *)
      echo "Error: unexpected serve inspection state '${state}'." >&2
      exit 1
      ;;
  esac

  dns_name="$(get_self_dns_name "${ts_bin}" "${node_bin}" || true)"
  url="$(format_https_url "${dns_name}" "${HTTPS_PORT}")"
  if [ -n "${url}" ]; then
    echo "Fleet URL: ${url}"
  fi
}

cmd_disable() {
  local ts_bin node_bin serve_json inspection state detail
  ts_bin="$(resolve_tailscale)"
  node_bin="$(resolve_node)"
  serve_json="$("${ts_bin}" serve status --json)"
  inspection="$(inspect_serve_port "${node_bin}" "${serve_json}" "${HTTPS_PORT}" "${FLEET_PORT}")"
  state="${inspection%%	*}"
  detail="${inspection#*	}"

  case "${state}" in
    conflict)
      echo "Error: Tailscale Serve port ${HTTPS_PORT} serves a different target (${detail}); refusing to disable it." >&2
      exit 1
      ;;
    free)
      echo "Tailscale Serve is not configured for Fleet on HTTPS port ${HTTPS_PORT}."
      ;;
    fleet)
      "${ts_bin}" serve --https="${HTTPS_PORT}" off
      echo "Disabled Tailscale Serve for Fleet on HTTPS port ${HTTPS_PORT}."
      ;;
    *)
      echo "Error: unexpected serve inspection state '${state}'." >&2
      exit 1
      ;;
  esac
}

cmd_status() {
  local ts_bin node_bin serve_json inspection state detail dns_name url
  ts_bin="$(resolve_tailscale)"
  node_bin="$(resolve_node)"
  serve_json="$("${ts_bin}" serve status --json)"
  inspection="$(inspect_serve_port "${node_bin}" "${serve_json}" "${HTTPS_PORT}" "${FLEET_PORT}")"
  state="${inspection%%	*}"
  detail="${inspection#*	}"
  dns_name="$(get_self_dns_name "${ts_bin}" "${node_bin}" || true)"
  url="$(format_https_url "${dns_name}" "${HTTPS_PORT}")"

  case "${state}" in
    fleet)
      echo "Fleet HTTPS serve: enabled on port ${HTTPS_PORT} -> ${TARGET_URL}"
      if [ -n "${url}" ]; then
        echo "Fleet URL: ${url}"
      fi
      ;;
    conflict)
      echo "Fleet HTTPS serve: port ${HTTPS_PORT} is occupied by another target (${detail})"
      ;;
    free)
      echo "Fleet HTTPS serve: disabled on port ${HTTPS_PORT}"
      ;;
  esac

  echo ""
  "${ts_bin}" serve status
}

main() {
  validate_port "FLEET_HTTPS_PORT" "${HTTPS_PORT}"
  validate_port "FLEET_PORT" "${FLEET_PORT}"

  if [ "$#" -ne 1 ]; then
    usage >&2
    exit 1
  fi

  case "$1" in
    enable)
      cmd_enable
      ;;
    disable)
      cmd_disable
      ;;
    status)
      cmd_status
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
