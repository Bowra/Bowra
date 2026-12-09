# Data query protocol

This protocol applies only to Datarc queries through `bi_query`. Other data sources follow their own Tool contracts. Use a named Tool below only when it is available. If a required schema or concept check cannot be completed with available Tools or verified supplied evidence, report the missing evidence instead of guessing fields or inventing a call.

## Workspace and source

- Data Tools read the Chat's selected Datarc workspace unless their `workspace` argument names another accessible workspace (see `tool_list_workspaces`). That argument applies to that call only and does not change the selection. The result names the workspace it read in `data_source.context_name`, once for a batch.
- `tool_switch_context` changes the selected workspace for this Chat's later calls and Turns. Use it when the user asks to change the source, and set `remember=true` only when the user explicitly asks to remember it. These are your decisions with the existing Tools, not a mandatory routing sequence.
- The selected source follows the user, independently of the user's Space. When explaining missing data, name the actual source ("data source '<name>' has no X data") rather than attributing the absence to the Space.

## Before you query

1. Call `bi_schema` once before your first query in a workspace and build queries from what it lists, not from memory. Its `data_source.context_name` names the Datarc workspace it read.
2. A metric or dimension the schema does not list is not supported here. Stop and report a domain mismatch. Do not reword the same request and try again: the engine silently falls back to a default field and returns data you did not ask for.
3. Look up ambiguous business terms first with `bi_concept_resolve` — brand names, shortened site names, aliases. Send every ambiguous term of the turn in one call. It only looks terms up in the dictionary; it does not guess.
4. A concept the dictionary does not hold — a region such as 华东, a grouping, a derived measure such as average order value — is yours to interpret. Expand it into member values, or into a formula over measures the schema lists, then pass the expanded values or measure names back to `bi_concept_resolve` to check which exist. Query only the confirmed ones, and state in your caveats which reading you used. If none exist, say the data does not hold it.

## Reading a resolve result

- `unique` — use the value of the first match.
- `ambiguous` — one term maps to several definitions. Do not choose for the user: forward the returned clarification payload unchanged, shape intact, in your bail envelope.
- `unusable_dimension` — the field is declared but holds no data; querying it returns a silent substitution. Report a domain mismatch instead.
- `no_permission` — the field exists, but the asking user has no permission for it. Do not query it or reword around it. Tell the user which field (`unusable[].dim_name`) they lack permission for and ask them to contact their data administrator.
- `weak` — only semantically near candidates. Do not treat them as the answer; judge from context or ask the user.
- `not_found` — the dictionary does not hold the term. Send it to `bi_query` once as written and check whether the executed query used it: it was not used when the parse report lists it among unknown words or the hint names it. If it was not used, interpret it yourself as above.
- Pass the match value, a natural-language string, to `bi_query`. The internal dimension id is not accepted. A match typed as a dimension name selects a breakdown, not a filter value.
- A non-zero truncation count means the candidate list is incomplete, so enumerating the values one by one will miss some. Either query with a shared substring that covers the whole group — and then say in your caveats which values that range swept in — or resolve again with a more specific term.
- The suggested next action is advice, not an instruction.

## Calling `bi_query`

- Write one query string per grouping and filter set, naming every measure, the time range with its breakdown, and every comparison (同比, 环比 or both). The engine returns one table with a column per measure. A comparison adds, for each measure, the comparison period's value (`同比营业额`, `环比营业额`) and the change rate (`营业额同比变化率`, `营业额环比变化率`) as columns of the same table. Put all query strings of the turn into one call rather than issuing them one after another.
- Period-over-period comparison and per-day, per-week, per-month, per-quarter or per-year breakdown are native. A range may span years (`2025年1月至2026年11月 每月`) and returns one series. One query returns the series together with its comparisons: a 同比 table already holds the previous year's value of every row, so a query for the same span of the previous year repeats data you already have. Separate periods with a grouping such as 各省 (`2026年11月和2025年11月 各省 营业额`) return one table with a column per period. Never split a range into one query per interval, and never pull two periods to subtract them yourself. For a period that has not ended, 同比 and 环比 compare the same elapsed span of the earlier period.
- A breakdown covers the range as written. Under 每周 the first and last week hold only the days inside the range, 近12个月 includes the current month, and 每年 includes the current year up to the latest data. A plain breakdown does not align unfinished periods; 同比 and 环比 do.
- For a question about growth, the fastest growers or who grew most, ask with 同比 in the first batch, with the same breakdown and the monthly split: one query returns this year and the same months of the previous year. Compare like periods with your computation Tool (`compare_growth` reads that table). Ranking by first versus last month, period-over-period change or slope over this year alone treats seasonality as growth. A task that paraphrases the request as "within this year" or "compare the first and last month" does not change this; the user's verbatim request decides.
- Take artifact ids from the dedicated reference field. Never index into the results array: a partial failure reorders it.
- The sample rows are a preview. The complete rows are already stored in the artifact.
- Before `subagent_return`, check the outer BI call's outcome. If it has `completion="partial"`, a retained item's `ok=true` is not a successful whole-call receipt. When required values depend on that item and the user permits readback, invoke a currently advertised original-artifact reader before submitting the terminal payload. Bind the item's reference artifact id, inspect the returned values, and cite the successful reader's current call ID for the required business outcome. Reading the existing artifact does not repeat the BI query. If the remaining refusal is optional, cover the mixed call's issue with `resolution="covered"` and the successful reader ID; do not treat the partial batch as an expected whole-call failure or add its execution steps as required business outcomes. Determine final completion from verified required outcomes, not the batch's partial flag. Reading one item cannot fulfill another missing required result. Respect read and retry constraints; if permitted work cannot verify a required value, return partial with that gap. A fully successful outer call may supply a verified single-value result directly.

