#!/usr/bin/env bash
# devnet :8599 + engine :5751 with the site, for local testing
cd "$(dirname "$0")"; for p in dev/net.pid dev/engine.pid; do [ -f $p ] && kill $(cat $p) 2>/dev/null; done; rm -rf dev; mkdir -p dev
export DATA_DIR="$(cygpath -m "$PWD")/dev/data"
# the test always starts at night, six hours before the next bell, whatever time it really is
export OFFSET=${OFFSET:-$(node -e "import('../engine/chain.mjs').then(c=>{const t=Math.floor(Date.now()/1000);console.log(c.nextOpen(t)-21600-t);process.exit()})")}
W="$(cygpath -m "$PWD")"; OUT="$W/dev" node devnet.cjs > dev/net.log 2>&1 & echo $! > dev/net.pid
for i in $(seq 40); do grep -q ready dev/net.log && break; sleep .5; done
node -e "const j=require('./dev/env.json');require('fs').writeFileSync('./dev/env.sh',Object.entries(j.env).map(([k,v])=>'export '+k+'='+JSON.stringify(v)).join('\n'))"; . dev/env.sh
export MSYS_NO_PATHCONV=1 SOURCIFY= RPC=http://127.0.0.1:8599 OWNER_PATH=/owner-00000000000000000000 SITE_STATIC="$W/../site" KEEPER_EVERY=${KEEPER_EVERY:-99999999}
mkdir -p dev/site; cp -r ../site/. dev/site/; export SITE_DIR="$W/dev/site"
DATA_DIR="$W/dev/data" PORT=5751 NOW_OFFSET=${OFFSET:-0} node ../engine/server.mjs > dev/engine.log 2>&1 & echo $! > dev/engine.pid
sleep 2; cat dev/net.log dev/engine.log
