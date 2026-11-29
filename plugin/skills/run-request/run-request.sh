#!/usr/bin/env bash
# 親（統合）が、TouRyou の依頼（parent_request の command）を、形を確かめてから実行する（#290）。
#
# 使い方: run-request.sh check '<command>'   形だけを確かめる（実行しない）。通れば 0、断れば 1。
#         run-request.sh run '<command>'     形を確かめ、通ったときだけ、そのまま 1 回実行する。
#
# command は 1 つの引数で渡す（親が、返った command を単一引用符で囲み、中の ' は '\'' にする）。
# 通す形（これだけ。daemon が作る形と同じ）:
#   claude agents --json
#   claude stop <id>
#   claude rm <id> [--discard-unpushed]
#   (cd <作業ツリー> && claude --bg <指示> --name <名前> [--model <値>] [--effort <値>] [--plugin-dir <場所>]
#      --permission-mode dontAsk --settings <JSON> [--resume <id> --fork-session])
# 断る形: `&&`・`;`・`|` でほかのコマンドとつないだもの、変数・置換（`$`・`` ` ``）、改行、上の旗以外の旗、
#         `stop` に付けた `--discard-unpushed`。引用符の外に出せるのは、安全な文字（英数字と `._/@:+=-`）だけ。
# 実行は、確かめを通ったあと、bash -c に 1 回だけ渡す（語は、安全な文字か単一引用符の中だけなので、展開されない）。

export LC_ALL=C

SQ="'"
# 語: 安全な文字・単一引用符で囲んだ文字列・引用符の中の ' を表す \' の並び（daemon の shellWord と同じ書き方）
WORD="([A-Za-z0-9._/@:+=-]|${SQ}[^${SQ}]*${SQ}|\\\\${SQ})+"
ID="[A-Za-z0-9_.][A-Za-z0-9._-]*"

refuse() {
  echo "run-request: 断りました: $1" >&2
  exit 1
}

# 値を取る旗と、値を取らない旗（起動のコマンドで使えるもの）
VALUE_FLAGS=" --name --model --effort --plugin-dir --permission-mode --settings --resume "
PLAIN_FLAGS=" --fork-session "

check_launch() {
  local rest=$1 word flag seen=" "
  # 先頭の語（指示）。ここから先は、旗と値の並び
  if ! [[ ${rest} =~ ^(${WORD})\ (.*)$ ]]; then
    refuse "起動の指示の語がありません"
  fi
  rest=${BASH_REMATCH[3]}
  while [ -n "${rest}" ]; do
    if ! [[ ${rest} =~ ^(--[a-z-]+)(\ (.*))?$ ]]; then
      refuse "旗の位置に、旗でないものがあります"
    fi
    flag=${BASH_REMATCH[1]}
    rest=${BASH_REMATCH[3]}
    case "${seen}" in *" ${flag} "*) refuse "旗が重なっています: ${flag}" ;; esac
    seen="${seen}${flag} "
    if [[ ${VALUE_FLAGS} == *" ${flag} "* ]]; then
      if ! [[ ${rest} =~ ^(${WORD})(\ (.*))?$ ]]; then
        refuse "旗 ${flag} の値がありません"
      fi
      word=${BASH_REMATCH[1]}
      rest=${BASH_REMATCH[4]}
      if [ "${flag}" = "--permission-mode" ] && [ "${word}" != "dontAsk" ]; then
        refuse "--permission-mode は dontAsk だけです"
      fi
    elif [[ ${PLAIN_FLAGS} != *" ${flag} "* ]]; then
      refuse "使えない旗です: ${flag}"
    fi
  done
  for flag in --name --permission-mode --settings; do
    case "${seen}" in *" ${flag} "*) ;; *) refuse "旗 ${flag} がありません" ;; esac
  done
}

check_command() {
  local c=$1
  case "${c}" in
    *$'\n'* | *$'\r'*) refuse "改行を含みます" ;;
  esac
  if [ "${c}" = "claude agents --json" ]; then
    return 0
  fi
  if [[ ${c} =~ ^claude\ stop\ ${ID}$ ]]; then
    return 0
  fi
  if [[ ${c} =~ ^claude\ rm\ ${ID}(\ --discard-unpushed)?$ ]]; then
    return 0
  fi
  if [[ ${c} =~ ^\(cd\ (${WORD})\ \&\&\ claude\ --bg\ (.*)\)$ ]]; then
    check_launch "${BASH_REMATCH[3]}"
    return 0
  fi
  refuse "依頼のコマンドの形ではありません"
}

mode=${1:-}
cmd=${2:-}
if [ "$#" -ne 2 ] || [ -z "${cmd}" ]; then
  echo "使い方: run-request.sh check|run '<command>'（command は 1 つの引数）" >&2
  exit 2
fi
case "${mode}" in
  check)
    check_command "${cmd}"
    echo "OK: 依頼のコマンドの形です"
    ;;
  run)
    check_command "${cmd}"
    exec bash -c "${cmd}"
    ;;
  *)
    echo "使い方: run-request.sh check|run '<command>'（command は 1 つの引数）" >&2
    exit 2
    ;;
esac
