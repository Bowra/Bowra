# Consulter et gérer les outils

**Centre des capacités → Outils** (`/capabilities/tools/`) liste tous les outils que les Agents de votre équipe peuvent appeler : d’où ils viennent, s’ils sont utilisables maintenant et ce que fait un appel. Tous les membres de l’équipe peuvent ouvrir la page ; les responsables et administrateurs de l’équipe voient aussi qui utilise chaque outil et activent ou désactivent les outils intégrés pour l’équipe.

## Ce que liste la page

- **Les outils intégrés**, regroupés par le plugin intégré qui les apporte (titres comme **Analyse de données · Plugin intégré**, avec **Peut être ajouté entier à un agent**) ; ceux qu’aucun plugin intégré n’apporte sont sous **Autres**. Les outils que ce déploiement ne propose pas (comme les écritures Google tant que Google Workspace est désactivé) ne sont pas listés, et les éditeurs d’Agents et de plugins ne les proposent pas non plus ; les Agents et plugins qui les incluent déjà les gardent, et un groupe composé uniquement de ces outils n’est pas affiché.
- **Les capacités système**, toujours actives.
- **Connexion d’équipe · <nom>** : les outils de chaque connexion d’équipe activée. Les outils qu’un plugin ajoute depuis cette connexion (comme Connaissances d’équipe Notion) sont listés dans leur propre groupe, qui nomme le plugin. Seules les connexions activées sont listées : les connexions non configurées ou désactivées (comme Google Workspace ou Power BI) n’apparaissent pas, et la page indique combien de connexions d’équipe ne sont pas activées. Consulter la page n’active aucune connexion et n’autorise aucun compte externe.
- **Ma connexion · <nom>** : les outils que vous avez choisis dans vos propres connexions. Vous seul les voyez, administrateurs compris.

Le nombre en haut à droite indique combien d’outils sont intégrés, des capacités système, issus des connexions d’équipe et de vos propres connexions.

## Ce que dit une ligne

Chaque ligne affiche le nom de l’outil et une ligne de description, puis, s’il y a lieu, son risque et au plus un état.

Le risque utilise les mêmes mots que l’éditeur d’Agents :

| Risque                        | Signification                                                 | Sur la ligne |
| ----------------------------- | ------------------------------------------------------------- | ------------ |
| Lecture seule                 | Lit seulement des informations                                | Non          |
| Calcul isolé                  | Exécute du code ou des calculs dans un environnement isolé    | Non          |
| Crée des livrables            | Crée des fichiers ou du contenu dans la conversation          | Non          |
| Modifie des systèmes externes | Modifie des données dans un autre système                     | Oui          |
| Supprime ou remplace          | Peut supprimer ou remplacer des données dans un autre système | Oui          |
| Risque non vérifié            | Le service n’a pas indiqué s’il modifie des données           | Oui          |

Les détails indiquent le risque de chaque outil.

États :

| État                               | Signification                                                                                                                                                                                                                 |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Désactivé pour l’équipe            | Un responsable ou un administrateur l’a désactivé pour l’équipe ; aucun Agent ne peut l’utiliser                                                                                                                              |
| Ne peut pas être ajouté aux Agents | Les détails donnent la raison, par exemple que ce déploiement ne peut pas confirmer ce type d’écriture                                                                                                                        |
| Configuration requise              | Il manque un service d’équipe (comme la recherche web ou le service d’e-mail) ou votre propre connexion ; les responsables et administrateurs ont un lien vers le réglage, et votre propre connexion renvoie à Mes connexions |
| Connexion à vérifier               | La connexion au service a expiré, les appels échouent donc jusqu’à une nouvelle connexion ; la ligne du groupe l’indique aussi                                                                                                |
| À reconfirmer                      | Le service a modifié l’outil après qu’un administrateur a confirmé sa catégorie                                                                                                                                               |
| Le demandeur confirme chaque appel | Avant chaque appel, le membre qui a lancé la tâche le confirme dans la conversation, comme pour l’envoi d’un e-mail                                                                                                           |
| Assistants intégrés uniquement     | Seuls les assistants intégrés l’utilisent ; les Agents créés par votre équipe ne peuvent pas l’ajouter, mais les responsables et administrateurs peuvent toujours le désactiver pour l’équipe                                 |

Une ligne sans état est utilisable.

## Trouver un outil

