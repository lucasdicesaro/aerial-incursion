#!/bin/sh
# Five checks, four at a time, the whole lot in a few seconds. loads.js first because it is the one that
# earns its place every time: it catches anything that throws at startup, which node --check cannot see.
cd "$(dirname "$0")"
node loads.js || echo "FAIL loads"
ls view-pivot.js view-pitch.js paint-order.js controls.js | xargs -P 4 -I{} sh -c 'node {} >/dev/null 2>&1 && echo "ok   {}" || echo "FAIL {}"'
