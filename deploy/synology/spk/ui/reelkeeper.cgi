#!/bin/sh
# DSM CGI entry point: runs dsm-bridge.mjs with the DSM-provided Node.js, which
# enforces the administrator session check before forwarding to the launcher.
exec /var/packages/Node.js_v22/target/usr/local/bin/node /var/packages/ReelKeeper/target/app/dsm-bridge.mjs
