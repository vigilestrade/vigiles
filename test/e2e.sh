#!/usr/bin/env bash
# night → trade → morning, in under a minute
cd "$(dirname "$0")"; bash up.sh </dev/null >/dev/null; node e2e.cjs 1 || exit 1
kill $(cat dev/engine.pid); . dev/env.sh; W="$(cygpath -m "$PWD")"
NEXT=$(node -e "fetch('http://127.0.0.1:8599',{method:'POST',body:JSON.stringify({id:1,method:'dev_now'})}).then(r=>r.json()).then(j=>import('../engine/chain.mjs').then(c=>{console.log(c.nextOpen(j.result));process.exit()}))" 2>/dev/null)
OFF=$(( NEXT + 600 - $(date +%s) ))
node -e "const c=(m,p)=>fetch('http://127.0.0.1:8599',{method:'POST',body:JSON.stringify({id:1,method:m,params:p})}).then(r=>r.json()).then(j=>console.log(m,JSON.stringify(j.result||j.error)));(async()=>{await c('dev_offset',[$OFF]);await c('dev_open',[0,$NEXT,124.4,121.752,123])})()"
export MSYS_NO_PATHCONV=1 SOURCIFY= RPC=http://127.0.0.1:8599 OWNER_PATH=/owner-00000000000000000000 SITE_STATIC="$W/../site" SITE_DIR="$W/dev/site" KEEPER_EVERY=3000 DATA_DIR="$W/dev/data" PORT=5751 NOW_OFFSET=$OFF
node ../engine/server.mjs > dev/engine2.log 2>&1 & echo $! > dev/engine.pid; sleep 2; node e2e.cjs 2; tail -5 dev/engine2.log
