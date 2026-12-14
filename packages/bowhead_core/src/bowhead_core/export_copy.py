"""Fixed copy that the exporters write into PDF, PPTX and XLSX files.

Every key has a real text in each supported presentation locale. The export's locale is
``ExportIR.document.locale`` (the requester's locale frozen in the export snapshot); unknown
locales use the English default through ``resolve_presentation_locale``. Report content keeps
its own language; only these labels follow the export locale.
"""

from __future__ import annotations

from bowhead_core.presentation_locale import SupportedPresentationLocale, resolve_presentation_locale

_EXPORT_COPY: dict[str, dict[SupportedPresentationLocale, str]] = {
    # PPTX cover and document properties.
    "executive_summary": {
        "en-US": "Executive summary",
        "zh-CN": "管理层摘要",
        "de-DE": "Management-Zusammenfassung",
        "fr-FR": "Synthèse pour la direction",
        "es-ES": "Resumen ejecutivo",
    },
    "full_report": {
        "en-US": "Full report",
        "zh-CN": "完整报告",
        "de-DE": "Vollständiger Bericht",
        "fr-FR": "Rapport complet",
        "es-ES": "Informe completo",
    },
    "executive_summary_eyebrow": {
        "en-US": "MANAGEMENT BRIEF",
        # The Chinese deck has always used the English eyebrow as a cover style element.
        "zh-CN": "MANAGEMENT BRIEF",
        "de-DE": "MANAGEMENT-BRIEFING",
        "fr-FR": "NOTE DE SYNTHÈSE",
        "es-ES": "RESUMEN PARA LA DIRECCIÓN",
    },
    "full_report_eyebrow": {
        "en-US": "FULL CANVAS REPORT",
        "zh-CN": "FULL CANVAS REPORT",
        "de-DE": "VOLLSTÄNDIGER BERICHT",
        "fr-FR": "RAPPORT COMPLET",
        "es-ES": "INFORME COMPLETO",
    },
    "executive_summary_subject": {
        "en-US": "Canvas executive summary",
        "zh-CN": "Canvas 管理层摘要",
        "de-DE": "Management-Zusammenfassung der Arbeitsfläche",
        "fr-FR": "Synthèse du canevas pour la direction",
        "es-ES": "Resumen ejecutivo del lienzo",
    },
    "full_report_subject": {
        "en-US": "Full canvas report",
        "zh-CN": "Canvas 完整报告",
        "de-DE": "Vollständiger Bericht der Arbeitsfläche",
        "fr-FR": "Rapport complet du canevas",
        "es-ES": "Informe completo del lienzo",
    },
    "no_exportable_content": {
        "en-US": "This report has no content to export yet",
        "zh-CN": "该报告当前没有可导出的内容",
        "de-DE": "Dieser Bericht enthält noch keine exportierbaren Inhalte",
        "fr-FR": "Ce rapport n'a pas encore de contenu à exporter",
        "es-ES": "Este informe aún no tiene contenido para exportar",
    },
    # PPTX slide labels.
    "report_highlights": {
        "en-US": "Report highlights",
        "zh-CN": "报告要点",
        "de-DE": "Kernpunkte des Berichts",
        "fr-FR": "Points clés du rapport",
        "es-ES": "Puntos clave del informe",
    },
    "technical_appendix": {
        "en-US": "Technical appendix",
        "zh-CN": "技术附录",
        "de-DE": "Technischer Anhang",
        "fr-FR": "Annexe technique",
        "es-ES": "Anexo técnico",
    },
    "appendix": {
        "en-US": "Appendix",
        "zh-CN": "附录",
        "de-DE": "Anhang",
        "fr-FR": "Annexe",
        "es-ES": "Anexo",
    },
    "interactive_content": {
        "en-US": "Interactive content online",
        "zh-CN": "在线交互内容",
        "de-DE": "Interaktive Inhalte online",
        "fr-FR": "Contenu interactif en ligne",
        "es-ES": "Contenido interactivo en línea",
    },
    "key_metrics": {
        "en-US": "Key metrics",
        "zh-CN": "关键指标",
        "de-DE": "Kennzahlen",
        "fr-FR": "Indicateurs clés",
        "es-ES": "Indicadores clave",
    },
    "data_details": {
        "en-US": "Data details",
        "zh-CN": "数据明细",
        "de-DE": "Datendetails",
        "fr-FR": "Détail des données",
        "es-ES": "Detalle de los datos",
    },
    "key_charts": {
        "en-US": "Key charts",
        "zh-CN": "核心图表",
        "de-DE": "Zentrale Diagramme",
        "fr-FR": "Graphiques clés",
        "es-ES": "Gráficos clave",
    },
    "recommendations": {
        "en-US": "Recommendations",
        "zh-CN": "行动建议",
        "de-DE": "Empfehlungen",
        "fr-FR": "Recommandations",
        "es-ES": "Recomendaciones",
    },
    "sources": {
        "en-US": "Sources",
        "zh-CN": "来源",
        "de-DE": "Quellen",
        "fr-FR": "Sources",
        "es-ES": "Fuentes",
    },
    "sql_and_code": {
        "en-US": "SQL and code",
        "zh-CN": "SQL 与代码",
        "de-DE": "SQL und Code",
        "fr-FR": "SQL et code",
        "es-ES": "SQL y código",
    },
    # Content that a static file cannot carry.
    "interactive_fallback_message": {
        "en-US": "Please view the interactive content in the online report",
        "zh-CN": "请在在线报告中查看交互内容",
        "de-DE": "Bitte öffnen Sie die interaktiven Inhalte im Online-Bericht.",
        "fr-FR": "Consultez le contenu interactif dans le rapport en ligne.",
        "es-ES": "Consulte el contenido interactivo en el informe en línea.",
    },
    "unsupported_section_title": {
        "en-US": "Unsupported section: {kind}",
        "zh-CN": "不支持的分节：{kind}",
        "de-DE": "Nicht unterstützter Abschnitt: {kind}",
        "fr-FR": "Section non prise en charge : {kind}",
        "es-ES": "Sección no compatible: {kind}",
    },
    "unsupported_section_message": {
        "en-US": "This content can't be exported reliably yet. View it in the online report.",
        "zh-CN": "此内容暂无法可靠导出，请在在线报告中查看",
        "de-DE": "Dieser Inhalt lässt sich noch nicht zuverlässig exportieren. Öffnen Sie ihn im Online-Bericht.",
        "fr-FR": "Ce contenu ne peut pas encore être exporté de façon fiable. Consultez-le dans le rapport en ligne.",
        "es-ES": "Este contenido aún no se puede exportar de forma fiable. Consúltelo en el informe en línea.",
    },
    "dataset_unavailable": {
        "en-US": "The original dataset has changed or is unavailable. Saved observations remain readable; linked exploration is unavailable.",
        "zh-CN": "原数据已变化或当前不可访问；此处保留已保存的观测，联动不可用。",
        "de-DE": "Der ursprüngliche Datensatz hat sich geändert oder ist nicht verfügbar. Gespeicherte Beobachtungen bleiben lesbar; die verknüpfte Analyse ist nicht verfügbar.",
        "fr-FR": "Le jeu de données d'origine a changé ou n'est pas disponible. Les observations enregistrées restent lisibles ; l'exploration liée n'est pas disponible.",
        "es-ES": "El conjunto de datos original ha cambiado o no está disponible. Las observaciones guardadas siguen siendo legibles; la exploración vinculada no está disponible.",
    },
    "note_unavailable": {
        "en-US": "The original note has changed or is currently unavailable",
        "zh-CN": "说明原文已变化或当前不可访问",
        "de-DE": "Die ursprüngliche Notiz hat sich geändert oder ist derzeit nicht verfügbar",
        "fr-FR": "La note d'origine a changé ou n'est pas disponible pour le moment",
        "es-ES": "La nota original ha cambiado o no está disponible en este momento",
    },
    "annotation_prefix": {
        "en-US": "Annotation",
        "zh-CN": "图中备注",
        "de-DE": "Anmerkung",
        "fr-FR": "Annotation",
        "es-ES": "Anotación",
    },
    # XLSX document properties.
    "data_workbook_subject": {
        "en-US": "Canvas data workbook",
        "zh-CN": "Canvas 数据工作簿",
        "de-DE": "Daten-Arbeitsmappe der Arbeitsfläche",
        "fr-FR": "Classeur de données du canevas",
        "es-ES": "Libro de datos del lienzo",
    },
}


def export_locale(locale: object) -> SupportedPresentationLocale:
    """The supported locale an export is labelled in."""
    return resolve_presentation_locale(locale)


def export_text(key: str, locale: object, **fmt: object) -> str:
    """Fixed export copy for ``key`` in the export's locale."""
    text = _EXPORT_COPY[key][export_locale(locale)]
    return text.format(**fmt) if fmt else text


__all__ = ["export_locale", "export_text"]
