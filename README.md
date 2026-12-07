# Merchant Analytics Dashboard

A live, generative analytics dashboard for a single store, built with **Next.js 16 (App Router) + TypeScript**.

- **Overview**: pick a date range (Yesterday, Last week, This month, Last month, the full export, or custom) and every card loads from its own metric function.
- **Ask about orders** (`/ask-about-orders`): a chat page where a merchant types a question about their orders and gets a short answer plus **one chart** (bar, line, metric card or table). See [Ask about orders](#ask-about-orders-chat-page).
- **Merchant chat (OpenRouter)**: ask about **customer returns**, **customer sales** or **loyalty rates**. The OpenRouter model from `.env` makes **exactly one tool call** with an exact `start_date` and `end_date`, then streams its answer. See [Merchant chat over OpenRouter](#merchant-chat-over-openrouter).
- **Ask the dashboard (Anthropic)**: used when OpenRouter is not configured. Type a question in plain English. Claude decides which metrics it needs and calls **one tool per metric, each with an exact `start_date` and `end_date`**. The results stream back and appear as cards while it works, followed by a short written answer that uses only numbers the tools returned.

The only data source is **Store Order History, May to October 2025** (`data/store-order-history-2025-05-to-10.csv`). It is a byte-for-byte copy of the original export (SHA-256 `d9a3972b479af93a8c9a359f833c2f2fb6913ff07899495105c7a0ecd93dbb05`). Returned rows are kept. No rows are generated, sampled, or filled in.

---

## Data

| | |
|---|---|
| File | `data/store-order-history-2025-05-to-10.csv` |
| Grain | One row per order line item |
| Rows | 28 line items across 20 orders |
| Returned rows | 8 (all kept) |
| Order dates | 2025-05-06 → 2025-10-27 |
| Return dates | 2025-07-08 → 2025-10-27 |
| Coverage | 2025-05-01 → 2025-10-31 |

Columns: `order_id, line_item_id, order_date, customer_id, is_repeat_customer, product_id, product_title, product_category, variant, quantity, unit_price, discount_amount, line_total, sales_channel, fulfillment_status, returned, return_date, return_reason, refund_amount`.

The loader (`src/lib/data.ts`) checks the header and every row's column count, numbers, and booleans. If the file is malformed it throws an error and does not guess. If you query a range outside the coverage window, the result is `0`/empty and includes a note saying the export has no data there.

## Rules

### Date ranges

All ranges are **inclusive** calendar dates (`YYYY-MM-DD`).

**Reference date: October 27, 2025 (`2025-10-27`).** This is fixed in code as `REFERENCE_DATE` in `src/lib/dates.ts`, and it acts as "today". Every relative range **counts back from the reference date**: it runs from *y* days before the reference date to the day before it (`2025-10-26`). The reference date itself is never inside a relative range. Nothing can change it: there is no env var, no clock, no date picker, and the API ignores any `today` a request sends.

| Phrase | Rule (counting back from 2025-10-27) | Start | End |
|---|---|---|---|
| Yesterday | the day before the reference date | `2025-10-26` | `2025-10-26` |
| **Last week** | **7 days before the reference date to the day before it** | **`2025-10-20`** | **`2025-10-26`** |
| **This month** | **1st of the reference date's month to the day before the reference date** | **`2025-10-01`** | **`2025-10-26`** |
| Last month | the whole month before | `2025-09-01` | `2025-09-30` |
| Last y days | y days before the reference date to the day before it | e.g. last 30 days: `2025-09-27` | `2025-10-26` |
| Last y weeks | 7×y days before the reference date to the day before it | e.g. last 8 weeks: `2025-09-01` | `2025-10-26` |

Orders and returns dated 2025-10-27 are still in the data (the full export and custom ranges include them). They just fall outside "last week" and "this month".

**Weekly sales count back from the same date.** `getWeeklySales` (`src/lib/metrics.ts`) puts weeks on a grid counted back from the reference date **2025-10-27**: one week is always `2025-10-20 → 2025-10-26` (exactly "last week"), the one before is `2025-10-13 → 2025-10-19`, and so on. A week cut off by the start or end of the range is shown as a partial week, with a note. For example, this month (`2025-10-01 → 2025-10-26`) gives `10-01 → 10-05` (partial, 5 days), `10-06 → 10-12`, `10-13 → 10-19` and `10-20 → 10-26`.

### Which date each metric filters on

| Metric family | Filtered on | Returned rows |
|---|---|---|
| Sales (gross, discounts, total, orders, units, AOV, channel, category, products, daily, customer mix, fulfillment) | `order_date` | **Kept.** A sale that was later returned still counts on the day it was ordered. |
| **Returns and refunds** (refunds, returns, returns by reason, returned items) | **`return_date` only** | Only returned rows. The order date is never used. |
| Net sales | Total sales by `order_date` − refunds by `return_date` | Both of the above |

Example from the data: order `#1188` was placed on 2025-05-27 and returned on 2025-07-08 for $94.00. Refunds for May are **$0.00** and refunds for July are **$94.00**. The $94.00 sale still counts in May's total sales.

## Metric functions

Each metric is a separate function in `src/lib/metrics.ts` with the signature `(startDate: string, endDate: string) => MetricResult`. Each one validates its range and throws a `DateRangeError` if a date isn't a real `YYYY-MM-DD` date or if start > end. The same functions back the overview cards, the REST endpoint, and the Claude tools (`get_<metric>`).

| Metric (tool name `get_…`) | Function | Definition | Basis |
|---|---|---|---|
| `gross_sales` | `getGrossSales` | Σ quantity × unit_price | order date |
| `discounts` | `getDiscounts` | Σ discount_amount | order date |
| `total_sales` | `getTotalSales` | Σ line_total (after discounts, before returns) | order date |
| `net_sales` | `getNetSales` | total sales − refunds | order + return date |
| `orders` | `getOrderCount` | distinct order_id | order date |
| `units_sold` | `getUnitsSold` | Σ quantity | order date |
| `average_order_value` | `getAverageOrderValue` | total sales ÷ orders (`null` when 0 orders) | order date |
| `sales_by_channel` | `getSalesByChannel` | total sales by sales_channel | order date |
| `sales_by_category` | `getSalesByCategory` | total sales by product_category | order date |
| `top_products` | `getTopProducts` | total sales and units by product | order date |
| `daily_sales` | `getDailySales` | total sales per calendar day (days with no orders = 0) | order date |
| `customer_mix` | `getCustomerMix` | orders from first-time vs repeat customers | order date |
| `fulfillment_status` | `getFulfillmentStatus` | line items by fulfillment_status | order date |
| `refunds` | `getRefunds` | Σ refund_amount | **return date** |
| `returns` | `getReturns` | returned line items (+ units) | **return date** |
| `returns_by_reason` | `getReturnsByReason` | returned line items by reason (+ $ refunded) | **return date** |
| `returned_items` | `getReturnedItems` | row-level list of returns | **return date** |
| `weekly_sales` | `getWeeklySales` | total sales per 7-day week, weeks counted back from the reference date **2025-10-27** (one week is always last week, `2025-10-20 → 2025-10-26`) | order date |
| `daily_gross_sales` | `getDailyGrossSales` | gross sales per day | order date |
| `daily_net_sales` | `getDailyNetSales` | sales per order date − refunds per return date | order + return date |
| `daily_orders` | `getDailyOrders` | distinct orders placed per day | order date |
| `daily_returns` | `getDailyReturns` | returned line items per day | **return date** |
| `returns_by_product` | `getReturnsByProduct` | returned line items by product name (+ units, $ refunded) | **return date** |
| `returns_by_category` | `getReturnsByCategory` | returned line items by product category (+ $ refunded) | **return date** |
| `fulfillment_by_order` | `getFulfillmentByOrder` | one row per line item with its fulfillment status | order date |

Every result includes the exact `startDate`/`endDate` used, its `dateBasis`, how many CSV rows matched, and any coverage notes.

## How the generative part works

`src/lib/agent.ts` runs a tool-use loop on the Anthropic Messages API (`@anthropic-ai/sdk`):

1. There is **one tool per metric**, generated from the registry. Each tool takes exactly `{ start_date, end_date }` (`strict: true`, no extra properties).
2. The user message gives the model the fixed reference date (`2025-10-27`) plus the exact "yesterday" (`2025-10-26`), "last week" (`2025-10-20 → 2025-10-26`) and "this month" (`2025-10-01 → 2025-10-26`) ranges counted back from it. The system prompt includes the date rules above and the order-date and return-date rules. It also tells the model that every number it states must come from a tool result.
3. The model may call several tools in parallel, for example `get_total_sales(2025-08-01, 2025-08-31)` and `get_total_sales(2025-09-01, 2025-09-30)`. The server checks each tool input with Zod, runs the metric function, and sends all results back in one message. Bad dates go back to the model as tool errors, so it can correct them.
4. `/api/ask` streams newline-delimited JSON events (`tool_call`, `tool_result`, `answer`, and so on). The UI shows each call (`get_refunds(2025-10-01, 2025-10-27) ✓`) and draws its card as soon as the result arrives.

Model settings: `claude-opus-5-5` by default (override with `ANTHROPIC_MODEL`), effort `medium`, and the server-side refusal fallback (`fallbacks: "default"`). The loop stops after 8 tool rounds.

## Ask about orders (chat page)

Open **`/ask-about-orders`** (or click **Ask about orders →** on the dashboard). Type a question about your orders. The OpenRouter model from `.env` picks **one tool** and one exact start and end date. The page then streams a short answer and draws the result as a chart.

Every number comes from the order spreadsheet, `data/store-order-history-2025-05-to-10.csv`. It is a byte-for-byte copy of `Store Order History, May to October 2025.csv` (same SHA-256). Nothing is estimated or generated.

### Loading state

As soon as a question is sent, a box appears **where the chart will go**. It uses the same card as the chart, at about the chart's height, and says **"Getting your chart ready…"**. When the chart is ready, it **replaces that box in exactly the same spot**, and the loading message is gone. The chart sits directly under the question. The tool call and the written answer appear **below** the chart, so the chart doesn't move while text streams in. If the question has no chart (for example ROAS), the box goes away and only the reply is shown.

| While loading | Finished chart (same spot) |
|---|---|
| ![Sales by week: getting your chart ready](docs/screenshots/sales-by-week-loading.png) | ![Sales by week: bar chart](docs/screenshots/sales-by-week-chart.png) |
| ![Orders per day: getting your chart ready](docs/screenshots/orders-per-day-loading.png) | ![Orders per day: line chart](docs/screenshots/orders-per-day-chart.png) |
| ![Returns by product: getting your chart ready (dark mode)](docs/screenshots/returns-by-product-loading.png) | ![Returns by product: bar chart naming each product (dark mode)](docs/screenshots/returns-by-product-chart.png) |

These are real screenshots of `/ask-about-orders` (reference date 2025-10-27). In all three, the chart's card starts at exactly the same position as the loading box.

### Which chart each answer uses

| Merchant asks about | Tool | Metric function | Chart | Why this chart |
|---|---|---|---|---|
| Sales | `sales` | `getWeeklySales` | **Bar** | One bar per week makes it easy to compare weeks side by side ("sales by week last 8 weeks"). |
| Daily sales | `daily_sales` | `getDailySales` | **Line** | A line shows the day-to-day trend, like whether sales are slowing. |
| Gross sales | `gross_sales` | `getDailyGrossSales` | **Line** | Gross sales is a running series over time, so a line shows how it moves. |
| Net sales | `net_sales` | `getDailyNetSales` | **Line** | A line shows when refunds pull a day below zero. |
| Sales by category | `sales_by_category` | `getSalesByCategory` | **Bar** | Categories have no order in time, so sorted bars show which earns most. |
| Sales by channel | `sales_by_channel` | `getSalesByChannel` | **Bar** | Bars compare channels (online, POS and so on) at a glance. |
| Units sold | `units_sold` | `getUnitsSold` | **Metric card** | The answer is one number, so a big number reads faster than a chart. |
| Orders | `orders` | `getDailyOrders` | **Line** | Orders processed per day is a time series, so a line shows busy and quiet days. |
| Loyalty / customer mix | `loyalty` | `getCustomerMix` | **Bar** | Two bars (first-time vs repeat orders) show the loyalty split directly. |
| Fulfillment status | `fulfillment_status` | `getFulfillmentByOrder` | **Table** | Merchants act on specific orders, so each item gets its own row with its status. |
| Returns | `returns` | `getDailyReturns` | **Line** | Returns by return date over time show when items came back. |
| Returns by product | `returns_by_product` | `getReturnsByProduct` | **Bar** | One bar per product name (e.g. Alpine Down Parka) shows exactly which items to reorder or pull. |
| Returns by category | `returned_by_category` | `getReturnsByCategory` | **Bar** | Bars per product category show which kind of product gets returned most. |
| Returns by reason | `returns_by_reason` | `getReturnsByReason` | **Bar** | Bars per reason show why items come back (sizing, defects and so on). |

"Show returns by product" charts the **number of returns for each product by name**, with units and dollars refunded in the tooltip (for example Alpine Down Parka: 3 returns, $657.00 refunded). "Returns by category" still charts Outerwear, Tops and so on.

Every bar and line chart has a hover tooltip and a **Show as table** toggle with the exact values. Line charts show the total above the chart. Every chart says which date it counts by (order date or return date) and how many spreadsheet rows matched.

### Rules

- **One tool call per question**, the same as `/api/chat`. Extra calls are dropped, and the answer is written with `tool_choice: "none"`.
- Dates count back from the fixed reference date **2025-10-27** and end the day before it: last week = 2025-10-20 → 2025-10-26; this month = 2025-10-01 → 2025-10-26; last y days / last y weeks end on 2025-10-26; back to school = 2025-07-15 → 2025-09-06; Halloween = 2025-10-01 → 2025-10-31; both together = 2025-07-01 → 2025-10-31. With no dates, the whole spreadsheet is used (2025-05-01 → 2025-10-31).
- Questions the spreadsheet can't answer (ad spend, ROAS) get no chart and a plain "can't answer" reply.

### Examples (real responses, reference date = 2025-10-27)

| Question | Tool call | Chart |
|---|---|---|
| Sales by week for the last 8 weeks | `sales(2025-09-01, 2025-10-26)` | Bar: 8 weeks, $2,310.15 total, $543.50 last week |
| How many orders did we process per day in October? | `orders(2025-10-01, 2025-10-31)` | Line: 13 orders, at most 1 per day |
| Show returns by product | `returns_by_product(2025-05-01, 2025-10-31)` | Bar: Alpine Down Parka 3, Northridge Insulated Jacket 2, three others 1 each |
| Which category gets returned most? | `returned_by_category(2025-05-01, 2025-10-31)` | Bar: Outerwear 6 of 8 returns |
| What should I pull or reorder based on returns last week? | `returns_by_product(2025-10-20, 2025-10-26)` | Bar: Alpine Down Parka 3 ($657.00 refunded), Northridge Insulated Jacket 1 |
| Why are customers returning items? | `returns_by_reason(2025-05-01, 2025-10-31)` | Bar: sizing (too large + too small) leads |
| Which orders are still unfulfilled? | `fulfillment_status(2025-05-01, 2025-10-31)` | Table: #2917, #2988, #3149 unfulfilled |
| How many units did we sell last week? | `units_sold(2025-10-20, 2025-10-26)` | Metric card: 7 |
| How is net sales trending this month? | `net_sales(2025-10-01, 2025-10-26)` | Line: $1,158.11 total, 4 negative days |

A link like `/ask-about-orders?q=Show%20returns%20by%20product` asks that question when the page opens.

### API

`POST /api/ask-about-orders` with `{ "question": "..." }`. Dates always count back from the reference date `2025-10-27`. It streams the same NDJSON events as `/api/chat`. Each `tool_result` also carries `"chart": "bar" | "line" | "card" | "table"`.

Code: `src/app/ask-about-orders/page.tsx` (page), `src/components/OrderChart.tsx` (charts), `src/lib/orderAnswers.ts` (tools, chart types, prompt), `src/app/api/ask-about-orders/route.ts`. Tests: `tests/orderAnswers.test.ts`.

## Merchant chat over OpenRouter

`POST /api/chat` is a streaming chat route that connects the OpenRouter model and API key in `.env` to the metric functions. It is built for merchants planning the **back to school** and **Halloween** seasons.

### Tools

The model sees five tools in three groups. Each one runs an existing metric function and takes only `{ start_date, end_date }`:

| Group | Tool | Metric function | Gives back |
|---|---|---|---|
| **Customer returns** | `customer_returns` | `getReturns` | Returned items and units, by return date |
| | `customer_returns_by_reason` | `getReturnsByReason` | Returned items per reason, with $ refunded, by return date |
| | `customer_returned_items` | `getReturnedItems` | One row per returned item (product, variant, reason, refund) |
| **Customer sales** | `customer_sales` | `getNetSales` | Net sales: total sales (by order date) − refunds (by return date) |
| **Loyalty rates** | `loyalty_rates` | `getCustomerMix` | First-time vs repeat-customer orders, plus the **loyalty rate** (repeat orders ÷ all orders, %) |

### One tool call per question

Every question makes **at most one** tool call:

1. The first request offers the tools with `parallel_tool_calls: false`. The system prompt tells the model to pick one tool and one date range.
2. If the model still asks for more than one call, the server runs only the first one and reports the rest as skipped (`tool_error`).
3. The second request sends the tool result back with `tool_choice: "none"`, so the model can only write the answer. That answer streams as `text_delta` events.

If no tool fits the question (for example ad spend or ROAS), the model makes no call and says the data can't answer it.

### Dates

Every relative range counts back from the fixed reference date **2025-10-27** and ends the day before it (see [Date ranges](#date-ranges)). The user message gives the model the reference date and the exact last-week and this-month ranges, so they are never guessed:

| Merchant says | Start | End |
|---|---|---|
| Last week (7 days before the reference date to the day before it) | 2025-10-20 | 2025-10-26 |
| Last y days | 2025-10-27 − y days | 2025-10-26 |
| This month | 2025-10-01 | 2025-10-26 |
| Back to school | 2025-07-15 | 2025-09-06 |
| Halloween | 2025-10-01 | 2025-10-31 |
| Back to school and Halloween | 2025-07-01 | 2025-10-31 |

### Examples

These are real responses from the route, with the reference date 2025-10-27:

| Question | Tool call | Answer (short) |
|---|---|---|
| How are the sales of backpacks over back to school season? | `customer_sales(2025-07-15, 2025-09-06)` | Store-wide net sales were $220 ($220 sales, $0 refunds). The store's data has no backpack sales. |
| Are loyal customers returning for back to school and Halloween? | `loyalty_rates(2025-07-01, 2025-10-31)` | 7 repeat-customer orders and 10 first-time orders: a 41.2% loyalty rate. |
| Which items came back last week? | `customer_returned_items(2025-10-20, 2025-10-26)` | 4 items came back. 3 were Alpine Down Parkas (two sizing, one defective). |

`getNetSales` covers the whole store and can't be filtered to one product. The system prompt lists the store's real products, so when a merchant asks about something the store doesn't sell (like backpacks), the model gives the store-wide number and says that product isn't in the data.

### Stream format

`POST /api/chat` with body `{ "question": "..." }`. Dates always count back from the reference date `2025-10-27`. The response is an `application/x-ndjson` stream:

```json
{"type":"status","message":"Choosing one metric and date range…"}
{"type":"tool_call","id":"…","metric":"customer_mix","tool":"loyalty_rates","startDate":"2025-07-01","endDate":"2025-10-31"}
{"type":"tool_result","id":"…","result":{ … }}
{"type":"status","message":"Writing the answer…"}
{"type":"text_delta","text":"For 2025-07-01 through "}
{"type":"text_delta","text":"2025-10-31, repeat customers…"}
{"type":"answer","text":"…full answer…"}
{"type":"done"}
```

```bash
curl -N -X POST http://localhost:3000/api/chat \
  -H "Content-Type: application/json" \
  -d '{"question":"Are loyal customers returning for back to school and Halloween?"}'
```

The route returns `503` if `OPENROUTER_API_KEY` or `OPENROUTER_MODEL` is missing. OpenRouter 401, 402 and 429 errors are shown in plain words. When both are set, the dashboard's Ask panel uses `/api/chat` and shows the answer as it streams in.

Code: `src/lib/chat.ts` (tools, prompt, SSE parsing, one-call loop) and `src/app/api/chat/route.ts`. Tests: `tests/chat.test.ts` uses a fake OpenRouter stream, so it needs no API key.

## Live acceptance check

After a new deploy, run the acceptance questions against the live URL:

```bash
npm run check:live -- https://<deployment>.vercel.app
# or: LIVE_URL=https://<deployment>.vercel.app npm run check:live
# one question only: npm run check:live -- <url> --only="last week"
```

`scripts/check-live.ts` posts each question in `scripts/acceptance.ts` to `/api/ask-about-orders` and reads the NDJSON stream. For every question it checks:

- **exactly one tool call**, with the expected tool (or none, for ROAS),
- the **exact start and end dates** (from the fixed reference date 2025-10-27),
- the **numbers in the tool result** against the reference numbers,
- that there is a written answer. If the answer doesn't mention a key number (like `543.50`), that's reported as a warning only, because the model's wording varies.

| Question | Expected tool call | Reference numbers checked |
|---|---|---|
| What were sales last week? | `sales(2025-10-20, 2025-10-26)` | total $543.50 |
| How many units did we sell last week? | `units_sold(2025-10-20, 2025-10-26)` | 7 units |
| Sales by week for the last 8 weeks | `sales(2025-09-01, 2025-10-26)` | 8 weeks, $2,310.15 total, last week bar $543.50 |
| How is net sales trending this month? | `net_sales(2025-10-01, 2025-10-26)` | $1,158.11 |
| How many orders did we process per day in October? | `orders(2025-10-01, 2025-10-31)` | 13 orders |
| Show returns by product | `returns_by_product(2025-05-01, 2025-10-31)` | Alpine Down Parka 3, Northridge Insulated Jacket 2, 8 in all |
| Which category gets returned most? | `returned_by_category(2025-05-01, 2025-10-31)` | Outerwear 6 |
| Why are customers returning items? | `returns_by_reason(2025-05-01, 2025-10-31)` | 8 returns |
| Which orders are still unfulfilled? | `fulfillment_status(2025-05-01, 2025-10-31)` | 28 line items, 4 unfulfilled |
| Are loyal customers coming back over back to school and Halloween? | `loyalty(2025-07-01, 2025-10-31)` | 7 repeat, 10 first-time orders |
| What was my ROAS last week? | no tool call | — |

Each run is saved to `live-checks/<timestamp>.json` (and `live-checks/latest.json`), with every question's tool call, numbers, answer and the full event stream. That folder is git-ignored. The exit code is `0` when every question passes, `1` when any fails and `2` when the check couldn't run.

**Protected previews.** Vercel previews are behind Vercel login. The script handles this two ways:

- If you are logged in with the Vercel CLI in this (linked) folder, it falls back to `vercel curl`.
- In CI, set `VERCEL_AUTOMATION_BYPASS_SECRET` (Project Settings → Deployment Protection → Protection Bypass for Automation) and it sends the bypass header.

`npm test` (`tests/acceptance.test.ts`) checks every reference number in the list against the spreadsheet, so the live check can't drift from the data. It also checks that a wrong total, wrong dates, wrong tool or extra call fails.

## Project layout

```
data/store-order-history-2025-05-to-10.csv   source data (unmodified)
src/lib/data.ts          CSV parsing + validation, cached per server process
src/lib/dates.ts         range validation, presets (Last week / This month / …), "today"
src/lib/metrics.ts       one function per metric + registry
src/lib/agent.ts         Claude tool definitions + streaming tool-use loop
src/lib/chat.ts          OpenRouter chat loop (one tool call per question) + merchant chat tools
src/lib/orderAnswers.ts  /ask-about-orders tools, chart type per tool, prompt
src/lib/chatRoute.ts     shared NDJSON streaming handler for the OpenRouter routes
src/app/api/metrics/[metric]/route.ts   GET one metric for an exact range
src/app/api/ask/route.ts                POST a question → NDJSON event stream (Anthropic)
src/app/api/chat/route.ts               POST a question → NDJSON event stream (OpenRouter)
src/app/api/ask-about-orders/route.ts   POST a question → NDJSON stream with chart types
src/app/ask-about-orders/page.tsx       "Ask about orders" chat page
src/app/api/config/route.ts             dataset info + default "today"
src/app/page.tsx         dashboard (range picker + overview cards)
src/components/          MetricCard (KPI / bar / area / table), AskPanel, OrderChart (bar / line / card / table)
tests/metrics.test.ts    rule + data tests against the real CSV
tests/chat.test.ts       OpenRouter chat tests (fake stream, no key needed)
tests/acceptance.test.ts acceptance reference numbers vs the spreadsheet + check logic
scripts/acceptance.ts    acceptance questions, expected tool calls and reference numbers
scripts/check-live.ts    npm run check:live: run the acceptance questions against a deployed URL
tests/orderAnswers.test.ts  chart mapping + new metric totals + chart page stream
```

## Getting started

Requirements: Node.js 20+ and npm.

```bash
git clone https://github.com/MohammedVep/merchant-analytics-dashboard.git
cd merchant-analytics-dashboard
npm install
cp .env.example .env         # add OPENROUTER_API_KEY and OPENROUTER_MODEL
npm run dev                  # http://localhost:3000
```

The overview works without an API key. The chat needs `OPENROUTER_API_KEY` and `OPENROUTER_MODEL` (or `ANTHROPIC_API_KEY` for the Anthropic route). `.env` is git-ignored and is never committed.

### Environment variables

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `OPENROUTER_API_KEY` | For merchant chat | – | OpenRouter API key used by `/api/chat` |
| `OPENROUTER_MODEL` | For merchant chat | – | OpenRouter model ID, e.g. `anthropic/claude-sonnet-5.5` |
| `ANTHROPIC_API_KEY` | For `/api/ask` | – | Anthropic API key (used only when OpenRouter isn't set) |
| `ANTHROPIC_MODEL` | No | `claude-opus-5-5` | Model for the Ask panel |

### Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Development server |
| `npm run build` / `npm start` | Production build / server |
| `npm test` | Runs the rule and data tests (`node:test` via `tsx`) |
| `npm run check:live -- <url>` | Runs the acceptance questions against a deployed URL (see [Live acceptance check](#live-acceptance-check)) |
| `npm run lint` | ESLint |
| `npm run typecheck` | Generates Next route types, then runs `tsc --noEmit` |

## API

### `GET /api/metrics/{metric}?start=YYYY-MM-DD&end=YYYY-MM-DD`

Runs exactly one metric function.

```bash
curl "http://localhost:3000/api/metrics/refunds?start=2025-10-21&end=2025-10-27"
```
```json
{"kind":"kpi","unit":"currency","value":866.15,"metric":"refunds","label":"Refunds",
 "startDate":"2025-10-21","endDate":"2025-10-27","dateBasis":"return_date","rowsMatched":5,"notes":[]}
```

`400` for a bad or inverted range, `404` for an unknown metric.

### `POST /api/ask`

Body: `{ "question": "How did last week go?" }`. Dates always count back from the reference date `2025-10-27`. The response is an `application/x-ndjson` stream of events:

```json
{"type":"status","message":"Choosing metrics and date ranges…"}
{"type":"tool_call","id":"toolu_…","metric":"total_sales","startDate":"2025-10-20","endDate":"2025-10-26"}
{"type":"tool_result","id":"toolu_…","result":{ … }}
{"type":"answer","text":"…"}
{"type":"done"}
```

## Reference numbers (reference date 2025-10-27)

These are checked by `npm test` against the real CSV:

| Range | Total sales | Orders | Refunds (by return date) | Returns |
|---|---|---|---|---|
| Last week, 2025-10-20 → 10-26 | $543.50 | 4 | $792.15 | 4 |
| This month, 2025-10-01 → 10-26 | $2,079.05 | 12 | $920.94 | 5 |
| Full export, 2025-05-01 → 10-31 | $3,098.35 | 20 | $1,116.94 | 8 |

## Limitations

- The merchant chat makes one tool call per question, so a two-period comparison (for example August vs September) needs two questions.
- Customer sales and loyalty rates are store-wide; there's no product or category filter. Loyalty rates count orders, not people, so the chat can't say who ordered twice, 4 times and so on.
- There is one static CSV and no live store connection. "Live" means the Ask panel streams tool calls and cards as they happen.
- Amounts are in the CSV's currency and are shown as USD.
- `is_repeat_customer` is used exactly as exported. Customer status is not recomputed.
