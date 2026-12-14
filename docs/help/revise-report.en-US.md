# Revise an existing report

You can ask what an existing report says without requesting a revision. Name the section you mean. If its saved text or source is unavailable, provide the relevant passage; a brief chat summary may omit qualifications from the report.

KPI cards are optional. You can ask for only the chart, specify a few useful KPI cards, or say “Do not add KPI cards.” A minimal report does not need extra KPI cards or additional analytical sections. State whether existing cards should stay when revising an earlier report.

A new Table shows every column of the selected result unless you name the columns to show. Named columns keep your order, including constant values. For a plot, state the horizontal field, value fields and grouping (or “no grouping”); for example, “Decile on the horizontal axis, hospital count on the vertical axis, grouped by region.” Numeric Decile values remain categories when you request a category axis. Missing fields or unsupported shapes produce an explanation instead of a guessed plot. Request sorting, aggregation or Top N in data preparation; the renderer does not silently shorten the prepared result. A line, bar, horizontal bar, area or stacked bar chart drawn from named fields switches among these types with its type button or in chart settings, offering the same types as a request in Chat. A view in a composed figure, or a chart showing only part of its data, keeps its type. A chart placed within the report text offers the same type button, chart settings and title editing; Undo does not reverse these chart edits, so change the type or setting back instead. For another chart type or different fields, ask in Chat with the intended fields; the menu does not guess new bindings. Existing charts keep their saved behavior until you request a new revision.

When requesting a new chart, you can ask to hide its legend or show or hide data labels. In a combined figure, identify the individual view when you want a different choice for one chart. A single-series chart may omit its legend automatically.

When the canvas already has a report, you can keep asking for changes in the same chat, and Bowra revises the existing report instead of writing a new one.

New report attribution uses the Community name, Bowra. Existing saved reports and text supplied by you keep their original content.

Some deployments don't revise reports in place yet: if a new report appears on the canvas after your follow-up request and the original moves into “N earlier reports in this session”, the current deployment writes a new report each time and the approach below doesn't apply. In that case, state the full scope and content you want in your request.

Common requests:

- Change the scope: “Change the report to cover January to June 2026.” The body, key metric cards, and charts are updated to the new scope together, and report and chapter titles that mention the old scope are changed as well.
- Change only one part: “Change only chapter 3 to January to June and leave the rest.” Chapters you didn't mention and the overall conclusion at the end stay as they are; if they no longer match the new scope, the reply tells you where.
- Change a chart: “Keep only the top 10 in the store ranking chart” or “Remove the monthly trend chart.”
- Add content: “Add a section comparing revenue by city.” New content is added after the existing report.
- Write a separate report: “Leave the original report as it is and write a separate one for January to June.” The original stays on the canvas and is not collapsed; later changes apply to the newest report. When you export the canvas, both reports are included.

A revision adds to the report's Sources only data it newly fetched. Changing a chart's type, colors or wording keeps the existing Sources unchanged.

## Edit text and use AI rewrites

Choose **Edit this report** to edit text directly. Select a passage or open a prose block’s AI action, then choose a rewrite option or enter an instruction such as “Expand the explanation using only these facts.” On a phone, open the prose block’s **More** menu and choose **Edit with AI**. The input shows the chapter title and a short target excerpt; check it before sending. Pure text blocks can be rewritten whole. If the block contains charts, tables or code, choose one of the eligible prose paragraphs; a single eligible paragraph is selected automatically. Only that passage changes. If the target changes or validation fails, your instruction stays available. Selections are limited to 12,000 characters and instructions to 1,000. This action does not recalculate chart data.

The highlighted candidate is a preview. Choose **Accept** to replace the original, or **Undo rewrite** (or press Esc) to keep it. **Stop** (or Esc) cancels generation. These buttons sit at the bottom of the report area, so they do not cover the text. Accept or revert before finishing editing, exporting, or leaving the report. One Undo restores the accepted passage. If the selected text changes while rewriting, select it again instead of applying the old candidate.

Select text within one prose block, excluding charts, tables, and code. Interrupted or empty responses preserve your original; retry or close the message and continue editing.

The toolbar's **Shorten** and **Formal** only change the wording; they do not remove content. An instruction you write can ask for cuts, such as “Remove the second sentence” or “Cut this to half,” and AI removes that content, but it never adds or changes facts, numbers or source references. Removed numbers or references also trigger the review notice; before accepting, check that only what you meant to remove is gone. Expansion explains the selected text; it does not fetch new facts or recalculate chart data. If numbers, dates or source references change, a notice asks you to compare the candidate with the original before accepting. Formatting changes can also trigger this notice; its absence does not prove the content is correct. Accepted line breaks remain visible after saving and reopening. To change a chart's data or analysis, ask in Chat or use the chart's **Ask about this chart** action when available.

If the report changed while you were editing, saving may show a conflict. **Reload** discards the conflicting local edit and loads the latest saved report. Choose **Keep mine** only if you intend to replace the saved content in the conflicting section with your edit.

