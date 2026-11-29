# Token Launch Radar

[![token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Lumskilat/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Lumskilat/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01)

A token launch radar for [make.fun's token-radar-01 bounty](https://make.fun/bounty/token-radar-01).
It reads a sealed DefiLlama snapshot of 758 protocols, finds the ones that record no token,
ranks them by an implied launch value, and shows a reader how to farm each one.

## What it does

- **Covers the whole watchlist** — all 40 watchlist protocols, plus every other
  rankable pre-token protocol: 198 rows in total. Protocols whose token already
  trades are set aside in a separate Live-token view with their market caps, never
  mixed into the ranking.
- **Comparables-calibrated value model** (`lib/model.ts`, `impliedValue`) — the base
  multiple is the median market-cap / TVL ratio of the snapshot's own live-token
  protocols (119 comparables, median 0.1954, p25 0.0441, p75 0.9995), recomputed on
  every run. Implied value = TVL x base multiple x a 7-day-growth multiplier
  (clamped −60%..+120%) x a maturity multiplier for how long the protocol has run
  with no token (0.55 + up to 0.45 over 4 years). No protocol name is ever
  special-cased; the same function scores every row.
- **Concrete farm plans** — 8 steps per protocol, each with a cost and a time,
  tailored to the protocol's category, chains, TVL and age (second qualifying
  action, second chain where the protocol runs on one, weekly habit, hold window,
  claim check, unwind order).
- **Dashboard** (`dashboard/`, no network, 29.5 KB of source) — sortable table,
  search, category and chain filters, pre-token / live-token tabs, a top-3
  spotlight, and a detail drawer for every protocol showing the model's inputs,
  the recomputed implied value, and its farm plan.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

Node 22.18+ (standard library only). Writes `out/board.json`, `out/data.js`,
`out/dashboard/`, `out/screenshots/` and `out/dossier.json`.

## Layout

- `main.ts` — entrypoint: reads the snapshot, writes the board and dossier
- `lib/model.ts` — the value model, the board builder and the farm plans
- `vendor/makefun-board.ts` — the kit's dossier library, byte for byte
- `dashboard/` — the static page (`index.html`, `app.css`, `app.js`)
- `screenshots/` — board, protocol detail and filtered view

## License

MIT — see [LICENSE](LICENSE).
