# Acceptance RT10-GUARD-2: practice-library/runtime main, after runtime#10 merges, holds no JSON-escaped `/Users/`, no `/Users/` in any commit, and no crawler regular-expression literal of the row's shape in the telemetry package

- Version: 1b
- Author: Spec (Orca bot), drafting worker (Sonnet 5.5, `claude-sonnet-5-5`; the brief names Sonnet)
- Time: `date` printed `Tue Dec  8 10:50:47 IST 2026`
- Pinned inputs (each recomputed with `shasum -a 256` this turn, equal to the brief's; repositories by commit):
  - RULING `/Users/apple/.orca/bots/m/reports/ruling-rt10-r2-paper-gaps-20261207.md` sha256 `812223ea5d6187807e3926a6aa4a4ec0adff16494c9bd24322f183901646585b` (item 1)
  - READER1 `/Users/apple/.orca/bots/q/reports/rt10r2/r2-reader1-report.md` sha256 `a47dc54c609b4fa7450717958006ba2c32513211943ebbe831d32855cf4b511f` (lines 17 and 19, rows RS-5d and RS-5e)
  - READER2 `/Users/apple/.orca/bots/q/reports/rt10r2/r2-reader2-report.md` sha256 `65a99ea6b917603a84d2780ba61fdcaf73b446d74e012dc1323d1701feebf43d` (line 42, the crawler row)
  - RULES `/Users/apple/.orca/bots/m/rules/briefs/paper.md` sha256 `ed094838e071cf5b2dff9ad6c50b1a3a988ed74f7677b8387e5c60b9b9b8a225`; `/Users/apple/.orca/bots/m/rules/ENGINEERING-RULES.md` sha256 `1971aa402d329973bf5729e676eabc108623040c322db214359c209ba7058836` (lines by `grep -n`)
  - FORM source `/Users/apple/.orca/bots/spec/papers/acceptance/PLATFORM-RT10-FIX-v1b-2026-12-07.md` sha256 `99f23a275c34f8088478609d696e8b07cd4a8716b7964dc3e7f590f456baa0a6` (frozen; lines 58 to 75 the clone shape and Run block; not edited)
  - MUT `/Users/apple/.orca/bots/m/reports/ruling-mutation-narrow-20261128.md` sha256 `0b7202d57be5d8dbdddc82f00be72b228bfe233649fa807904a52bba925766bf` (points 1 to 3)
  - CHECKLIST `/Users/apple/.orca/bots/chief/memory/study/2026-11-30-paper-checklist.md` sha256 `6e13db44905e3a75346056650abb8e26f11bd7074ce108ed03415f668f1f140a` (section 3)
  - Rules digest `/Users/apple/.orca/bots/desk/reports/record-rules-digest.md` sha256 `6fe5a265ebfc69e0cdc776b12c5741c023d1cc5f49aaba211e6ecd099745a354`, not relied on: `shasum -a 256 /Users/apple/.orca/bots/m/rules/FLEET-RULES.md | cut -c1-8` printed `76317e05`, not `b974eac9`
  - OQRULING `/Users/apple/.orca/bots/m/reports/ruling-rt10-guard-2-v1-oq1-4-20261208.md` sha256 `4bf66d4ffeade4ae5e2ea2ba5a102c6d37222d765c7c1f9be8196f32f53ed2ba` (points 1 to 4, the four findings questions of v1)
  - Q round 1 reader reports `/Users/apple/.orca/bots/q/reports/rt10g2/r1-reader1-report.md` sha256 `d4e8bab56ed8ec979ab7168187961c2468aeed9b79fd36223bc64ac00c5d2257` (Checks added 1 and 2, copied) and `/Users/apple/.orca/bots/q/reports/rt10g2/r1-reader2-report.md` sha256 `e779ecf087773a0b55662ebad1f3b2c25020be8519b24c69df742959f9ba3e75` (findings 2 and 3); the joint verdict `/Users/apple/.orca/bots/q/reports/rt10g2/r1-joint-verdict.md` sha256 `972df4df557ddc47673d7d20cea3f7b2db2eb8d74d6e59dab73f02c0c8016603`
  - Base: practice-library/runtime main `8cd452a4782026f5c61854a54092163e006ca963` (`git rev-parse origin/main` in a fresh clone printed it)
  - Head: runtime#10 `c72ab1ed0e17c686a6989453dce60bfa5d0804a6` (`gh pr view 10 -R practice-library/runtime --json headRefOid,state,mergedAt` printed that head, `OPEN`, `mergedAt` null; not merged)
  - Issues: none found. `gh issue list -R ThePandoraBox/network --state all --search "runtime public-safe /Users/"` printed `[]`; `gh issue list -R ThePandoraBox/easyly-platform --state all --search "runtime public-safe /Users/"` printed `[]`; `gh issue list -R practice-library/runtime --state all --search "runtime public-safe /Users/"` printed `[]`. It follows practice-library/runtime#10 (OPEN) and its acceptance paper RT10-FIX v1b.

## Scope

One follow-up paper for the new pull request the ruling orders (RULING item 1: findings 1 to 3 of Q's round 2 on runtime#10 are new criteria against a frozen paper, so they go to a new pull request, E7). It holds four rows: RS-5d and RS-5e, copied from READER1 lines 17 and 19, RS-CRL, written from READER2's crawler command, and RS-5f, added by Q's round 1 (Checks added 1). Each row reads the ref `${RTREF:-main}` of practice-library/runtime and is run after #10 merges: exit `0` on main then, exit `1` on the wrong builds in the mutations table. The rows are not added to RT10-FIX v1b.

Home of the code (E1, `grep -n '^## E1\.' /Users/apple/.orca/bots/m/rules/ENGINEERING-RULES.md` printed `5:## E1. One home (EC 1, 20; T 2283)`): practice-library/runtime, public, `packages/*`. This paper is checks only and writes no product code; easyly-runtime is private and untouched; the shell takes no product logic (ruling 7c7736cf, named by the brief).

## What was read

Read in a fresh clone of practice-library/runtime and a scratch bare copy of it under the scratchpad (removed at the end; path in Run status).

1. `/Users/` in any spelling is already absent from main: `git grep -naiE '/users/' 8cd452a4 | wc -l | tr -d ' '` printed `0`; `git grep -naiE '\\u002fusers|/users\\u002f|\\/users|%2fusers' 8cd452a4 | wc -l | tr -d ' '` printed `0`; `git log --format='%an%n%ae%n%cn%n%ce%n%B' 8cd452a4 | grep -c '/Users/'` printed `0` over `git rev-list --count 8cd452a4` = `18` commits. RS-5d and RS-5e are guards on main (no builder work).
2. A crawler filter is present on main today, in two files: `git grep -nE 'const CRAWLER| CRAWLER =' 8cd452a4 -- packages/telemetry/src packages/telemetry/dist | cut -c1-70` is read as: `8cd452a4:packages/telemetry/dist/events.js:152:const CRAWLER = /bot|cr` and `8cd452a4:packages/telemetry/src/events.ts:153:const CRAWLER =` (the regexp itself is `packages/telemetry/src/events.ts:154`). So RS-CRL exits `1` on main today and goes to `0` only once #10 merges (it removes the filter; READER2 line 42 says the pull request holds no crawler list). Head of #10: `git grep -nEi '/[^/]*(bot|spider|crawl)[^/]*/i?[.,;)]' c72ab1ed -- packages/telemetry/src packages/telemetry/dist | wc -l | tr -d ' '` printed `0`.
3. The merge of #10 is not done (`mergedAt` null, header), so a post-merge main is read as a stand-in: the head `c72ab1ed` as the tag `post10` in the scratch bare copy; each RS-CRL wrong build is one commit on `post10`.

Not read: the pull request diff (the ruling says M did not read it either); the guard workflows; whether a squash or a merge commit will be used for #10 (RS-5e reads the whole history of the ref, so it does not depend on it).

## Criteria

All rows read one ref `${RTREF:-main}` of the repository `${RTREPO:-https://github.com/practice-library/runtime}`, in a scratch clone the row makes and removes itself. They are run after #10 merges.

- RS-5d: no file of the tree of main holds `/Users/` written with a JSON unicode escape for the slash (`\u002f`) in any of its three forms (both slashes, the first, the last), matched without case. Source: RULING item 1, which orders READER1's row (line 17) byte for byte. Check: Run row RS-5d. Guard on main today (exit `0`, What was read 1). Mutation: tsv rows RS-5d.
- RS-5f: no file of the tree of main holds `/Users/` with the first slash written `\u002f` and the last written `\/`, matched without case. Source: RULING item 1 and READER1 line 17 (the escaped spellings of `/Users/`); Q round 1 reader 1. Check: Run row RS-5f. Guard on main today (exit `0`). Mutation: tsv row RS-5f.
- RS-5e: no commit of the history of main holds `/Users/` in its message or in its author or committer name or email. Source: RULING item 1 (READER1 line 19). Check: Run row RS-5e. Guard on main today (exit `0`, What was read 1). Mutation: tsv rows RS-5e.
- RS-CRL: no file under `packages/telemetry/src` or `packages/telemetry/dist` of main holds a regular-expression literal that names `bot`, `spider` or `crawl` and is closed by `/` or `/i` followed by `.`, `,`, `;` or `)` (READER2's shape, kept as written by M's ruling of 8 Dec on the findings questions, point 3; a literal with other flags such as `/gi`, one ended by a line end, `]` or `}`, a `new RegExp(...)` call and a string list are not read by this row). Source: RULING item 1 (READER2's crawler row). Check: Run row RS-CRL. Not a guard on main today: exit `1` before #10 merges (What was read 2). Mutation: tsv rows RS-CRL.

## Run

```
RS-5d | 0 | W=$(mktemp -d); trap 'rm -rf "$W"' EXIT; git clone -q --no-checkout "${RTREPO:-https://github.com/practice-library/runtime}" "$W/p" && test "$(git -C "$W/p" ls-tree -r --name-only "${RTREF:-main}" | wc -l)" -gt 0 && { git -C "$W/p" grep -aqiE '\\u002fusers(\\u002f|/)|/users\\u002f' "${RTREF:-main}"; test $? -eq 1; }
RS-5f | 0 | W=$(mktemp -d); trap 'rm -rf "$W"' EXIT; git clone -q --no-checkout "${RTREPO:-https://github.com/practice-library/runtime}" "$W/p" && test "$(git -C "$W/p" ls-tree -r --name-only "${RTREF:-main}" | wc -l)" -gt 0 && { git -C "$W/p" grep -aqiE '\\u002fusers\\/' "${RTREF:-main}"; test $? -eq 1; }
RS-5e | 0 | W=$(mktemp -d); trap 'rm -rf "$W"' EXIT; git clone -q --no-checkout "${RTREPO:-https://github.com/practice-library/runtime}" "$W/p" && test "$(git -C "$W/p" rev-list --count "${RTREF:-main}")" -ge 1 && n=$(git -C "$W/p" log --format='%an%n%ae%n%cn%n%ce%n%B' "${RTREF:-main}" | grep -c '/Users/'); test "$n" -eq 0
RS-CRL | 0 | W=$(mktemp -d); trap 'rm -rf "$W"' EXIT; git clone -q --no-checkout "${RTREPO:-https://github.com/practice-library/runtime}" "$W/p" && test "$(git -C "$W/p" ls-tree -r --name-only "${RTREF:-main}" | wc -l)" -gt 0 && { git -C "$W/p" grep -nEi '/[^/]*(bot|spider|crawl)[^/]*/i?[.,;)]' "${RTREF:-main}" -- packages/telemetry/src packages/telemetry/dist; test $? -eq 1; }
```

## Run status

Run read only, each row with `/bin/sh`, each passing `sh -n`, defaults (`RTREPO`, `RTREF` unset) at main `8cd452a4`: RS-5d exit `0`, RS-5e exit `0`, RS-CRL exit `1` (two hits, in `packages/telemetry/dist/events.js:152` and `packages/telemetry/src/events.ts:154`; finding 1 of the findings file). On the stand-in `post10` (`RTREPO` a scratch bare copy, `RTREF=post10`): all three exit `0`. The wrong builds are the tsv rows; each was run with its own row only (MUT point 1), one copy at a time (MUT point 2). Added in this version: RS-5f exits `0` at `8cd452a4`, at `post10` (`c72ab1ed`) and at main `c14a1f2a` (`git rev-parse main` in a fresh bare clone on 8 Dec 10:5x IST printed it: `gh pr view 10 -R practice-library/runtime --json state,mergedAt` printed `MERGED`, `2026-12-08T05:18:23Z`); at that main RS-5d, RS-5e and RS-CRL also exit `0`; the RS-5f wrong build (tag q1) exits `1` on RS-5f and `0` on RS-5d and RS-5e, and the RS-5e wrong build (tag q12) exits `1` on RS-5e and `0` on RS-5d and RS-5f.

Scratch: `/private/tmp/claude-501/-Users-apple--orca-bots-spec/5bda7f4a-1e36-40ec-9b51-756f72564f98/scratchpad/g2` (removed as the last act).

## Mutations

The file is `PLATFORM-RT10-GUARD-2-v1b-2026-12-08-mutations.tsv`, beside this paper: one wrong build per row, one commit on main (RS-5d, RS-5e) or on `post10` (RS-CRL, because main holds the filter today), each a tag in the scratch bare copy read through `RTREF`.

## Named constants

Every literal typed in a Run row, with its source (E16; `grep -n '^## E16\.' /Users/apple/.orca/bots/m/rules/ENGINEERING-RULES.md` printed `69:## E16. No hardcoding (his words 23 Nov 01:3x IST)`).

| Literal | Meaning | Source |
|---|---|---|
| `${RTREPO:-https://github.com/practice-library/runtime}` | the repository; `RTREPO` overrides for scratch | READER1 line 17 |
| `${RTREF:-main}` | the ref the row reads; `RTREF` overrides for scratch | RULING item 1 (main after the merge) |
| `\\u002fusers(\\u002f\|/)\|/users\\u002f` | RS-5d's escaped spellings of `/users/` | READER1 line 17 |
| `\\u002fusers\\/` | RS-5f's mixed escape of `/users/` | Q round 1 reader 1, READER1 line 17 |
| `%an%n%ae%n%cn%n%ce%n%B` and `/Users/` | author name, email, committer name, email, message, and the denied text | READER1 line 19 |
| `/[^/]*(bot\|spider\|crawl)[^/]*/i?[.,;)]` | a regexp literal naming a crawler | READER2 line 42 |
| `packages/telemetry/src packages/telemetry/dist` | the telemetry package's source and build | READER2 line 42 |

## Builder

(a) Literals the builder writes, each with its source (E16): none. No product change is expected: the rows exit `0` on main once #10 merges. If a row exits `1` on the real main after the merge, the builder fixes the file the row prints (RS-5d: the file and line of the hit; RS-CRL: the file and line of the regexp) and states which in its evidence block; for RS-5e (a commit cannot be rewritten on main) the builder raises an open question for M with the default "do not rewrite history; ask M to rule".
(b) Rows, counted by a command: `grep -cE '^RS-(5d|5e|5f|CRL) [|] ' papers/acceptance/PLATFORM-RT10-GUARD-2-v1b-2026-12-08.md` prints the row count (4); `grep -c -v '^criterion' papers/acceptance/PLATFORM-RT10-GUARD-2-v1b-2026-12-08-mutations.tsv` prints the mutant count.
(c) Each row's resource as it names it: the repository `https://github.com/practice-library/runtime` (read with `gh pr view 10 -R practice-library/runtime`). No service, port or database.

Open questions: none. Findings questions 1 to 4 are ruled by `/Users/apple/.orca/bots/m/reports/ruling-rt10-guard-2-v1-oq1-4-20261208.md` sha256 `4bf66d4ffeade4ae5e2ea2ba5a102c6d37222d765c7c1f9be8196f32f53ed2ba` (whole-history RS-5e; the four escaped forms are RS-5d's mutants and plain `/Users/` stays with RS-5 of v1b; RS-CRL as written; RS-CRL runs only after runtime#10 merges).
