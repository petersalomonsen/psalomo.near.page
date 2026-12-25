#!/bin/bash
# Uploads a file to the web4 content of the contract, using near-cli-rs.
# near-cli-rs asks how to sign, or give the signing options after the network, e.g.
#   scripts/uploadweb4content.sh psalomo.near /play dist/index.html mainnet sign-with-ledger
set -euo pipefail
if [ $# -lt 3 ]; then
    echo "Usage: $0 <contract> <web4 path> <file> [network] [signing options...]" >&2
    exit 1
fi
contract=$1
web4path=$2
file=$3
network=${4:-mainnet}

# The content can be larger than what fits on a command line
args=$(mktemp)
trap 'rm -f "$args"' EXIT
printf '{"filename": "%s", "contentbase64": "%s"}' "$web4path" "$(base64 < "$file" | tr -d '\n')" > "$args"

near contract call-function as-transaction "$contract" upload_web_content file-args "$args" \
    prepaid-gas '100.0 Tgas' attached-deposit '0 NEAR' sign-as "$contract" network-config "$network" "${@:5}"
