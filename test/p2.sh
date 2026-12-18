cd "$(dirname "$0")"; . dev/env.sh; W="$(cygpath -m "$PWD")"; mkdir -p dev/d2
MSYS_NO_PATHCONV=1 SOURCIFY= RPC=http://127.0.0.1:8599 OWNER_PATH=/owner-00000000000000000000 DATA_DIR="$W/dev/d2" SITE_DIR="" KEEPER_EVERY=99999999 FOLLOW_EVERY=1000 PORT=5752 timeout 60 node ../engine/server.mjs > dev/e2.log 2>&1 & sleep 2; timeout 50 node panel.test.cjs
