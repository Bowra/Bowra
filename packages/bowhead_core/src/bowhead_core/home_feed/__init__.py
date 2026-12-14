"""Home timeline and Feed: readers over existing records, item state and selection.

docs/sprints/home-feed-2026-12-11/tech-design.md. The Feed and the Home timeline read the source tables on
request; nothing here records events of its own. This package keeps only each person's item state and the
model text written for an item (revision 0257).
"""
