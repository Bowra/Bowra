"""Recognize file cleanup and receipt questions in the original user request."""

import re

REMOVE_MODES = frozenset({"remove_team", "remove_spaces"})
_REMOVE = re.compile(r"移除|移出|撤销|回退|回滚|删除|踢出|\b(?:remove|undo|roll back|revoke)\b", re.I)
_TEAM = re.compile(
    r"(?:移出|移离|退出|踢出|删除).{0,12}团队|移除团队(?:成员|用户)|从.{0,8}团队(?:中)?(?:移除|移出|删除|踢出)|(?:团队|team).{0,18}(?:成员|用户).{0,8}(?:移除|移出)|\b(?:from (?:the )?team|team members?)\b",
    re.I,
)
_SPACE = re.compile(
    r"(?:移出|移离).{0,12}空间|空间.{0,10}(?:成员关系|归属|授权)|\b(?:from (?:the )?(?:archived )?spaces?|space (?:memberships?|grants?))\b",
    re.I,
)
_UNDO = re.compile(
    r"传错|导错|误导入|(?:撤销|回滚|回退).{0,12}导入|\b(?:wrong file|undo(?: this| the)? import|roll back(?: this| the)? import)\b", re.I
)
_TARGET_SPACE = re.compile(
    r'(?:从|from\s+)(?:空间\s*)?(?:[「“"](?P<name>[^」”"]+)[」”"]|(?P<id>ws_[a-z0-9_]+))|从当前空间|from this space',
    re.I,
)
_ARCHIVE = re.compile(
    r"(?:^\s*(?:请\s*)?|(?:先|再|并|需要)\s*)归档(?!的).{0,50}空间"
    r"|(?:把|将).{0,50}空间\s*(?:先|一起|也)?归档"
    r"|\barchive\b.{0,60}\bspaces?\b",
    re.I,
)
_SPACE_OBJECT = re.compile(
    r"(?:空间|工作区)(?!\s*(?:[内里中]的?|的)?\s*(?:成员|用户|归属|授权))|\bspaces?\b(?!\s+(?:members?|users?|memberships?|grants?))",
    re.I,
)
_PEOPLE = re.compile(r"成员|用户|人员|这些人|这几个人|\b(?:members?|people|users?)\b", re.I)
_ROSTER_TARGET_ZH = r"\s*(?:这些|这批|这几位|这几个人中的|对应的|(?:(?:这[个份])?(?:文件|附件|表格)|表)(?:里|中|涉及|所列)的?)?\s*"
_SPACE_AND_PEOPLE = re.compile(
    rf"(?:删除|移除){_ROSTER_TARGET_ZH}(?:用户|成员|人员|人)\s*(?:以及|及|和|与|、){_ROSTER_TARGET_ZH}(?:空间|工作区)(?!\s*(?:内|里|中|的|归属|授权|成员|用户))"
    rf"|(?:删除|移除){_ROSTER_TARGET_ZH}(?:空间|工作区)\s*(?:以及|及|和|与|、){_ROSTER_TARGET_ZH}(?:用户|成员|人员)"
    r"|\b(?:delete|remove)\s+(?:(?:all|the|these|those|listed)\s+)*(?:(?:users?|people|members?)\s+and\s+(?:their\s+|the\s+)?spaces?\b(?!\s+(?:memberships?|grants?|access))"
    r"|spaces?\s+and\s+(?:the\s+)?(?:users?|people|members?)\b)",
    re.I,
)
_DELETE_PEOPLE_OR_SPACES = re.compile(r"\bdelete\b.{0,80}(?:\b(?:members?|people|users?|spaces?)\b)", re.I)
_DELETE_FILE = re.compile(
    r"\b(?:delete|remove)\s+(?:(?:this|the|that)\s+)?(?:file|spreadsheet|attachment|workbook)\b"
    r"(?!['’]s|\s+(?:members?|people|users?|spaces?)\b)"
    r"|(?:删除|移除)\s*(?:[这那](?:个|份|张)?\s*)?(?:文件|表格|附件)(?!\s*(?:的|里|中|涉及|包含|所列))",
    re.I,
)
_NEGATED = re.compile(r"不要|先别|暂不|不需要|无需|如何|怎么|是否要|\b(?:do not|don't|how to|should we)\b", re.I)
_STATUS = re.compile(
    r"(?:导入|移除|归档|撤销).{0,18}(?:成功.{0,3}[吗么没]|完成.{0,3}[吗么没]|了吗|了么|进度|结果如何|是否完成)"
    r"|(?:查看|查询).{0,12}(?:导入|移除|归档|撤销).{0,8}(?:结果|状态|进度)"
    r"|^\s*(?:did|has|have|status of|check the status).{0,70}(?:import|remov|archiv|rollback)",
    re.I,
)


