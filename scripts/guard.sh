#!/bin/sh
# Read-only guard rows over one ref of the repository: keeps machine-local home paths and crawler filters out.
#
# Usage: sh scripts/guard.sh <row>      row is one of RS-5d, RS-5f, RS-5e, RS-CRL
# Reads ref ${RTREF:-main} of ${RTREPO:-https://github.com/practice-library/runtime} in a scratch clone it makes and removes.
# The ref must be the default branch, a tag or a commit id of that clone.
# Exit 0: the row holds. Exit 1: the row found a hit, or a git command failed, or the ref has no files or commits.
# Exit 2: the row name is unknown, and nothing else. Another status: the clone failed.
#
# The denied term, a home-directory path prefix, is built from parts here and never written out whole,
# so this file does not trip the guard it implements.

row=$1
# The default repository is the paper's Named constants row for RTREPO (E16), not the clone's origin: a fork or mirror must not change what is read.
repo=${RTREPO:-https://github.com/practice-library/runtime}
ref=${RTREF:-main}

s=/
u=Users
bs='\\'
term="$s$u$s"
# JSON can write a slash as backslash-u002f, and the last slash as backslash-slash.
esc="${bs}u002f"
last="$bs$s"

case $row in
  RS-5d) pat="${esc}${u}(${esc}|${s})|${s}${u}${esc}" ;;
  RS-5f) pat="${esc}${u}${last}" ;;
  RS-5e | RS-CRL) ;;
  *) echo "usage: guard.sh RS-5d|RS-5f|RS-5e|RS-CRL" >&2; exit 2 ;;
esac

W=$(mktemp -d) || exit 1
trap 'rm -rf "$W"' EXIT
git clone -q --no-checkout "$repo" "$W/p" || exit $?
g() { git -C "$W/p" "$@"; }

case $row in
  RS-5d | RS-5f)
    # No file of the tree holds the escaped spelling, matched without case.
    test "$(g ls-tree -r --name-only "$ref" | wc -l)" -gt 0 || exit 1
    g grep -aqiE "$pat" "$ref"
    test $? -eq 1
    ;;
  RS-5e)
    # No commit of the history holds the term in its message, author or committer name or email.
    test "$(g rev-list --count "$ref")" -ge 1 || exit 1
    n=$(g log --format='%an%n%ae%n%cn%n%ce%n%B' "$ref" | grep -c "$term")
    test "$n" -eq 0
    ;;
  RS-CRL)
    # No regexp literal naming a crawler (closed by / or /i, then . , ; or )) in the telemetry package's source or build.
    test "$(g ls-tree -r --name-only "$ref" | wc -l)" -gt 0 || exit 1
    g grep -nEi '/[^/]*(bot|spider|crawl)[^/]*/i?[.,;)]' "$ref" -- packages/telemetry/src packages/telemetry/dist
    test $? -eq 1
    ;;
esac