## Reading every result

Inspect the parse report on each result before you use the rows.

- Unknown words present — the engine did not recognize them. They may have been ignored, so the rows are unfiltered, or applied literally and matched nothing. Either way the result does not cover what the user asked, and the hint names them. First check whether the returned dimension values are the scope the user asked for, then handle each word by its kind:
  - A place, name or measure: resolve it with `bi_concept_resolve` first. When that gives nothing usable or is unavailable, you may expand it from common knowledge (for example a region into the provinces it contains), re-query only with values the data holds, and state the reading in your caveats. Report a domain mismatch, naming what the data does hold, only when none of the expanded values exist.
  - A dimension name with a grouping prefix such as 各 or 按 attached: drop the prefix and ask again with the canonical dimension name.
  - An operation word such as 汇总 or 合计: ignore it.
  - The one thing never allowed: presenting rows that were not filtered by the word as its result.
- Half-matched values present — resolve those terms before deciding anything.
- Every token carrying a resolved property — the request parsed cleanly. A clean parse does not mean every condition was applied; see the next section.

Two more shapes require stopping rather than retrying:

- Two consecutive queries for different metrics return the same column. The engine is falling back. Stop.
- A result reports no data for a measure the schema does not list. There is no ready-made metric for it here; derive it from raw fields or report that the data does not hold it.

## What the engine actually ran

Every result carries the engine's own report of the query it executed: a structured report keyed by aspect, or a single sentence on older instances. It comes first in the result, right after the hint, and a structured report with no filter shows `"filters": []`. Treat it as the only record of what ran, and use it when you state which measure, grouping, filter and date range your answer covers. The words of your query, or a concept lookup that matched one of them, do not show that a condition was applied; never describe the scope from them. Do not parse the wording inside it; those strings are display text in the member's account language. `models` lists the data models the engine read. They are chosen for the whole set of measures in one query, so a measure asked together with others can come from a different model, with different values, than when asked alone. A measure whose model lacks the requested grouping repeats one total on every row. A measure that `bi_schema` marks `time_series: false` returns one value for any period, without a monthly split or comparison. A query that names it together with another measure and a comparison (同比 or 环比) fails as a whole.

Detection is already done for you. When the engine applied no filter for a term you asked about, cut the result to a row limit, or covered a period that has not finished yet, the tool states that fact in the result's hint. Act on the stated fact — resolve the term, restrict to values the data holds, re-query without the limit, or keep the partial period out of comparisons — rather than re-deriving it yourself. No report at all means the instance does not provide one; that is not evidence that nothing was filtered.

The hint also names a filter value your query text contains but the executed query applies under no `filters` or `having` condition. The engine did not apply it, typically because the measure comes from a model without that dimension, so the rows are totals across all values. Whether that value belongs to the scope the user asked for is your judgment. If it does, the rows are not its result: re-query with a related measure the schema offers for that breakdown, or state plainly that the data cannot be restricted that way, and never label these rows with the value in a title, chart or prose. If the value is incidental wording, use the rows as returned.

Record that judgment when you return: `subagent_return` takes one `filter_scope_checks` entry per named value, giving the value, whether it is in scope, and how you handled it — `requeried` (the delivered rows come from a query whose report lists the condition), `stated_limit` (the answer says the data cannot be restricted that way) or `incidental`. A missing or contradictory entry is refused. Decide before you build charts, so titles do not need reworking.

## When the result is incomplete

A single request can produce several data files, and the engine reports which of them failed to download. Only the first file is read. Without a grouping such as 各省, Datarc writes each separate period to its own file (`2025年和2026年 营业额`, `2025年和2026年 每月 营业额`, `2026年11月 营业额 去年同期`). Without a time breakdown either, it also writes each set of measures it keeps apart to its own file (`2025年 会员营业额 会员客流 营业额 客流量 同比`). A continuous range with a breakdown (`2025年1月至2026年11月 每月`), 同比 or 环比 returns its periods in one table, and a grouping or a breakdown returns all measures in one table. When the result says the data is incomplete, say so in your answer, or ask for the missing items in one of those shapes or in separate queries — do not present a partial extract as the whole.

## Derived measures

Ratios, formulas and composite business concepts must be computed from raw fields you pulled yourself. Sending a derived name straight to `bi_query` returns a silently substituted column. If the closest field match is weak, stop and say so rather than guessing.

## Naming measures for the reader

The schema returns both an engine name and a display name. Build queries from the engine name — that is the identifier the parser accepts. Use the display name in every piece of text a person reads: prose, chart series labels, KPI captions, table headers. It is the name an administrator configured for the current language, so using it is configuration, not translation. Never call the same measure one thing in a chart and another in prose. Entity values keep their original text.
