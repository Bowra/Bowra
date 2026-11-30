# Guía de permisos y acceso

Los permisos no se reducen a una tabla de roles. Una tarea completada atraviesa varios límites independientes: equipo y espacio, Agent o Skill, recursos seleccionados y Outcome prometido, e identidad de datos.

```mermaid
flowchart LR
  A[Rol del equipo] --> B[Pertenencia al espacio]
  B --> C[Audiencia del Agent o Skill]
  C --> D[Disponibilidad del Outcome y los recursos]
  D --> E[Su identidad de datos]
  E --> F[Resultado y uso compartido]
```

## Entender el acceso desde cuatro perspectivas

| Perspectiva | Qué responde                                                             | Qué no concede                                        |
| ----------- | ------------------------------------------------------------------------ | ----------------------------------------------------- |
| Equipo      | ¿Quién gobierna la configuración y los miembros del equipo?              | Un lugar para colaborar o acceso a datos de negocio   |
| Espacio     | ¿Quién puede trabajar en este espacio?                                   | La propiedad de todos los recursos o fuentes de datos |
| Recurso     | ¿Quién puede crear, editar, publicar, contratar o usar un Agent o Skill? | La identidad de datos de otra persona                 |
| Datos       | ¿Qué datos puede consultar esta persona?                                 | Administración de la plataforma o edición de recursos |

## Flujo completo de configuración

1. Un propietario o administrador activa los servicios necesarios del equipo.
2. Un administrador del espacio añade personas al espacio de colaboración con el rol adecuado.
3. Un autor prepara un Agent o Skill y sus dependencias.
4. El autor lo publica para la audiencia prevista; cuando se requiere aprobación, un propietario o administrador del equipo lo aprueba.
5. Un miembro contrata el Agent o activa el Skill en un espacio autorizado.
6. El miembro ejecuta una tarea con su propia identidad de datos y revisa el resultado antes de compartirlo.

Una aprobación, un rol de espacio y un Agent publicado son necesarios en algunos flujos, pero ninguno sustituye a los otros. Cambiar o revocar la pertenencia, audiencia, dependencias o acceso a datos modifica el resultado en la siguiente comprobación.

## Elegir una guía

- [Roles del equipo](permissions/team-roles.en-US.md) y [acceso al espacio](permissions/space-access.en-US.md)
- [Publicar un Agent](permissions/publish-agent.en-US.md), [usar un Agent](permissions/use-agent.en-US.md) y [publicar un Skill](permissions/publish-skill.en-US.md)
- [Configurar capacidades de Agents](permissions/configure-capabilities.en-US.md)
- [Resolver problemas de acceso](permissions/troubleshoot-access.en-US.md)
- [Referencia de roles y acciones](permissions-reference.en-US.md)