def membership_receipt_requested(text: str) -> bool:
    return bool(_STATUS.search(text) and re.search(r"成员|用户|人员|这些人|空间|工作区|团队|\b(?:team|spaces?|members?|people|users?)\b", text, re.I))


def membership_roster_cleanup_requested(text: str, *, has_attachment: bool = False) -> bool:
    """Recognize direct Space archival and Team removal from a spreadsheet."""
    if _NEGATED.search(text) or _UNDO.search(text) or membership_receipt_requested(text):
        return False
    if re.search(
        r"(?:不|别|禁止)\s*(?:(?:把|将).{0,40})?(?:归档|删除|移除|移出)|\b(?:never|not to|without)\s+(?:archiv\w*|delet\w*|remov\w*)", text, re.I
    ):
        return False
    if re.search(r"永久删除|彻底删除|物理删除|已归档|\b(?:permanent(?:ly)?|irreversibly|archived|ccd_[a-z0-9_]+)\b", text, re.I):
        return False
    if _SPACE.search(text) or _TARGET_SPACE.search(text) or not _removal_command(text):
        return False
    archive = _ARCHIVE.search(text) or re.search(r"归档(?!的).{0,50}(?:空间|工作区)", text)
    return bool(
        (has_attachment and _SPACE_AND_PEOPLE.search(text))
        or (archive and _TEAM.search(text) and (has_attachment or membership_cleanup_mentioned(text)))
    )


def membership_cleanup_mentioned(text: str) -> bool:
    return bool(
        _removal_command(text)
        and (
            _UNDO.search(text)
            or re.search(
                r"文件|附件|表格|表里|表中|按表|这批|这些人|这几个人|\b(?:file|sheet|workbook|spreadsheet|xlsx|csv|these people|these users|these members)\b",
                text,
                re.I,
            )
        )
    )


def membership_cleanup_intent(text: str) -> tuple[str | None, bool, bool] | None:
    if membership_receipt_requested(text) or not membership_cleanup_mentioned(text):
        return None
    clauses = _affirmative_clauses(text)
    if not any(map(_removal_command, clauses)):
        return None
    commands = " ".join(clauses)
    team = any(_TEAM.search(clause) for clause in clauses)
    space = any(_SPACE.search(clause) or _TARGET_SPACE.search(clause) for clause in clauses)
    undo = bool(_UNDO.search(commands))
    archive = any(_ARCHIVE.search(clause) for clause in clauses)
    if _SPACE_OBJECT.search(commands) and not (space or undo or _PEOPLE.search(commands) or (archive and team)):
        return None
    mode = "remove_team" if team and not space else "remove_spaces" if space and not team else None
    return mode, undo, archive


def membership_space_and_people_requested(text: str) -> bool:
    commands = " ".join(_affirmative_clauses(text))
    return bool(
        _SPACE_OBJECT.search(commands)
        and _PEOPLE.search(commands)
        and not re.search(r"永久删除|彻底删除|物理删除|\b(?:permanently|irreversibly)\b", commands, re.I)
    )


def _affirmative_clauses(text: str) -> list[str]:
    return [clause for clause in re.split(r"[,，。；;\n]+", text) if not _NEGATED.search(clause)]


def _removal_command(text: str) -> bool:
    return bool((_REMOVE.search(text) or _DELETE_PEOPLE_OR_SPACES.search(text)) and not _DELETE_FILE.search(text))


def membership_removal_targets(text: str, current_space_id: str | None) -> set[str]:
    clauses = _affirmative_clauses(text)
    if not any(map(_removal_command, clauses)):
        return set()
    return {target for clause in clauses for match in _TARGET_SPACE.finditer(clause) if (target := match["name"] or match["id"] or current_space_id)}
