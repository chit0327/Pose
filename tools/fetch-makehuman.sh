#!/usr/bin/env bash
# 下載 MakeHuman 的基礎網格、骨架、權重與體型 targets（全部 CC0）到 tools/makehuman/
set -euo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)/makehuman"
R=https://raw.githubusercontent.com/makehumancommunity/makehuman/master/makehuman/data
mkdir -p "$DIR/targets"
get() { echo "↓ $1"; curl -sfL -o "$2" "$R/$1"; }
get 3dobjs/base.obj "$DIR/base.obj"
get rigs/default.mhskel "$DIR/default.mhskel"
get rigs/default_weights.mhw "$DIR/default_weights.mhw"
M=targets/macrodetails
for t in caucasian-male-young caucasian-female-young \
         universal-male-young-maxmuscle-averageweight universal-female-young-maxmuscle-averageweight \
         universal-{male,female}-young-{averagemuscle,minmuscle}-maxweight; do
  get "$M/$t.target" "$DIR/targets/$t.target"
done
for g in male female; do
  get "$M/proportions/$g-young-averagemuscle-averageweight-idealproportions.target" "$DIR/targets/$g-young-averagemuscle-averageweight-idealproportions.target"
  get "$M/height/$g-young-averagemuscle-averageweight-maxheight.target" "$DIR/targets/$g-young-averagemuscle-averageweight-maxheight.target"
done
echo "完成：$DIR"
