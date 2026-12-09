Prepared analytical comparisons use `presentation_plan.version=3` with `analytical_views`. Keep one declared `views` entry even for a singleton and omit `binding_id`: the host binds exact original keys. Use `interval_rows` on `force_kind="table"` for grouped range/point rows with aligned detail columns; declare `row_keys`, optional `group_key`, `range`, `points` and `detail_keys`. Use `series_plot` on `force_kind="line"` for explicit numeric/date x, supplied series roles, optional facets and up to two constant prepared summary fields. Declare `x_key`, `x_kind`, `value_key`, `series_key`; x is not another y measure. The analytical profile already declares every plotted and supporting key; omit ordinary columns/axes/group_by for that view. Each range binds existing `lower_key` and `upper_key`, its supplied `kind` and applicable `note_ids`. Scenario roles also cite their supplied assumptions. Do not invent a midpoint, missing bound, scenario, date or interpretation.

Analytical measures require a source evidence note containing a complete JSON `metric_basis` statement: `role`, `measure_keys`, `value_kind` (`amount`, `index`, `rate`), `adjustment` (`nominal`, `real`, `not_applicable`), and positive `index_base` for an index. Copy the exact authorized source statement as the excerpt; a title is not evidence of a common unit/base. A separate supplied range/scenario definition may use another evidence note. Keep the complete dataset (up to 1,200 rows), at most 12 series and six total panels; do not use limits, Top-N, linked focus, windows or players on these profiles. Exact range/key/unit errors require upstream correction or a clearly qualified ordinary chart, never silent stripping of the profile. Whole-view reading guides remain supported.

Choose only the requested features. A regular Table does not need `table_trends`. Native Table trends require an offered frame candidate (one entity key plus ordered time); a month-only CSV has no entity key and uses a regular Table. Date windows are independent of Table trends and work with month-only data. Event/coverage annotations are independent of both.

For a request for regional revenue trends, a trend Table and a shared date control over an original `month,region,revenue` CSV, keep its long rows and missing values. Use a line view `trend` and a Table view `detail`, with `series=["revenue"]`. Include other requested numeric columns in the Table's series. Do not put entity values such as East/West in `series`; the native renderer pivots them. This request's `presentation_plan` can be:

```json
{
  "version": 2,
  "table_trends": [{ "view_id": "detail", "measure_key": "revenue" }],
  "interactions": [{ "preset": "time_window", "view_ids": ["trend", "detail"] }]
}
```

The example is only the plan, not a complete tool call: keep `data_artifact_id`, `title` and requested `views` in the outer add_chart arguments. Omit `view_bindings`; omit `binding_id` in interactions and Table trends unless the host reports ambiguity. Annotation binding IDs remain explicit. Do not add redundant linked_focus just to get a date control. Use the actual column/view keys for the selected dataset. Do not recompute or replace the CSV with a pivot or summary Table to work around authoring errors. A raw Table fallback must identify requested features that remain missing.

Add evidence notes only when needed. Each note's `ref_id` is the Artifact containing its exact excerpt, which may differ from the chart's CSV reference. For an event/coverage annotation, copy the whole source JSON statement, including role, time key, measure keys, dates and text, as the note excerpt; copying only its text field loses the evidence for the date/role. Never change the source reference to make an unverified note pass.

A formatting-normalized note receipt is successful. Fix a rejected plan with the returned path/candidates on the same source; do not rerun sandbox just to reformat a note.
