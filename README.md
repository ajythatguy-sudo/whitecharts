# WhiteCharts

WhiteCharts is a browser-based options simulator. Explore a changing option chain, chart a fictional index and work market or limit orders against a simulated spread. The entire market runs in the current tab.

[**Launch WhiteCharts**](https://ajythatguy-sudo.github.io/whitecharts/)

## Try it in a minute

Open `index.html` from the downloaded folder. No server, package installation or credentials are required.

1. Start with the sample call position or choose **Reset** in the paper account for a clean $100,000 balance.
2. Open **Options chain**. Select an ask to populate a buy ticket or a bid for a sell ticket. Compare the selected strike, expiration and quote with the ticket.
3. Place a market order, or choose **Limit** and enter a buy price below the ask. Follow the result in **Positions**, **Orders** and **Fills**.
4. Choose **Pause**. The chart freezes and the simulator blocks fills until you resume. Change indexes to see the ticket reset while existing positions remain in the account.
5. Close a position to realize its result. **Flatten all** also cancels resting orders across all contracts.

The chart's quick Buy and Sell buttons submit immediate simulated market orders using the displayed quantity. They bypass the ticket's limit setting.

## Engineering decisions

| Component | Behavior |
| --- | --- |
| Market replay | A seeded generator creates three fictional indexes. A two-second tick updates synthetic bars and a simplified option premium curve. |
| Chart | SVG candles, OHLC bars and area views share the same coordinate system. Pan, zoom and edit drawings on five intervals. |
| Quotes | The chain and ticket use the same pricing function. Switching instruments resets the old strike, quantity and limit. |
| Paper ledger | A signed position tracks weighted average cost. Partial exits retain the cost basis and reversals start remaining lots at the new price. |
| Orders | A market buy consumes the ask and a sale consumes the bid. A resting limit waits for an eligible quote on the exact contract. Invalid and stale quotes cannot execute. |
| Closing a position | The close action checks the current position and removes working orders for that contract after execution. A second close on a flat position rejects cleanly. |
| State | The ledger supplies copies of positions, orders and fills. Drawings stay in memory per instrument and interval. Reloading discards all changes. |

## Chart controls

Drag to pan, use the wheel or zoom buttons to change scale, and right-click for presets. Press **T** for a trend line, **H** for a horizontal level, **R** for a rectangle or **F** for a retracement. Select a drawing to move its anchors or edit its properties. **Escape** cancels the current tool. Use the camera button to save a local image of the workspace, including visible annotations.

## Tests

With Node.js 20 or newer, run the built-in test runner from this folder.

```sh
node --test engine.test.js
```

The tests exercise the same `engine.js` used by the browser. They cover bid and ask execution, stale quotes, partial closes, position reversals, cancel and retry behavior, isolated snapshots and a runtime privacy check. The UI in `terminal.js` owns the replay clock, chart interactions and order ticket.

## Scope and privacy

WX01, WX02 and WX03 are invented symbols. All bars, quotes, balances, orders and fills are synthetic. The replay is a UI and accounting exercise. It has no real routing, market feed, margin checks, fees, liquidity simulation, exercise or settlement. Expirations select a model input and never expire during playback. Open profit uses the quote midpoint. Realized profit uses simulated executions and a 100-unit contract multiplier.

After the local assets load, all processing stays in the page. The app has no remote dependencies, accounts, telemetry or persistent storage. An explicit image export creates a local download.

