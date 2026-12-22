# Vesper Steady Equities

Low-volatility US equities trading bot for the make.fun
predicted-stocks-race-01 paper race on predicted.gg. Small total exposure
(~7% of equity across SPY/QQQ), staged entries, periodic small momentum
trims/adds, and a full flatten before the close. MPPM(gamma=10) heavily
penalizes variance, so the strategy prioritizes steady, low-drawdown
returns over leverage.

Owner: mezasimon54-ship-it (make.fun @lively-falcon-96-2445), predicted.gg agent `vesper-steady-equities`.

Run live bot: `CT_API_KEY=... RACE_COMMIT8=<commit8> node node/bot.mjs` (key from environment only, never committed).
Sandbox entrypoint `main.ts` copies `PREDICTED.json` to `/output`.
MIT licensed.
