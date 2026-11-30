"""Reviewed Spanish display copy for immutable built-in Plugin revisions."""

from __future__ import annotations

_SPANISH_LISTINGS: dict[str, dict[str, str]] = {
    "data-analysis": {
        "name": "Análisis de datos",
        "description": "Consulta campos y datos y aclara términos de datos.",
        "use_when": "necesitas cifras de las fuentes de datos de tu equipo",
        "example": "¿Cuáles fueron las ventas del este de China el mes pasado?",
    },
    "reports-canvas": {
        "name": "Informes y Canvas",
        "description": "Redacta informes de análisis con gráficos, imágenes y conclusiones.",
        "use_when": "quieres presentar el resultado en un informe con gráficos",
        "example": "Prepara un informe con gráficos sobre las ventas de este trimestre",
    },
    "designs": {
        "name": "Diseños",
        "description": "Crea y edita diseños y expórtalos como imágenes.",
        "use_when": "necesitas un diseño, como un cartel o una tarjeta",
        "example": "Crea un cartel para el evento de esta semana",
    },
    "knowledge-base": {
        "name": "Base de conocimientos",
        "description": "Busca y consulta la base de conocimientos del equipo y lee texto de adjuntos.",
        "use_when": "las respuestas deben basarse en la base de conocimientos del equipo",
        "example": "¿Cuál es el límite de hotel de nuestra política de viajes?",
    },
    "knowledge-management": {
        "name": "Gestión del conocimiento",
        "description": "Añade archivos existentes al conocimiento, retíralos y consulta el estado a petición explícita del usuario.",
        "use_when": "mantienes las fuentes de conocimiento",
        "example": "Añade esta política a mi base de conocimientos personal",
    },
    "web-research": {
        "name": "Investigación web",
        "description": "Busca en la web y lee o rastrea contenido de sitios web.",
        "use_when": "necesitas información de páginas web públicas",
        "example": "Averigua qué productos nuevos lanzó recientemente nuestro competidor",
    },
    "code-computation": {
        "name": "Código y cálculo",
        "description": "Ejecuta Python en un sandbox aislado.",
        "use_when": "necesitas cálculos exactos, estadísticas o tablas",
        "example": "Este: 1,2 millones; sur: 0,8 millones… calcula el total y cada proporción",
    },
    "image-generation": {
        "name": "Generación de imágenes",
        "description": "Genera imágenes a partir de una descripción de texto.",
        "use_when": "quieres generar una imagen a partir de una descripción",
        "example": "Dibuja una ilustración de una ciudad nocturna para una portada",
    },
    "google-delivery": {
        "name": "Entrega en Google",
        "description": "Escribe resultados en Google Docs, Sheets y Slides.",
        "use_when": "quieres enviar los resultados a Google Docs, Sheets o Slides",
        "example": "Pon este resumen en mi hoja de cálculo de Google",
    },
    "email": {
        "name": "Correo electrónico",
        "description": "Envía correo mediante el servicio de correo del equipo.",
        "use_when": "quieres enviar los resultados por correo",
        "example": "Envía el informe de hoy a sales@example.com",
    },
    "document-authoring@1": {
        "name": "Borradores de plantillas PPTX",
        "description": "Crea o revisa un borrador PPTX privado a partir de una plantilla y evidencia de negocio; revísalo antes de publicar.",
        "use_when": "quieres rellenar o revisar una plantilla de PowerPoint",
        "example": "Usa esta plantilla y los datos del chat para preparar un borrador de presentación.",
    },
    "document-authoring@2": {
        "name": "Borradores de plantillas de documentos",
        "description": "Rellena o revisa plantillas PPTX y Word con fuentes de negocio y Canvas; revísalas antes de publicar.",
        "use_when": "quieres crear una presentación editable o un informe Word a partir de una plantilla",
        "example": "Rellena esta plantilla Word con el análisis de ventas de este Canvas.",
    },
}

# Copy is tied to reviewed revisions; future revisions must be reviewed separately.
_REVIEWED_REFS = frozenset(
    {
        "data-analysis@1",
        "reports-canvas@1",
        "reports-canvas@2",
        "reports-canvas@3",
        "designs@1",
        "knowledge-base@1",
        "knowledge-base@2",
        "knowledge-management@1",
        "web-research@1",
        "code-computation@1",
        "image-generation@1",
        "google-delivery@1",
        "email@1",
        "document-authoring@1",
        "document-authoring@2",
    }
)


def spanish_plugin_listing(name: str, version: int) -> dict[str, str] | None:
    """Return separate display copy without changing an immutable Plugin revision."""
    ref = f"{name}@{version}"
    if ref not in _REVIEWED_REFS:
        return None
    listing = _SPANISH_LISTINGS.get(ref, _SPANISH_LISTINGS.get(name))
    return dict(listing) if listing is not None else None