## Where replaced or removed charts go

When a new chart replaces an old one, or you ask to remove a chart, the old chart is not deleted permanently. It moves to the “charts tucked away” section at the end of the report; expand it to see those charts again.

## Notes

- If an AI rewrite reaches the model output limit, the incomplete rewrite is removed and your original passage is kept. Select a shorter passage and try again.

- Hover, pinned details and ordinary Tables show readable unabridged values: money uses up to two decimal places, other decimals up to four, and declared percentages up to two. Unnecessary trailing zeroes are removed, except that every value in a Table column uses the same number of decimals (the most that column needs), so decimal points line up: 3,900,108.30 above 3,315,029.44. Hover uses its column's decimals too. Small nonzero values remain visible; an explicitly requested integer display rounds to integers. Pinned details and Tables convert known monetary scales to the base unit: 0.0009 hundred-million yuan reads as 90,000 yuan, with the Table unit stated in its header. Hover keeps the unit the data was given in (0.0009 hundred-million yuan); in such a unit it rounds to two decimals, keeping up to four for a value under 1. Source downloads retain the supplied data. If an integer is too large to plot exactly, use Table to retain its exact digits.
- You can request an explicit number of decimal places (up to 12), with fixed trailing zeroes or a maximum precision. This changes how available numbers are read; it does not recompute the analysis or recover digits rounded by the source. A missing percent shape or currency remains unspecified rather than being guessed from a column name. Cards use readable magnitudes; axes preserve the differences in their plotted ranges. Saved views keep known precision and currency through normal settings edits and reload.

- Reported events and partial-period qualifications appear only when the source explicitly supplies their dates and applicable measure. Open the remark to check its original values and cited source. Missing rows alone do not imply incomplete reporting.
- Beside an available time window or frame selector, choose **Enter date** to type an existing period. Use the displayed format. An unknown date or reversed range leaves the view unchanged; choose **Apply**, press Enter, or cancel with Escape.
- Eligible Tables can show each entity’s start/end values, absolute change and a small trend. Rows use the same periods and scale; missing endpoints remain missing, and percentage changes are in percentage points. Activate a trend to read that entity’s original rows. Use the existing More menu to switch between **Show original rows** and **Show trends**. Sorting and drilling are temporary; canonical report export uses the authored summary, while CSV follows the displayed table.

- In compositions with supported original-observation bindings, click a mark, Table row or annotation caption to keep that row's original values open. Each measure retains its own unit. Narrow screens use a bottom detail sheet; press Escape or Close to return. Sorting preserves the original row identity; scope or revision changes may close the details.
- Reading steps linked to an existing annotation open the same details. Interval annotations show supplied endpoint values without calculating a period total. Details show the selected measure’s definitions; a remark with an explicit citation shows its cited source text. This does not establish causality. Asking a follow-up remains a deliberate action; browsing or dismissing details does not save a report edit.
- New compositions use equal-width columns for peer analyses. A primary chart with supporting detail can use a wider main column. Narrow canvases stack views in reading order. To change an existing composition, open its chart settings in edit mode and choose the layout; save to apply it.

- For a new presentation from confirmed content, request an editable PPTX and specify the slide count and content. A successful reply includes a downloadable file card; download it there or from Results. An additional Canvas report is not required.

- Standard PPT downloads follow the report content instead of filling a fixed seven-slide sample deck. Long text and tables continue onto additional slides, and chapter headings appear on divider slides. If the standard fallback cannot reproduce a chart, it includes a data table and an explanation; unavailable images or interactive content are marked in the deck. This is a paginated presentation, not a pixel-identical copy of the canvas.

- The reply says honestly what changed in this round and which charts were tucked away. If an old chart is still in the report, or a key metric card still has a number that wasn't updated to the new scope, the reply tells you that too.
- When you change only one part, the summary conclusion at the end isn't updated. If you want the conclusion updated to the new scope as well, say so explicitly.
- If the part you name doesn't match the report (for example, you ask to change chapter 5 of a four-part report), Bowra does not guess by position: it asks which part you mean. If it changes a part under a different name, or adds the content as a new section instead, the reply says so. Naming the chapter is the most reliable, for example "change only the category chapter".
- To fix a file delivered earlier in the chat, such as charts in an HTML report or a column in a spreadsheet, name the file and the part to change. Bowra writes a new version of that file with the same name, and the reply names it. The canvas report's text stays as it is; a section that embeds this HTML file switches to the new version and says "Updated to version N". Results lists the file once and opens its latest version, and earlier file cards in the chat open the latest version too. If Bowra cannot match what you named to the canvas report, its question also lists the files delivered earlier in the chat.

- Where a document draft offers an edit action, selecting it puts the draft target beside your instruction in the input. Check the target before sending. Existing unsent content is kept and must be handled before another target can be added. Removing the target keeps your text; the next message is then an ordinary request. Closing the draft view does not cancel or publish it. If sending is awaiting recovery, check that result before starting another request. The input may show the saved instruction and exact draft identifier while editing is locked. Switching the open Canvas does not change this target.