- Cherchez par nom ou description, et filtrez par source, risque et état. Le filtre d’état commence par **À traiter**, les états sur lesquels quelqu’un doit agir, puis les états qui fonctionnent comme prévu et ceux prêts à l’emploi ; chaque choix indique combien d’outils il affiche, et **Afficher tous les états** le retire. Avec **À traiter**, le nombre indique combien d’outils sont à traiter.
- L’adresse de la page conserve votre recherche, vos filtres et les détails ouverts : copier le lien partage exactement ce que vous voyez ; Retour ferme les détails et garde les filtres.
- Si un lien nomme un outil absent de la liste, la page explique pourquoi il peut manquer : retiré, non proposé par ce déploiement ou sur une connexion désactivée.

## Détails

Cliquez sur une ligne ou sa flèche pour ouvrir les détails :

- **Ce qu’il fait** : la description de l’outil intégré ; pour un outil d’une connexion d’équipe, la description du service ou celle réécrite par l’équipe, c’est-à-dire ce que lisent les Agents, et le nom que le service lui donne.
- **D’où il vient** : son plugin intégré et les autres outils du groupe, ou sa connexion et le compte utilisé par les appels.
- **Peut-il être utilisé** : la raison et la marche à suivre, par exemple **Confirmer les catégories d’outils**, qui ouvre la connexion.
- **Ce que fait un appel** : sa catégorie, ce qu’elle signifie et qui l’a fixée.

## Pour les responsables et administrateurs

- **Utilisé par** indique combien d’Agents d’équipe activés utilisent l’outil, avec en dessous les assistants intégrés, les tâches planifiées et les Agents désactivés. Quand seuls des Agents désactivés l’utilisent, la cellule indique **Aucun Agent activé** et garde le nombre de désactivés ; elle reste vide quand rien ne l’utilise. La ligne du groupe d’une connexion d’équipe donne l’utilisation de tous ses outils ensemble, et si les assistants intégrés peuvent les utiliser directement. Les chiffres correspondent à **Qui l’utilise** dans les détails et à la liste affichée avant la désactivation. **Qui l’utilise** indique comment chaque Agent a obtenu l’outil (choisi lui-même, via sa connexion ou depuis un plugin) ; vous pouvez ouvrir ceux auxquels vous avez accès.
- L’**Interrupteur d’équipe** concerne les outils intégrés : sur la ligne, ou pour tout le groupe d’un plugin intégré sur la ligne du groupe (affiché désactivé avec **n sur N activés** quand seuls certains le sont, et masqué pendant une recherche ou un filtre) ; les détails affichent **Activé pour l’équipe** en haut, avec qui l’a changé en dernier et quand. Un outil désactivé n’est disponible pour aucun Agent et les éditeurs cessent de le proposer ; les Agents et plugins qui l’incluent déjà le gardent sans l’utiliser, les éditeurs en indiquent la raison à côté pour qu’on puisse le retirer, et il fonctionne à nouveau dès qu’il est réactivé.
- Les outils des connexions d’équipe n’ont pas d’interrupteur propre : **Choisir les outils** sur la connexion décide lesquels elle propose. **Gérer la connexion** dans le groupe de chaque connexion d’équipe ouvre cette connexion dans Connexions › Connexions d’équipe, et **Retour aux outils** dans l’en-tête ramène à la liste d’origine.
- Si un interrupteur ne peut pas être enregistré, la page indique quel outil, pourquoi et quoi faire, par exemple **Actualiser** quand quelqu’un d’autre vient de changer les interrupteurs.

Les plugins intégrés figurent aussi dans **Centre des capacités → Plugins**, où l’interrupteur d’équipe fait la même chose que l’interrupteur de groupe ici. Pour connecter des services, voir [Services intégrés](builtin-tools.fr-FR.md) et [Connecter un serveur MCP d’équipe](team-mcp-tools.fr-FR.md).

## Vos propres connexions

Les outils choisis dans Connexions › Mes connexions suivent sous **Ma connexion · <nom>**. Ils n’ont ni **Utilisé par** ni interrupteur, et chaque appel vous demande une confirmation dans la conversation, sauf si l’outil ne fait que lire. Quand la connexion à l’un de ces services a expiré, son groupe indique **Connexion à vérifier** avec **Se connecter**, qui l’ouvre dans Mes connexions avec **Retour aux outils** ; le filtre de source propose **Mes connexions**. Si vos connexions ne peuvent pas être lues, le reste de la page fonctionne et propose **Réessayer**. Les membres qui peuvent ajouter leurs propres connexions trouvent **Mes connexions** dans l’en-tête, même avant d’en avoir ajouté une. Voir [Connecter un service MCP personnel](personal-mcp.fr-FR.md).
