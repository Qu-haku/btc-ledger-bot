# Strategy

The score is final BTC multiplied by one minus the worst drawdown. A single deep dip can reduce the score even if the portfolio later recovers.

The bot follows each asset’s 48-candle moving average. An asset qualifies when its close is more than 0.5% above that average and its 48-candle return exceeds 1%. After eight consecutive qualifying candles, the bot buys with 30% of equity, subject to available BTC and a 90% threshold on current invested weight. It exits the full position if the close falls more than 0.5% below the average or the 48-candle return falls below −0.5%. It waits at least 24 steps after submitting an exit before reentering the asset.

Confirmation and separate entry and exit thresholds help keep trade count low. Each fill costs 0.3% and executes at the next candle’s open, which can differ from the decision close. The bot enters once per position and exits in full, avoiding small adjustments under the 20% minimum order size.

A drawdown greater than 5% from the running equity peak triggers liquidation and suspends buys for 48 steps. Starting at step index 192, the ranking fallback submits a 20% buy on an asset with at least 49 closes if no trade has filled and the portfolio has no positions or pending orders. Once filled, that position follows the normal exit rule.

The parameters were chosen for robustness across market regimes rather than fitted to one window.