- To revise a private document, open the draft from the **+** menu in the tab bar, then choose **Revise in Chat** when available. Describe your changes in the existing input and send. Switching or closing document Tabs does not change the input target. The new draft still needs review and separate publication confirmation. After you send, a receipt under your message shows which draft the new version is based on; when it is ready it reads **Draft N is ready** with **Review in Canvas**. The original draft is always kept.

- When supported by the document workflow, a ready draft opens in the same Canvas after an access check. If you are viewing another object or writing the next message, the draft stays in the background. Select it when ready, or use the **+** menu in the tab bar to reopen it. Opening or reconnecting never confirms publication.

- If the original request or attachments become unavailable during this check, check your access to the files and attach them again if needed before resending. The old proposed file action will not continue on changed inputs.

When requesting a new PPTX, specify the points for each slide. Supplied list items remain separate editable bullet paragraphs in the presentation.

## Read on a phone and verify values

A link to a report, file or code result opens Results directly on a phone. Choose Conversation to return to the chat. In report reading, use **More → History** for earlier revisions on both desktop and phone. The document toolbar groups navigation, editing, export, sharing, status and the source summary. Its More menu separates document actions, review/status actions and destructive actions; available actions still depend on your access.

- On a narrow chart, fewer dates or numeric labels may be printed to leave room for series identity. All observations remain available through the existing exact-value details and Table. A visible legend identifies lines when endpoint names cannot fit.
- Shared time-window controls appear before the charts they affect. The range explanation states which views change and what the export includes.
- When source values use a different scale, the table explains its displayed unit and the source unit. For example, a source value in ten-thousand yuan may appear as a full yuan amount in Table. Source inspection preserves the supplied values; a missing conversion note does not prove that unspecified units are equivalent. Columns with the same unit explanation share one note; when every value column shares it, the note no longer lists each measure.
- Use **Show all rows**, then **Collapse**, to return from a long table without fetching the same rows again. Interactive remarks offer **Details**; keyboard instructions appear when an interactive chart receives keyboard focus.
- In manual editing, **Done** saves pending input, including text that still has focus. A failed save keeps editing available. Browser refresh/close protection also includes pending input and saving; wait for **Saved** before leaving.

Community document Skills create new basic files. They do not provide the private PowerPoint template-draft review/publication workflow. Canvas report revisions and ordinary report exports retain their own controls.

## Share a report and its files

You can keep using a report link shared before a change of role. Open it again to check your current access. If the report was shared with a group, the next person in the role can use the same link once they join the group. Someone who leaves the group can still read the report if they have separate access.

Open **Share** from the report library or report toolbar to inspect the audience, share with permitted recipients or revoke access. Recipients must sign in and have access within your Team; copying a link alone does not give them permission. Direct file sharing does not yet have an interface.

If sharing is disabled for your deployment, you can still inspect or revoke shares you are allowed to manage, but cannot add recipients or expand the audience. Existing shares are suspended and may resume if the deployment administrator enables sharing again. If availability cannot be verified, reopen the dialog to retry; existing shares remain manageable.

A report may reference a file shared with its author by someone else. Report recipients need their own access to that original; otherwise that file is unavailable while the rest of the report remains readable. Ask the file owner to grant appropriate access. Authorized HTML keeps its normal interaction and original download. Revocation prevents subsequent authorized reads; it cannot recall downloaded files or erase content already open in a browser.

While preparing a document draft, the assistant may calculate or check the complete data you supplied before making the edits. A calculation result is not a ready draft. Review the generated document, its figures and its sources before confirming publication.

## Find and manage reports

If your sidebar shows **My Results**, select **Reports** to browse reports in the current Space. Search the title, body or source conversation. Use **Filters** to search all Spaces, find archived reports or include empty ones. Reports others shared with you appear under **Shared with me**.

Select a title to read it. On a keyboard, press Enter to move to the reader, then Escape to return to the list. To revise your report, choose **Edit in conversation**. On a phone, look under **More**. Marking a report reviewed keeps it open even when the list reorders. **Export** creates a new file. For an existing delivery, switch to **Delivered files**. On a phone, choose **Back to list** to return to the search. Before deleting a report, check whether the confirmation includes the conversation.

If your sidebar still shows **My Reports**, follow these steps.

Open **My Reports** from the sidebar. Search, filter by Space, or change the sort. Turn on the empty-report filter if you are looking for a report without generated content. Use **Shared with me** to find reports others gave you access to.

Open a report by its title. The row actions can offer sharing, downloading, updating status, and deleting. Open **Share** to add recipients or copy the report link. On a phone, look in the row’s **More** menu. When deleting a report, check whether the confirmation also selects the associated conversation.

Standalone files stay in **Files** and the original conversation’s **Results**. **My reports** lists Canvas reports.
