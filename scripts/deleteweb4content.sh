#!/bin/bash
# Deletes a file from the web4 content of the contract, using near-cli-rs.
# near-cli-rs asks how to sign, or give the signing options after the network.
set -euo pipefail
if [ $# -lt 2 ]; then
    echo "Usage: $0 <contract> <web4 path> [network] [signing options...]" >&2
    exit 1
fi
contract=$1
web4path=$2
network=${3:-mainnet}

near contract call-function as-transaction "$contract" upload_web_content \
    json-args "{\"filename\": \"$web4path\", \"contentbase64\": \"\"}" \
    prepaid-gas '30.0 Tgas' attached-deposit '0 NEAR' sign-as "$contract" network-config "$network" "${@:4}"
