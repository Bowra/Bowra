import pytest
from bowhead_core.membership_import_intent import (
    membership_cleanup_intent,
    membership_receipt_requested,
    membership_removal_targets,
    membership_roster_cleanup_requested,
    membership_space_and_people_requested,
)


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("是我文件传错了。请归档这些空间，再把这些人全部移除。", (None, True, True)),
        ("请把文件里的人移出团队，不要动其他人。", ("remove_team", False, False)),
        ("请根据文件移除团队成员。", ("remove_team", False, False)),
        ("删除这个文件涉及的空间及用户", (None, False, False)),
        ("Delete the Spaces and users in this file", (None, False, False)),
        ("Delete this spreadsheet containing Team users", None),
        ("删除这份文件，里面有空间和用户数据", None),
        ('Delete the users in this file from "Sales"', ("remove_spaces", False, False)),
        ("删除这份文件里已归档空间的用户", (None, False, False)),
        ("Delete spreadsheet users from the archived spaces", ("remove_spaces", False, False)),
        ("附件导错了，请将这些空间归档后移除这些人", (None, True, True)),
        ("删除这个文件涉及的已归档空间", None),
        ("删除这个文件涉及的团队空间", None),
        ("把文件里的人移出团队，再归档这些空间", ("remove_team", False, True)),
        ("移除这个文件涉及的空间", None),
        ("先别归档空间，只从「Sales」移除文件里的人。", ("remove_spaces", False, False)),
        ("不要把文件里的人移出团队。", None),
        ("这个文件的成员都导入成功了么", None),
    ],
)
def test_file_membership_cleanup_scope_is_derived_from_user_text(text, expected):
    assert membership_cleanup_intent(text) == expected


def test_file_membership_status_and_explicit_space_target():
    assert membership_receipt_requested("现在这个文件的成员和空间都导入成功了么")
    assert membership_removal_targets("只从「Sales」移除文件里的人", "ws_current") == {"Sales"}
    assert membership_removal_targets("只从当前空间移除文件里的人", "ws_current") == {"ws_current"}
    assert membership_removal_targets('Delete the users in this file from "Sales"', "ws_current") == {"Sales"}
    assert membership_removal_targets("删除这个文件里的人，范围仅限从「Sales」", "ws_current") == {"Sales"}
    assert membership_removal_targets("分别从「Sales」和从「Support」移除文件里的人", None) == {"Sales", "Support"}


def test_file_rollback_option_requires_both_spaces_and_people():
    assert membership_space_and_people_requested("删除这个文件涉及的空间及用户")
    assert not membership_space_and_people_requested("不要删除空间，只删除文件里的用户")
    assert not membership_space_and_people_requested("删除这个文件涉及的空间里的用户")
    assert not membership_space_and_people_requested("永久删除表格里的归档空间及用户")


@pytest.mark.parametrize(
    ("text", "attached", "expected"),
    [
        ("删除这些用户及空间", True, True),
        ("删除这些用户及空间", False, False),
        ("Delete these users and Spaces", True, True),
        ("按附件归档空间并将用户移出团队", False, True),
        ("删除这些空间的成员", True, False),
        ("删除重复信息，里面有用户及空间", True, False),
        ("删除这些用户及空间授权", True, False),
        ("不要删除这些用户及空间", True, False),
        ("不归档空间，把文件里的用户移出团队", True, False),
        ("永久删除这些用户及空间", True, False),
        ("撤销导入，删除这些用户及空间", True, False),
    ],
)
def test_roster_cleanup_requires_both_effects_and_a_spreadsheet(text, attached, expected):
    assert membership_roster_cleanup_requested(text, has_attachment=attached) is expected
